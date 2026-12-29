// Keeps the window's copy of the library up to date: read once, then again each time Rolla says it changed.

/** How long after a failed read the next try comes. */
export const RETRY_MS = 2000;

export interface LibraryFeed {
  /** Reads again now, or once the read that is under way ends. Resolves when done, whether or not it worked. */
  refresh(): Promise<void>;
  stop(): void;
}

/**
 * Reads now and after every change, one read at a time. After a failure it keeps trying until a read
 * works; only the first failure in a row is passed on.
 */
export function followLibrary({ read, onChanged, onFailure }: {
  read: () => Promise<void>;
  onChanged: (listener: () => void) => () => void;
  onFailure: (error: unknown) => void;
}): LibraryFeed {
  let due = false;
  let failing = false;
  let stopped = false;
  let running: Promise<void> | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const readWhileDue = async () => {
    while (due && !stopped) {
      due = false;
      clearTimeout(retry);
      try {
        await read();
        failing = false;
      } catch (error) {
        if (stopped) break;
        if (!failing) onFailure(error);
        failing = true;
        clearTimeout(retry);
        retry = setTimeout(() => void refresh(), RETRY_MS);
      }
    }
    running = null;
  };
  const refresh = () => {
    due = true;
    running ??= readWhileDue();
    return running;
  };
  // Listening starts before the first read, so a change during it is not missed.
  const unsubscribe = onChanged(() => void refresh());
  void refresh();
  return {
    refresh,
    stop: () => { stopped = true; clearTimeout(retry); unsubscribe(); },
  };
}
