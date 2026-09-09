import { z } from 'zod'

const questionSchema = z.object({
  prompt: z.string().trim().min(1).max(500),
  choices: z.array(z.string().trim().min(1).max(300)).min(3).max(4),
  correctChoiceIndex: z.number().int().nonnegative(),
  explanation: z.string().trim().min(1).max(1_200),
  evidenceId: z.string().regex(/^E\d+$/),
  clipLabel: z.string().trim().min(2).max(90)
}).strict()
const feasibleSchema = z.object({ feasible: z.literal(true), title: z.string().trim().min(2).max(80), questions: z.array(questionSchema) }).strict()
const infeasibleSchema = z.object({ feasible: z.literal(false), reason: z.string().trim().min(1).max(800), suggestedGoals: z.array(z.string().trim().min(1).max(500)).min(1).max(3) }).strict()
const outputSchema = z.discriminatedUnion('feasible', [feasibleSchema, infeasibleSchema])
export type ValidatedQuizOutput = z.infer<typeof outputSchema>

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()

export function validateQuizOutput(raw: unknown, questionCount: number, evidenceIds: ReadonlySet<string>): ValidatedQuizOutput {
  const output = outputSchema.parse(raw)
  if (!output.feasible) return output
  if (output.questions.length !== questionCount) throw new Error(`Expected exactly ${questionCount} questions, received ${output.questions.length}.`)
  const prompts = new Set<string>()
  output.questions.forEach((question, index) => {
    const prompt = normalized(question.prompt)
    if (prompts.has(prompt)) throw new Error(`Question ${index + 1} duplicates another question.`)
    prompts.add(prompt)
    const choices = question.choices.map(normalized)
    if (new Set(choices).size !== choices.length) throw new Error(`Question ${index + 1} contains duplicate choices.`)
    if (question.correctChoiceIndex >= question.choices.length) throw new Error(`Question ${index + 1} has an invalid correctChoiceIndex.`)
    if (!evidenceIds.has(question.evidenceId)) throw new Error(`Question ${index + 1} references evidence that was not retrieved.`)
  })
  return output
}
