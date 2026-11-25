// Imperative handles screens expose to suites (scroll to an index, load N pages, toggle a theme...).
// These are the non-touch parts of a suite; anything a user does with a finger goes through the
// native driver instead.
type Controller = Record<string, (...args: any[]) => any>;
const controllers = new Map<string, Controller>();

export function registerController(name: string, c: Controller): () => void {
  controllers.set(name, c);
  return () => {
    if (controllers.get(name) === c) {
      controllers.delete(name);
    }
  };
}

// Development builds only: lets a script that is attached to the JS runtime (CDP `Runtime.evaluate`) run a
// controller method, for measurements that need an external profiler around it (simpleperf).
if (__DEV__) {
  (globalThis as {__benchCall?: unknown}).__benchCall = (name: string, method: string, ...args: any[]) => callController(name, method, ...args);
}

export async function callController(name: string, method: string, ...args: any[]) {
  const c = controllers.get(name);
  if (!c || !c[method]) {
    throw new Error(`no controller ${name}.${method}`);
  }
  return c[method](...args);
}
