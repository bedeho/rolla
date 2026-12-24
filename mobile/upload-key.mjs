#!/usr/bin/env node
// Makes the key that signs what is uploaded to Google Play, once. Google signs what people install with
// a key of its own (Play App Signing), so a lost upload key can be replaced from the Play Console.
//
//   npm run upload-key                    into ~/.private_keys/rolla, and into the secrets of the GitHub
//                                         repository this checkout was cloned from (its remote "origin")
//   npm run upload-key -- --only <dir>    into a folder only
//
// Neither the key nor its password is ever printed or written inside the repository.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { githubRepository } from '../scripts/lib/app-config.mjs'

const only = process.argv[2] === '--only' ? process.argv[3] : null
if (process.argv.length > 2 && !only) throw new Error('Use `npm run upload-key`, or `npm run upload-key -- --only <dir>`.')
const dir = only ? resolve(only) : join(homedir(), '.private_keys/rolla')
// Asked before the key is made, so that nothing is left half done.
const repository = only ? null : githubRepository(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: 'utf8' }).trim())
if (!only && !repository) throw new Error('The remote "origin" of this checkout is not on GitHub. Use `npm run upload-key -- --only <dir>`.')
const store = join(dir, 'android-upload.p12')
const passwordFile = join(dir, 'android-upload-password.txt')

if (existsSync(store)) console.log(`Using the upload key already in ${dir}.`)
else {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const password = randomBytes(24).toString('hex')
  const work = mkdtempSync(join(tmpdir(), 'rolla-key-'))
  const openssl = args => execFileSync('openssl', args, { cwd: work, env: { ...process.env, KEY_PASSWORD: password }, stdio: ['ignore', 'ignore', 'pipe'] })
  try {
    // Google Play wants RSA of at least 2048 bits, valid until after 22 October 2033.
    openssl(['req', '-x509', '-newkey', 'rsa:4096', '-sha256', '-days', '10950', '-nodes', '-subj', '/CN=Rolla', '-keyout', 'key.pem', '-out', 'certificate.pem'])
    openssl(['pkcs12', '-export', '-name', 'upload', '-inkey', 'key.pem', '-in', 'certificate.pem', '-out', 'upload.p12', '-passout', 'env:KEY_PASSWORD'])
    writeFileSync(passwordFile, password, { mode: 0o600 })
    writeFileSync(store, readFileSync(join(work, 'upload.p12')), { mode: 0o600 })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`Made the upload key in ${dir}. Keep a copy of that folder somewhere safe.`)
}

if (!only) {
  const secret = (name, value) => execFileSync('gh', ['secret', 'set', name, '--repo', repository], { input: value, stdio: ['pipe', 'ignore', 'inherit'] })
  secret('ANDROID_UPLOAD_KEY_P12', readFileSync(store).toString('base64'))
  secret('ANDROID_UPLOAD_KEY_PASSWORD', readFileSync(passwordFile, 'utf8').trim())
  console.log(`${repository} has it too, as secrets: its "Android store build" workflow can sign.`)
}
