import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AppDatabase } from '../src/main/database'
import { ProcessingJobManager } from '../src/main/job-manager'

const fork = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ utilityProcess: { fork } }))

class TestWorker extends EventEmitter {
  kill = vi.fn()
  postMessage(message: { type: string }) {
    if (message.type === 'cancel') setTimeout(() => this.emit('exit', 0), 0)
  }
}

it('allows a responsive cloud download to finish and still retries a stalled transcription', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-worker-'))
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const course = db.createInstructional('Closed Guard')
  const video = db.createVideo({ instructionalId: course.id, title: 'Lesson', sourcePath: '/media/lesson.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  const worker = new TestWorker()
  fork.mockReturnValueOnce(worker).mockImplementation(() => new TestWorker())
  vi.useFakeTimers()
  const manager = new ProcessingJobManager(db, join(root, 'assets'), join(root, 'logs'), () => {}, () => {})
  try {
    manager.enqueue(video.id)
    const [job] = db.listJobs(video.id)
    const send = (value: object) => worker.emit('message', { jobId: job.id, ...value })
    const heartbeatMinutes = (minutes: number) => {
      for (let minute = 0; minute < minutes; minute++) {
        send({ type: 'heartbeat' })
        vi.advanceTimersByTime(60_000)
      }
    }
    send({ type: 'stage', stage: 'waiting_for_source' })
    heartbeatMinutes(7)
    expect(worker.kill).not.toHaveBeenCalled()
    expect(db.getJob(job.id)?.status).toBe('running')

    send({ type: 'stage', stage: 'transcribing' })
    heartbeatMinutes(5)
    expect(worker.kill).toHaveBeenCalledOnce()
    expect(db.getJob(job.id)?.status).toBe('failed')
    expect(db.listJobs(video.id).some(retry => retry.attempt === 2)).toBe(true)
  } finally {
    const shutdown = manager.shutdown()
    await vi.advanceTimersByTimeAsync(5_000)
    await shutdown
    vi.useRealTimers()
    fork.mockReset()
    rmSync(root, { recursive: true, force: true })
  }
})

it('resumes the same attempt after closing the app, even at the retry limit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-worker-resume-'))
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const course = db.createInstructional('Open Guard')
  const video = db.createVideo({ instructionalId: course.id, title: 'Lesson', sourcePath: '/media/lesson.mp4', sourceSize: 1, sourceMtimeMs: 1 })
  fork.mockImplementation(() => new TestWorker())
  vi.useFakeTimers()
  const makeManager = () => new ProcessingJobManager(db, join(root, 'assets'), join(root, 'logs'), () => {}, () => {})
  const close = async (manager: ProcessingJobManager) => {
    const pending = manager.shutdown()
    await vi.advanceTimersByTimeAsync(5000)
    await pending
  }
  try {
    const first = makeManager()
    first.enqueue(video.id, 'transcribing', 3)
    const original = db.listJobs(video.id)[0]
    await close(first)
    expect(db.getJob(original.id)).toMatchObject({ status: 'interrupted', errorCode: 'APP_SHUTDOWN' })

    const reopened = makeManager()
    reopened.recover()
    expect(db.listJobs(video.id).find(job => job.status === 'running')?.attempt).toBe(3)
    await reopened.cancel(video.id)
    await close(reopened)
    expect(db.getVideo(video.id)?.stage).toBe('cancelled')
    expect(db.recoverableJobs()).toEqual([])
  } finally {
    vi.useRealTimers()
    fork.mockReset()
    rmSync(root, { recursive: true, force: true })
  }
})

it('refreshes transcripts only for the videos it is given', () => {
  const root = mkdtempSync(join(tmpdir(), 'rolla-refresh-'))
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const manager = new ProcessingJobManager(db, join(root, 'assets'), join(root, 'logs'), () => {}, () => {})
  const enqueue = vi.spyOn(manager, 'enqueue').mockImplementation(() => {})
  try {
    const add = (course: string, title: string, origin: 'local_whisper' | null) => {
      const video = db.createVideo({ instructionalId: course, title, sourcePath: `/media/${title}.mp4`, sourceSize: 1, sourceMtimeMs: 1 })
      db.updateVideo(video.id, { transcriptOrigin: origin })
      return video.id
    }
    const guard = db.createInstructional('Closed Guard').id
    const passing = db.createInstructional('Passing').id
    const first = add(guard, 'one', 'local_whisper')
    add(guard, 'untranscribed', null)
    const other = add(passing, 'two', 'local_whisper')

    expect(manager.refreshTerminology([first])).toBe(1)
    expect(enqueue.mock.calls.map(([id]) => id)).toEqual([first])

    enqueue.mockClear()
    expect(manager.refreshTerminology()).toBe(2)
    expect(enqueue.mock.calls.map(([id]) => id).sort()).toEqual([first, other].sort())
  } finally {
    void manager.shutdown()
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
