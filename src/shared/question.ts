/**
 * Something Rolla asks before it goes on, or tells the person and waits for them to have read. It is
 * shown in Rolla's own dialog (src/renderer/src/question-host.tsx), never the system's.
 */
export interface Question {
  title: string
  /** More about it, under the title. A blank line starts a new paragraph. */
  detail?: string
  /** The button that says yes, named after what it does. */
  confirm: string
  /** The button that says no. Null when there is nothing to choose, only to read. "Cancel" when left out. */
  cancel?: string | null
  /** Saying yes loses something: its button is red, and Enter says no. */
  danger?: boolean
  /** Escape and a click outside say yes: the button that says no does what nobody should do by accident. */
  yesWhenLeft?: boolean
}

/** A question from the main process, waiting for its answer. */
export interface PendingQuestion extends Question { id: string }
