// A tiny event bus: screens emit named events (`ready:home`, `sheet-open`, `page:3`), suites wait
// for them. Events are remembered with a counter so a wait started after the event still resolves.
type Handler = (name: string) => void;
const handlers = new Set<Handler>();
const counts = new Map<string, number>();

export function emit(name: string) {
  counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const h of [...handlers]) h(name);
}

export function eventCount(name: string): number {
  return counts.get(name) ?? 0;
}

/** Resolves when `name` has been emitted more than `since` times, or rejects after `timeoutMs`. */
export function waitForEvent(name: string, since: number, timeoutMs = 30_000): Promise<void> {
  if (eventCount(name) > since) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      handlers.delete(h);
      reject(new Error(`timed out waiting for event ${name}`));
    }, timeoutMs);
    const h: Handler = n => {
      if (n === name && eventCount(name) > since) {
        clearTimeout(timer);
        handlers.delete(h);
        resolve();
      }
    };
    handlers.add(h);
  });
}
