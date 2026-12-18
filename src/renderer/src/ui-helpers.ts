

export const time = (ms: number) => {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
};
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
export const date = (value: string) => dateFormatter.format(new Date(value));

export const reuseShallowEqualArray = <T extends object>(current: T[], next: T[]) => {
  if (current.length !== next.length) return next;
  for (let index = 0; index < current.length; index += 1) {
    const previousItem = current[index];
    const nextItem = next[index];
    const previousKeys = Object.keys(previousItem) as Array<keyof T>;
    const nextKeys = Object.keys(nextItem) as Array<keyof T>;
    if (
      previousKeys.length !== nextKeys.length ||
      previousKeys.some((key) => !Object.is(previousItem[key], nextItem[key]))
    )
      return next;
  }
  return current;
};
/** An error from the main process, without the wrapper Electron puts around its message. */
export const ipcErrorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        "",
      )
    : String(error);
