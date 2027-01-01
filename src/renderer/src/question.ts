// Asking the person something in Rolla's own dialog. Use askPerson() wherever the browser's confirm() or
// alert() would go: those open a system box that looks like an error. QuestionHost (question-host.tsx)
// shows the questions, one at a time, including the ones the main process asks.
import type { Question } from "../../shared/question";

export type Asked = Question & { id: string; resolve: (yes: boolean) => void };

let asked: Asked[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Adds a question to those waiting, unless it is there already. */
export function addQuestion(question: Asked): void {
  if (asked.some((item) => item.id === question.id)) return;
  asked = [...asked, question];
  emit();
}

/** Asks, and resolves to whether the answer was yes. Escape and a click outside the dialog are a no, unless the question says otherwise. */
export const askPerson = (question: Question): Promise<boolean> =>
  new Promise((resolve) => addQuestion({ ...question, id: `page-${nextId++}`, resolve }));

export function answerQuestion(id: string, yes: boolean): void {
  const question = asked.find((item) => item.id === id);
  if (!question) return;
  asked = asked.filter((item) => item !== question);
  emit();
  question.resolve(yes);
}

/** The question on show: the one that has waited longest. */
export const currentQuestion = (): Asked | null => asked[0] ?? null;

export const subscribeQuestions = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
