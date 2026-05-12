export function debounce<T extends unknown[]>(
  fn: (...args: T) => void | Promise<void>,
  ms: number,
): (...args: T) => void {
  let handle: ReturnType<typeof setTimeout> | undefined;
  return (...args: T) => {
    if (handle !== undefined) {
      clearTimeout(handle);
    }
    handle = setTimeout(() => {
      handle = undefined;
      void fn(...args);
    }, ms);
  };
}
