export const DIAGRAM_ACTORS = ["you", "opponent", "both", "result"] as const

export type DiagramActor = (typeof DIAGRAM_ACTORS)[number]

const ACTOR_PREFIX = /^(you|opponent|both|result)\s*:/i
const ACTOR_REFERENCE = /\b(you|opponent|both|result)\s*:/gi

export const diagramActorFromText = (text: string): DiagramActor | null => {
  const match = text.trim().match(ACTOR_PREFIX)
  return match ? match[1].toLowerCase() as DiagramActor : null
}

export const diagramActorsInSource = (source: string): DiagramActor[] => {
  const found = new Set<DiagramActor>()
  for (const match of source.matchAll(ACTOR_REFERENCE)) found.add(match[1].toLowerCase() as DiagramActor)
  return DIAGRAM_ACTORS.filter((actor) => found.has(actor))
}
