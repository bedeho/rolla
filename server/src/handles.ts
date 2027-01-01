// The handle each person chooses for their account: unique, whatever its case.
import { cleanHandle, HANDLE_RULE, isHandle } from '../../src/shared/handle'
import { HttpError, type Database } from './db'

/** Names that would pass for Rolla itself, or for whoever runs it. */
const RESERVED = new Set([
  'admin', 'administrator', 'moderator', 'mod', 'official', 'owner', 'root', 'security', 'staff', 'support', 'system', 'team', 'help',
  'rolla', 'rolla_app', 'rollaapp', 'rolla_bjj', 'rollabjj', 'rolla_help', 'rolla_official', 'rolla_support', 'rolla_team', 'null', 'undefined'
])

/** A handle in the shape it is kept in. Throws when it is not one. */
export function readHandle(value: unknown): string {
  const handle = typeof value === 'string' ? cleanHandle(value) : ''
  if (!isHandle(handle)) throw new HttpError(400, 'invalid_handle', `A handle is ${HANDLE_RULE}.`)
  return handle
}

const taken = (handle: string) => new HttpError(409, 'handle_taken', `@${handle} is taken. Try another.`)

/** Whether an account could take this handle now. Its own counts as free. */
export async function handleFree(db: Database, accountId: string, handle: string): Promise<boolean> {
  if (RESERVED.has(handle.toLowerCase())) return false
  const holder = await db.prepare('SELECT id FROM accounts WHERE handle = ?').bind(handle).first<{ id: string }>()
  return !holder || holder.id === accountId
}

/** Gives an account this handle, in place of any it had. */
export async function takeHandle(db: Database, accountId: string, handle: string): Promise<void> {
  if (!await handleFree(db, accountId, handle)) throw taken(handle)
  // The unique index settles it when two people take the same one at once: the second changes nothing.
  const written = await db.prepare('UPDATE OR IGNORE accounts SET handle = ? WHERE id = ?').bind(handle, accountId).run()
  if (written.meta.changes !== 1) throw taken(handle)
}
