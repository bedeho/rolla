import { tool as openaiAgentsTool, type ToolOutputImage, type ToolOutputText } from '@openai/agents'
import { tool as aiSdkTool, type ToolSet } from 'ai'
import type { z } from 'zod'

// The research tools are written once, here, in a form no agent library owns, and handed to each
// library through an adapter: forOpenAIAgents() for the OpenAI Agents SDK (quizzes and diagrams),
// forAiSdk() for the AI SDK (analysis), which can talk to OpenAI and Anthropic alike.

/** A JPEG the model should look at. `low` is a cheap thumbnail; OpenAI bills it at a flat rate. */
export interface ToolImage { type: 'image'; jpeg: Buffer; detail: 'low' | 'high' }
export interface ToolText { type: 'text'; text: string }
export type ToolPart = ToolText | ToolImage
/** Plain text, or text and images in order. */
export type ToolResult = string | ToolPart[]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface AgentTool<Schema extends z.ZodObject<any> = z.ZodObject<any>> {
  name: string
  description: string
  parameters: Schema
  execute: (input: z.infer<Schema>) => ToolResult | Promise<ToolResult>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const defineTool = <Schema extends z.ZodObject<any>>(definition: AgentTool<Schema>): AgentTool => definition as unknown as AgentTool

/** A tool's text parts joined, for the local tool audit and for tests. */
export const toolText = (result: ToolResult): string => typeof result === 'string' ? result : result.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')

export function forOpenAIAgents(definition: AgentTool) {
  return openaiAgentsTool({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    execute: async input => {
      const result = await definition.execute(input)
      if (typeof result === 'string') return result
      return result.map((part): ToolOutputText | ToolOutputImage => part.type === 'text'
        ? part
        : { type: 'image', image: `data:image/jpeg;base64,${part.jpeg.toString('base64')}`, detail: part.detail })
    },
  })
}

/** What the AI SDK sends back to the model for one tool result. Exported for tests. */
export function toModelOutput(result: ToolResult) {
  if (typeof result === 'string') return { type: 'text' as const, value: result }
  return {
    type: 'content' as const,
    value: result.map(part => part.type === 'text'
      ? { type: 'text' as const, text: part.text }
      : {
          type: 'file' as const,
          mediaType: 'image/jpeg',
          data: { type: 'data' as const, data: part.jpeg.toString('base64') },
          // Anthropic has no detail setting: it bills by pixels, so thumbnails are cheap anyway.
          providerOptions: { openai: { imageDetail: part.detail } },
        }),
  }
}

export function forAiSdk(definitions: AgentTool[]): ToolSet {
  return Object.fromEntries(definitions.map(definition => [definition.name, aiSdkTool({
    description: definition.description,
    inputSchema: definition.parameters,
    execute: async (input: Record<string, unknown>): Promise<ToolResult> => await definition.execute(input),
    toModelOutput: ({ output }) => toModelOutput(output as ToolResult),
  })]))
}
