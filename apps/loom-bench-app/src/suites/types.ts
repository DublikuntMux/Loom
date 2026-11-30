// A suite is a named list of declarative steps; the runner needs no change to add one.
//
// Steps that need real touch input (`tap`, `longPress`, `fling`, `swipe`, `type`, `key`) are
// requests to the native driver: the app logs `[bench] need {...}`, the host runner performs the
// touch (UIAutomator / `adb shell input` on Android) and acknowledges through the server, and the
// app then waits for the step's `until` condition. The app never synthesizes input itself.
export type Until =
  | {ready: string} //                 the `bench-ready:<id>` view of a screen is mounted (JS side)
  | {event: string; since?: 'step'} // a named event was emitted after the step started
  | {ms: number}; //                   a fixed settle time

export type Measure = {
  frames?: boolean; // frame metrics + CPU window around the step (starts at the touch for touch steps)
  nav?: string; //     the screen id whose content-drawn/commit marks are tied to this step's touch
  memory?: boolean; // memory sample after the step
};

type Base = {measure?: Measure; until?: Until; name?: string};

export type Step = Base &
  (
    | {action: 'goto'; target: string; params?: object}
    | {action: 'tap'; target: string; arm?: string}
    | {action: 'longPress'; target: string; arm?: string; ms?: number}
    | {action: 'fling'; dir: 'up' | 'down'; count?: number; gapMs?: number; span?: number; ms?: number}
    | {action: 'swipe'; dir: 'up' | 'down' | 'left' | 'right'; target?: string; ms?: number}
    | {action: 'type'; target?: string; text: string; delayMs?: number}
    | {action: 'key'; key: 'back' | 'delete' | 'enter'; count?: number; gapMs?: number}
    | {action: 'js'; controller: string; method: string; args?: unknown[]}
    | {action: 'server'; event: Record<string, unknown>}
    | {action: 'wait'; ms: number}
    | {action: 'arm'; target: string}
    | {action: 'repeat'; times: number; steps: Step[]}
    | {action: 'loopUntil'; event: string; max: number; steps: Step[]}
  );

export type Suite = {
  id: string;
  description: string;
  /** The screen the suite starts on (the app boots straight into it). */
  start: string;
  steps: Step[];
  /** CPU-bound JS work every 50 ms while the suite runs (`busy:<suite>`). */
  busy?: boolean;
};
