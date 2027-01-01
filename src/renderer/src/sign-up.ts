// Asking the person to sign up, or in, from anywhere in the window: signUp() opens the dialog that
// SignUpHost (sign-up-dialog.tsx) shows, over whatever is open.
import type { CreditStatus } from "../../shared/credit";

export interface SignUpReason {
  /** The question they asked, which is sent once they are in. */
  question?: string;
  /** To connect a phone, which a key of their own does not do. */
  phone?: boolean;
}
export type SignUpRequest = SignUpReason & { id: number; resolve: (status: CreditStatus | null) => void };

let current: SignUpRequest | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const show = (request: SignUpRequest | null) => {
  current = request;
  listeners.forEach((listener) => listener());
};

/** Resolves to what the account has once the person is signed in, or to null if they closed the dialog first. */
export const signUp = (reason: SignUpReason = {}): Promise<CreditStatus | null> =>
  new Promise((resolve) => {
    current?.resolve(null);
    show({ ...reason, id: nextId++, resolve });
  });

export function closeSignUp(status: CreditStatus | null): void {
  const request = current;
  show(null);
  request?.resolve(status);
}

export const currentSignUp = () => current;
export const subscribeSignUp = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
