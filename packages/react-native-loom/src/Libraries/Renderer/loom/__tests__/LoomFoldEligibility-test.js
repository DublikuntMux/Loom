/**
 * Fold eligibility: the rule is one function, used by the runtime and the devtools.
 */
'use strict';

const {foldBlocker, isFoldEligible} = require('../LoomFoldEligibility');

describe('fold eligibility', () => {
  it('folds a component that uses only Loom hooks, refs, context, memo hooks, ids and props', () => {
    const hooks = [
      'useLoomSignal', 'useLoomComputed', 'useLoomEffect', 'useLoomValue', 'useLoomMount',
      'useRef', 'useContext', 'useMemo', 'useCallback', 'useId',
    ];
    expect(isFoldEligible(hooks, false)).toBe(true);
    expect(foldBlocker(hooks, false)).toBeNull();
    expect(isFoldEligible([], false)).toBe(true);
  });

  it('does not fold a component with React state, and says why', () => {
    for (const name of ['useState', 'useReducer', 'useSyncExternalStore', 'useTransition', 'useActionState', 'useOptimistic']) {
      expect(isFoldEligible(['useLoomSignal', name], false)).toBe(false);
      expect(foldBlocker(['useRef', name], false)).toBe('uses ' + name);
    }
  });

  it('does not fold a class component', () => {
    expect(foldBlocker([], true)).toBe('class component');
  });

  it('does not block on a hook it does not know', () => {
    expect(isFoldEligible(['useEffect', 'useSomeLibraryThing'], false)).toBe(true);
  });
});
