import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { headerNotices, pkgConfigScript } from '../scripts/build-ffmpeg.mjs'
import { removeTemp } from './helpers/temp'

const temporary: string[] = []
afterEach(() => { for (const dir of temporary.splice(0)) removeTemp(dir) })
const folder = () => { const dir = mkdtempSync(join(tmpdir(), 'build-ffmpeg-')); temporary.push(dir); return dir }

describe('the pkg-config stand-in', () => {
  // It runs in a POSIX shell, which Windows has only inside MSYS2.
  it.skipIf(process.platform === 'win32')('answers for its own packages and checks versions the way FFmpeg asks', () => {
    const script = join(folder(), 'pkg-config')
    writeFileSync(script, pkgConfigScript([
      { name: 'x264', version: '0.165.3222', cflags: '-I/p/include', libs: '-L/p/lib -lx264' },
      { name: 'ffnvcodec', version: '11.1.5.4', cflags: '-I/p/include', libs: '' }
    ]), { mode: 0o755 })
    const ask = (...args: string[]) => { const result = spawnSync('sh', [script, ...args], { encoding: 'utf8' }); return { ok: result.status === 0, out: result.stdout.trim() } }

    // FFmpeg asks for each NVIDIA header branch it supports, newest first; only 11.1 matches these.
    expect(ask('--exists', '--print-errors', 'ffnvcodec', '>=', '12.1.14.0').ok).toBe(false)
    expect(ask('--exists', '--print-errors', 'ffnvcodec', '>=', '12.0.16.1', 'ffnvcodec', '<', '12.1').ok).toBe(false)
    expect(ask('--exists', '--print-errors', 'ffnvcodec', '>=', '11.1.5.3', 'ffnvcodec', '<', '12.0').ok).toBe(true)
    expect(ask('--exists', '--print-errors', 'x264').ok).toBe(true)
    expect(ask('--exists', 'x264', '>=', '0.200').ok).toBe(false)
    expect(ask('--exists', 'libva').ok).toBe(false)
    expect(ask('--cflags', '--static', 'ffnvcodec')).toEqual({ ok: true, out: '-I/p/include' })
    expect(ask('--libs', '--static', 'x264')).toEqual({ ok: true, out: '-L/p/lib -lx264' })
    expect(ask('--modversion', 'x264')).toEqual({ ok: true, out: '0.165.3222' })
    expect(ask('--version')).toEqual({ ok: true, out: '0.29.2' })
  })
})

describe('header notices', () => {
  it('takes the comment each header starts with, once', () => {
    const dir = folder()
    mkdirSync(join(dir, 'core'))
    const block = '/*\n * Copyright (c) 2016\n * Permission is hereby granted\n */'
    writeFileSync(join(dir, 'a.h'), `${block}\n#ifndef A_H\n`)
    writeFileSync(join(dir, 'b.h'), `${block}\n#ifndef B_H\n`.replaceAll('\n', '\r\n'))
    writeFileSync(join(dir, 'core', 'c.h'), '// MIT license\n// Copyright (c) 2017 AMD\n\n#pragma once\n')
    writeFileSync(join(dir, 'core', 'd.h'), '#pragma once\n')
    writeFileSync(join(dir, 'notes.txt'), '/* not a header */\n')
    expect(headerNotices(dir).sort()).toEqual([block, '// MIT license\n// Copyright (c) 2017 AMD'].sort())
  })
})
