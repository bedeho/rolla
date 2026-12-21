// The tool the analyst records an instructional's map with (src/shared/instructional-map.ts).
// It is offered only while the app's own mapping request is being answered. What the analyst
// draws next is decided here, from the map it just recorded, and told to it in the tool's result.
import { z } from 'zod'
import { defineTool } from './agent-tools'
import { mainArea, plainName, type InstructionalMap, type MapArea } from '../shared/instructional-map'

type Trace = <T>(name: string, args: unknown, fn: () => T | Promise<T>) => Promise<T>

const areaSchema = z.object({
  name: z.string().min(1).max(60).describe('A short name for the area, such as "Closed guard attacks".'),
  covers: z.string().max(400).describe('The parts and chapters it covers, by title.'),
  anchor: z.string().min(1).max(240).describe('The durable position the area is built on, as a control relationship.'),
  entries: z.array(z.string().min(1).max(160)).max(12).describe('Each taught way into the anchor, such as the guard or position it starts from. Empty when none is taught.'),
  options: z.array(z.object({
    trigger: z.string().min(1).max(160).describe('What selects this option: the opponent reaction, or your own choice.'),
    result: z.string().min(1).max(160).describe('The position or outcome it leads to.'),
  })).max(10).describe('Each distinct continuation taught from the anchor. Only what is taught; one or none when the area is a single sequence.'),
  connectsTo: z.array(z.string().max(60)).max(6).describe('Names of other areas the instructor teaches a way into from this one.'),
})

/** The map as the analyst gave it, with names made safe for buttons and duplicates dropped. */
export function cleanMap(areas: Array<z.infer<typeof areaSchema>>): InstructionalMap {
  const seen = new Set<string>()
  const cleaned: MapArea[] = []
  for (const area of areas) {
    const name = plainName(area.name)
    if (!name || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    cleaned.push({
      name,
      covers: area.covers.trim(),
      anchor: area.anchor.trim(),
      entries: area.entries.map(entry => entry.trim()).filter(Boolean),
      options: area.options.map(option => ({ trigger: option.trigger.trim(), result: option.result.trim() })).filter(option => option.trigger && option.result),
      connectsTo: area.connectsTo.map(plainName).filter(Boolean),
    })
  }
  return { areas: cleaned }
}

/** What the analyst should answer with once the map is recorded. */
export function afterMapping(map: InstructionalMap): string {
  const main = mainArea(map)
  return main
    ? `Map saved. Now answer with only the flow chart of “${main.name}”: its anchor as the hub, its recorded entries leading in and its recorded options leading out. The app adds buttons for the other areas itself, so do not list, describe or mention them.`
    : 'Map saved. No area has two or more options taught from one position, so do not draw a chart. Answer in one or two sentences that this instructional is taught as sequences, so a flow chart would add little to its outline. The app offers the step-by-step walks itself.'
}

export function instructionalMapTool(options: { save: (map: InstructionalMap) => void; trace: Trace; onStatus?: (value: string) => void }) {
  return defineTool({
    name: 'save_instructional_map',
    description: 'Record the map of this instructional: its areas, and for each the position it is built on, the taught entries into that position and the taught options from it. Call it once, after reading enough to know them. Its result says what to answer with.',
    parameters: z.object({ areas: z.array(areaSchema).min(1).max(12) }),
    execute: (input) => {
      options.onStatus?.('Recording the map of this instructional')
      return options.trace('save_instructional_map', input, () => {
        const map = cleanMap(input.areas)
        if (!map.areas.length) return 'No area was recorded: every area needs a name. Call save_instructional_map again.'
        options.save(map)
        return afterMapping(map)
      })
    },
  })
}
