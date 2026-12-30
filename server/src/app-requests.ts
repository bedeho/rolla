// Tells a request the app makes from any other OpenAI request. Rolla credit pays only for the
// app's own: a system prompt that begins as one of the app's does, only the app's tools, and only
// the kinds of input item the app sends. What the app sends is listed in
// src/shared/credit-requests.ts.
//
// This does not make the server safe from someone who copies the app's requests: the prompts are
// in the app for anyone to read. It stops the server working as a drop-in OpenAI endpoint for any
// script or tool pointed at it, and makes anything else carry the app's long BJJ prompt.
import { CREDIT_CHART_OPENING, CREDIT_CHAT_OPENING, CREDIT_INPUT_TYPES, CREDIT_PROMPT_OPENINGS, CREDIT_TOOL_NAMES } from '../../src/shared/credit-requests'

/** The text of a message's content: a string, or a list of parts. Null when it holds no text. */
function textOf(content: unknown): string | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  const texts = content.map(part => (part as { text?: unknown } | null)?.text)
  return texts.every(text => typeof text === 'string') ? texts.join('') : null
}

const opensAsTheApp = (text: string) => CREDIT_PROMPT_OPENINGS.some(opening => text.startsWith(opening))

/** The system prompts of a request: `instructions` from the Agents SDK, system or developer messages from the AI SDK. */
function promptsOf(body: Record<string, unknown>): unknown[] {
  const items = Array.isArray(body.input) ? body.input as Array<{ type?: unknown; role?: unknown; content?: unknown } | null> : []
  return [
    ...(body.instructions === undefined || body.instructions === null ? [] : [body.instructions]),
    ...items.filter(item => (item?.type ?? 'message') === 'message' && (item?.role === 'system' || item?.role === 'developer')).map(item => textOf(item!.content))
  ]
}

const opensWith = (body: Record<string, unknown>, opening: string): boolean => {
  const prompts = promptsOf(body)
  return prompts.length > 0 && prompts.every(prompt => typeof prompt === 'string' && prompt.startsWith(opening))
}
/** Whether a request is part of a chat. */
export const isChatRequest = (body: Record<string, unknown>): boolean => opensWith(body, CREDIT_CHAT_OPENING)
/** Whether a request is part of making an instructional's flow chart. */
export const isChartRequest = (body: Record<string, unknown>): boolean => opensWith(body, CREDIT_CHART_OPENING)

/** Why a request is not one the app makes, or null when it is. */
export function notAnAppRequest(body: Record<string, unknown>): string | null {
  const input = typeof body.input === 'string' ? [] : body.input
  if (!Array.isArray(input)) return 'input must be text or a list of items'
  for (const item of input) {
    const type = (item as { type?: unknown } | null)?.type ?? 'message'
    if (typeof type !== 'string' || !CREDIT_INPUT_TYPES.includes(type)) return `input items of type ${String(type)} are not accepted`
  }
  // Every system prompt must be the app's, and there must be one.
  const prompts = promptsOf(body)
  if (!prompts.length) return 'the request has no system prompt'
  if (!prompts.every(prompt => typeof prompt === 'string' && opensAsTheApp(prompt))) return 'the system prompt is not one of Rolla\'s'

  if (body.tools !== undefined && body.tools !== null) {
    if (!Array.isArray(body.tools)) return 'tools must be a list'
    for (const tool of body.tools) {
      const name = (tool as { name?: unknown } | null)?.name
      if (typeof name !== 'string' || !CREDIT_TOOL_NAMES.includes(name)) return `the tool ${String(name)} is not one of Rolla's`
    }
  }
  return null
}
