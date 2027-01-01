// The name people choose for their Rolla account. The app checks its shape as it is typed, and the
// server (server/src/handles.ts) checks it again and says whether it is free.

export const HANDLE_RULE = '3 to 20 letters, numbers or underscores'

/** What was typed, without spaces around it or the @ people may put in front. */
export const cleanHandle = (text: string): string => text.trim().replace(/^@/, '')

export const isHandle = (handle: string): boolean => /^[A-Za-z0-9_]{3,20}$/.test(handle)
