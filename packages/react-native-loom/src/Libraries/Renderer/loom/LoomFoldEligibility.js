/**
 * Fold eligibility, in one place. A component whose host subtree may fold into one block uses only Loom
 * hooks, `useRef`, `useContext`, `useMemo`, `useCallback`, `useId` and props. A component that owns React
 * state (`useState`, `useReducer`, `useSyncExternalStore`, `useTransition`, `useActionState`,
 * `useOptimistic`) or is a class works exactly as before and is simply not folded: React re-renders it
 * for its own reasons, which a folded block cannot follow.
 *
 * `foldBlocker` answers for one component from the names of the hooks it calls; the runtime and the
 * devtools both ask it, so the rule and the reason shown to the developer cannot drift apart.
 */
'use strict';

const ELIGIBLE_HOOKS = new Set([
  'useLoomSignal',
  'useLoomComputed',
  'useLoomEffect',
  'useLoomValue',
  'useLoomMount',
  'useRef',
  'useContext',
  'useMemo',
  'useCallback',
  'useId',
]);

const BLOCKING_HOOKS = new Set([
  'useState',
  'useReducer',
  'useSyncExternalStore',
  'useTransition',
  'useActionState',
  'useOptimistic',
]);

/**
 * Why a component cannot fold, or null when it can. `hooks` is the list of hook names it calls (any
 * iterable); a hook this module does not know (a library's own, an effect hook) does not block.
 */
function foldBlocker(hooks, isClass) {
  if (isClass === true) {
    return 'class component';
  }
  if (hooks != null) {
    for (const name of hooks) {
      if (BLOCKING_HOOKS.has(name)) {
        return 'uses ' + name;
      }
    }
  }
  return null;
}

function isFoldEligible(hooks, isClass) {
  return foldBlocker(hooks, isClass) === null;
}

module.exports = {ELIGIBLE_HOOKS, BLOCKING_HOOKS, foldBlocker, isFoldEligible};
