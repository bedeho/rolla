// Feedback people write in the app. It is saved, then emailed to the owner. No session is needed,
// so people who use their own OpenAI key can send it too; the per-address limit stops floods.
import type { SendAlert } from './alerts'
import type { Config } from './config'
import { HttpError, newId, type Database } from './db'

const DAY_MS = 24 * 3_600_000

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

export async function noteFeedback(db: Database, input: { message: unknown; email: unknown; appVersion: unknown; platform: unknown; ipHash: string | null }, config: Config, send: SendAlert, now: number): Promise<void> {
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  if (!message) throw new HttpError(400, 'invalid_feedback', 'Write some feedback before sending.')
  if (message.length > config.feedbackMaxChars) throw new HttpError(400, 'invalid_feedback', `Feedback can be at most ${config.feedbackMaxChars} characters.`)
  const email = text(input.email, 255).toLowerCase()
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new HttpError(400, 'invalid_email', 'Enter a valid email address, or leave it empty.')
  if (input.ipHash) {
    const recent = await db.prepare('SELECT COUNT(*) AS count FROM feedback WHERE ip_hash = ? AND created_at > ?').bind(input.ipHash, now - DAY_MS).first<{ count: number }>()
    if ((recent?.count ?? 0) >= config.feedbackPerIpPerDay) throw new HttpError(429, 'rate_limit_exceeded', 'You have sent a lot of feedback today. Try again tomorrow.')
  }
  const appVersion = text(input.appVersion, 40)
  const platform = text(input.platform, 40)
  await db.prepare('INSERT INTO feedback (id, created_at, message, email, app_version, platform, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(newId('fb'), now, message, email || null, appVersion || null, platform || null, input.ipHash).run()
  const firstLine = message.split('\n')[0].slice(0, 60)
  try {
    await send(`Rolla feedback: ${firstLine}${firstLine.length < message.length ? '…' : ''}`, [
      message,
      '',
      '---',
      `Reply to: ${email || 'no email given'}`,
      `App: ${appVersion || 'unknown version'}${platform ? ` on ${platform}` : ''}`,
      `Sent: ${new Date(now).toISOString()}`
    ].join('\n'), email ? { replyTo: email } : undefined)
  } catch (error) {
    // The feedback is saved, so the person is not asked to send it again.
    console.error('[feedback] The email could not be sent:', error instanceof Error ? error.message : error)
  }
}
