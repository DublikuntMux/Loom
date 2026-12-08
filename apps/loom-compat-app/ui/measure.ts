import {LoomDevtools} from 'react-native-loom';
import {near, report, wait, type Check} from '../report';

type Ref = {current: any};
const size = (ref: Ref) =>
  new Promise<[number, number]>(resolve =>
    ref.current ? ref.current.measure((_x: number, _y: number, w: number, h: number) => resolve([w, h])) : resolve([-1, -1]),
  );

/**
 * The same check for every UI kit: three boxes are styled through the kit (a fixed 80x40, a box that grows from 80 to 128
 * when `grow` runs, and a flex child of a 300 wide row), and their measured size is what the kit's styles must produce.
 * `_fold*` are Loom's fold counters, which `scripts/ui-compat.js` ignores when it compares a folded run with an unfolded one.
 */
export async function checkKit(
  lib: string,
  refs: {a: Ref; b: Ref; c: Ref},
  grow: () => void,
  extra?: () => Promise<Record<string, Check>>,
) {
  await wait(800);
  const a = await size(refs.a);
  const b0 = await size(refs.b);
  const c = await size(refs.c);
  grow();
  await wait(800);
  const b1 = await size(refs.b);
  let more: Record<string, Check> = {};
  try {
    more = extra ? await extra() : {};
  } catch (e: any) {
    more = {extra: false, extraError: String(e?.stack ?? e).slice(0, 400)};
  }
  const counts = (LoomDevtools as any)?.foldCounts ?? {};
  report(lib, {
    ...more,
    a: `${a[0]}x${a[1]}`,
    b0: b0[0],
    b1: b1[0],
    c: c[0],
    sized: near(a[0], 80) && near(a[1], 40),
    grew: near(b0[0], 80) && near(b1[0], 128),
    flexed: near(c[0], 300 - 80 - 12),
    _foldCompiled: counts.compiled ?? -1,
    _foldFallback: counts.fallback ?? -1,
    _foldUnfolded: counts.none ?? -1,
  });
}
