// First-screen snapshots for the bench's four TTI screens. The setting itself is native: iOS reads
// the `LoomSnapshot` launch argument / user default, Android the `debug.loom.snapshot` property; with
// it off `capture` is a no-op.
import {LoomSnapshot} from 'react-native/Libraries/Loom';

const SNAPSHOT_ROUTES = new Set(['home', 'chats', 'notes', 'shop', 'longlist', 'longlist-center']);

/** Called once per screen, after its ready marks: captures the tree this launch rendered. */
export function captureSnapshot(routeKey: string) {
  if (SNAPSHOT_ROUTES.has(routeKey)) {
    LoomSnapshot.capture(routeKey);
  }
}
