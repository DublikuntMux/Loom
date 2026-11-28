/**
 * The JS half of one LoomList: it keeps the previous data, diffs each new `data` into one splice, projects native rows
 * (the row's own JS runs once per item, plan 4.3 and 7.2) and writes the list ops into the commit the host config is
 * building. Scrolling never comes back here: native owns the window, and JS only hears about React-row windows, record
 * requests, throttled list events and taps.
 *
 * The host config calls `placed` (with the list's CREATE), `updated` (with each commitUpdate) and `disposed`.
 *
 * @flow
 * @format
 */

'use strict';

const {
  writeListConfig,
  writeListSplice,
  writeListRecordsHead,
  setListCount,
  dropListRecordsHead,
  writeListCommand,
  hasOps,
  commit,
} = require('../Renderer/loom/LoomBuffer');
const {writeRecord} = require('../Renderer/loom/LoomBlock');
const {NOT_NATIVE, rowOf, setProjecting} = require('../Renderer/loom/LoomBlockRuntime');
const {KeyInterner, diffData, extractKeys} = require('./LoomListDiff');

// Row flags, as in LoomListTypes.h.
const FLAG_FULL = 1;
const FLAG_STICKY = 2;

// Commands (LoomBuffer.js writeListCommand).
const CMD_SCROLL_TO_INDEX = 1;
const CMD_SCROLL_TO_KEY = 2;
const CMD_SCROLL_TO_OFFSET = 3;
const CMD_SCROLL_TO_END = 4;
const CMD_SCROLL_TO_START = 5;
const CMD_SETTLE_REORDER = 6;
const CMD_TOUCH = 7;

const ALIGN = {start: 0, center: 1, end: 2};

/** How many rows are projected with the splice that mounts or changes the list: near the anchor, plus both edges. */
const NOW_AROUND = 24;
const NOW_EDGE = 16;
/** The band that is projected in the background, in rows each side of the anchor, and the chunk size (plan 4.3). */
const BAND_ROWS = 150;
const CHUNK_ROWS = 20;

export type ListState = {
  data: $ReadOnlyArray<mixed>,
  keyExtractor: (item: any, index: number) => string,
  renderItem: (info: {item: any, index: number, previous: any, next: any}) => any,
  getItemType?: ?(item: any, index: number) => string | number,
  getItemSpan?: ?(item: any, index: number) => 'full' | 1,
  isStickyItem?: ?(item: any, index: number) => boolean,
  extraData?: mixed,
  config: $ReadOnlyArray<number>,
  nativeRows: boolean,
  initialScrollIndex?: ?number,
  initialScrollKey?: ?string,
  initialScrollAlign?: ?string,
  initialScrollOffset?: ?number,
  estimatedItemSize: number,
  onEvent: (event: any) => void,
};

class LoomListController {
  tag: number = 0;
  container: any = null;
  state: ?ListState = null;
  interner: KeyInterner = new KeyInterner();
  typeIds: Map<string | number, number> = new Map();
  data: ?$ReadOnlyArray<mixed> = null;
  keys: Array<string> = [];
  keyIds: Array<number> = [];
  extraData: mixed = undefined;
  configKey: string = '';
  /** Bench-only: accumulate projection/encoding ms per item (`loomProfile`; reported by the bench screens). */
  profile: boolean = false;
  /** Key ids that have a record (native) or a React marker, so a request is answered once per data version. */
  answered: Set<number> = new Set();
  /** key name -> index, built when first needed after a data change. */
  indexByKey: ?Map<string, number> = null;
  version: number = 0;
  idleHandle: any = null;
  anchorIndex: number = 0;
  disposedFlag: boolean = false;
  initialSent: boolean = false;
  /** Listeners for React rows (the component's window state). */
  onWindow: ?(keys: $ReadOnlyArray<string>) => void = null;
  touch: boolean = false;

  // ---- Host config hooks

  placed(instance: any): void {
    this.tag = instance.nativeTag;
    this.container = instance.container;
    this.disposedFlag = false;
    const state = instance.currentProps.loomListState;
    if (state != null) {
      this._apply(state, true);
    }
  }

  updated(instance: any, newProps: any): void {
    if (this.touch) {
      // React rows: the cells of a new window are in this commit; native re-plans once they exist (plan 8.2).
      this.touch = false;
      writeListCommand(this.tag, CMD_TOUCH, 0, 0, 0);
    }
    const state = newProps.loomListState;
    if (state != null && state !== this.state) {
      this._apply(state, false);
    }
  }

  disposed(): void {
    this.disposedFlag = true;
    this.version++;
    if (this.idleHandle != null) {
      clearTimeout(this.idleHandle);
      this.idleHandle = null;
    }
  }

  // ---- Data

  _typeId(state: ListState, item: any, index: number): number {
    if (state.getItemType == null) {
      return 0;
    }
    const type = state.getItemType(item, index);
    let id = this.typeIds.get(type);
    if (id === undefined) {
      id = this.typeIds.size + 1;
      this.typeIds.set(type, id);
    }
    return id;
  }

  _flags(state: ListState, item: any, index: number): number {
    let flags = 0;
    if (state.getItemSpan != null && state.getItemSpan(item, index) === 'full') {
      flags |= FLAG_FULL;
    }
    if (state.isStickyItem != null && state.isStickyItem(item, index)) {
      flags |= FLAG_STICKY;
    }
    return flags;
  }

  _apply(state: ListState, first: boolean): void {
    const previousState = this.state;
    this.state = state;
    const configKey = state.config.join(',');
    this.profile = state.config.length > 23 && state.config[23] === 1;
    if (configKey !== this.configKey) {
      this.configKey = configKey;
      writeListConfig(this.tag, state.config);
    }
    const extraChanged = !first && state.extraData !== this.extraData;
    this.extraData = state.extraData;
    const rowsChanged = this._syncData(state, first, extraChanged);
    if (first && !this.initialSent) {
      this.initialSent = true;
      const align = ALIGN[state.initialScrollAlign || 'start'] || 0;
      const offset = state.initialScrollOffset || 0;
      if (state.initialScrollKey != null) {
        const id = this.interner.intern(state.initialScrollKey);
        writeListCommand(this.tag, CMD_SCROLL_TO_KEY, id, align, offset);
      } else if (state.initialScrollIndex != null) {
        writeListCommand(this.tag, CMD_SCROLL_TO_INDEX, state.initialScrollIndex, align, offset);
      }
    }
    if (previousState !== null && previousState !== undefined && rowsChanged) {
      this._scheduleBand();
    } else if (first) {
      this._scheduleBand();
    }
  }

  /** Diffs `state.data` against the previous data and writes one splice. Returns true when rows changed. */
  _syncData(state: ListState, first: boolean, extraChanged: boolean): boolean {
    const next = state.data;
    const nextKeys = extractKeys(next, state.keyExtractor);
    const splice = diffData(this.data, this.keys, next, (item, index) => nextKeys[index]);
    const previousData = this.data;
    this.data = next;
    this.keys = nextKeys;
    this.indexByKey = null;
    if (splice === null || splice === undefined) {
      if (extraChanged) {
        this.answered.clear();
        this.version++;
        this._projectBand(this.anchorIndex, NOW_AROUND);
        return true;
      }
      return false;
    }
    this.version++;
    const count = splice.keys.length;
    const ids = new Array(count);
    const types = new Array(count);
    const flags = new Array(count);
    for (let i = 0; i < count; i++) {
      const index = splice.start + i;
      const item: any = next[index];
      ids[i] = this.interner.intern(splice.keys[i]);
      types[i] = this._typeId(state, item, index);
      flags[i] = this._flags(state, item, index);
    }
    writeListSplice(this.tag, splice.start, splice.deleteCount, ids, types, flags);
    if (extraChanged) {
      this.answered.clear();
    }
    // The records the list needs right away: new rows near the anchor and the edges, and the neighbours that read
    // `previous` / `next` at both edges of the splice (plan 4.3).
    const around = first ? this._initialAnchor(state) : this.anchorIndex;
    this.anchorIndex = around;
    this._projectNow(state, splice, around, previousData);
    return true;
  }

  _initialAnchor(state: ListState): number {
    if (state.initialScrollIndex != null) {
      return state.initialScrollIndex;
    }
    if (state.initialScrollKey != null) {
      const index = this.keys.indexOf(state.initialScrollKey);
      return index < 0 ? 0 : index;
    }
    return state.config[9] === 1 ? Math.max(0, this.keys.length - 1) : 0;
  }

  _projectNow(state: ListState, splice: any, around: number, previousData: any): void {
    if (!state.nativeRows) {
      return;
    }
    const total = this.keys.length;
    const wanted: Set<number> = new Set();
    const addRange = (from: number, to: number) => {
      for (let i = Math.max(0, from); i < Math.min(total, to); i++) {
        wanted.add(i);
      }
    };
    const inSplice = (i: number) => i >= splice.start && i < splice.start + splice.keys.length;
    const nearAnchor = (i: number) => Math.abs(i - around) <= NOW_AROUND;
    // New rows near the anchor or at an edge.
    for (let i = splice.start; i < splice.start + splice.keys.length; i++) {
      if (nearAnchor(i) || i < NOW_EDGE || i >= total - NOW_EDGE) {
        wanted.add(i);
      }
    }
    // Rows whose object changed but whose key stayed: re-projected when they are inside the band.
    for (let m = 0; m < splice.maybeChanged.length; m++) {
      const i = splice.maybeChanged[m];
      if (nearAnchor(i) || i < NOW_EDGE || i >= total - NOW_EDGE) {
        wanted.add(i);
      }
    }
    // The neighbours at both edges of the splice (a row that reads previous/next).
    addRange(splice.start - 1, splice.start);
    addRange(splice.start + splice.keys.length, splice.start + splice.keys.length + 1);
    // On first mount: the window around the anchor and both edges.
    if (previousData == null) {
      addRange(around - NOW_AROUND, around + NOW_AROUND);
      addRange(0, NOW_EDGE);
      addRange(total - NOW_EDGE, total);
    }
    void inSplice;
    const sorted = Array.from(wanted).sort((a, b) => Math.abs(a - around) - Math.abs(b - around));
    this._writeRecords(state, sorted, true);
  }

  /** Projects `indices` into one `ListRecords` op. Rows that cannot be native are marked as React rows (template 0). */
  _writeRecords(state: ListState, indices: $ReadOnlyArray<number>, force: boolean): number {
    if (indices.length === 0) {
      return 0;
    }
    const profileStart = this.profile ? Date.now() : 0;
    const slot = writeListRecordsHead(this.tag);
    let written = 0;
    for (let n = 0; n < indices.length; n++) {
      const index = indices[n];
      if (index < 0 || index >= this.keys.length) {
        continue;
      }
      const id = this.interner.intern(this.keys[index]);
      if (!force && this.answered.has(id)) {
        continue;
      }
      if (this._project(state, index, id)) {
        this.answered.add(id);
        written++;
      }
    }
    if (written === 0) {
      dropListRecordsHead(slot);
    } else {
      setListCount(slot, written);
    }
    if (this.profile) {
      const stats = ((globalThis: any).__llProfile = (globalThis: any).__llProfile || {items: 0, ms: 0, chunks: 0});
      stats.items += written;
      stats.ms += Date.now() - profileStart;
      stats.chunks += 1;
    }
    return written;
  }

  /** One record: the row's own JS, run as a plain function in projection mode. False when the row is a React row. */
  _project(state: ListState, index: number, keyId: number): boolean {
    const data: any = this.data;
    const item = data[index];
    const element = state.renderItem({
      item,
      index,
      previous: index > 0 ? data[index - 1] : undefined,
      next: index + 1 < data.length ? data[index + 1] : undefined,
    });
    const type = element != null && typeof element === 'object' ? element.type : null;
    const row = rowOf(type);
    let written = false;
    if (row !== null) {
      let projected = null;
      setProjecting(true);
      try {
        projected = row(element.props);
      } catch (error) {
        projected = null;
      } finally {
        setProjecting(false);
      }
      if (projected != null && projected !== NOT_NATIVE && projected.desc !== undefined) {
        written = writeRecord(keyId, projected.desc, projected.values);
      }
    } else if (__DEV__) {
      reportReactRow(type);
    }
    if (!written && this.profile) {
      const stats = ((globalThis: any).__llProfile = (globalThis: any).__llProfile || {items: 0, ms: 0, chunks: 0});
      stats.react = (stats.react || 0) + 1;
    }
    if (!written) {
      // A React row: template 0 tells native the row has no record and is rendered by React.
      const {writeListRecordHead} = require('../Renderer/loom/LoomBuffer');
      writeListRecordHead(keyId, 0);
    }
    return true;
  }

  // ---- Background projection (plan 4.3: the band, nearest first, in idle chunks)

  _scheduleBand(): void {
    if (this.idleHandle != null || this.disposedFlag || this.state == null || !this.state.nativeRows) {
      return;
    }
    const version = this.version;
    this.idleHandle = setTimeout(() => {
      this.idleHandle = null;
      if (version !== this.version || this.disposedFlag) {
        return;
      }
      this._projectBandChunk(version);
    }, 0);
  }

  _projectBand(center: number, rows: number): void {
    const state = this.state;
    if (state == null || !state.nativeRows) {
      return;
    }
    const indices = [];
    for (let i = Math.max(0, center - rows); i < Math.min(this.keys.length, center + rows); i++) {
      indices.push(i);
    }
    indices.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
    this._writeRecords(state, indices, true);
  }

  _projectBandChunk(version: number): void {
    const state = this.state;
    if (state == null || this.keys.length === 0) {
      return;
    }
    const center = this.anchorIndex;
    const indices = [];
    for (let distance = 0; distance <= BAND_ROWS && indices.length < CHUNK_ROWS; distance++) {
      for (const i of distance === 0 ? [center] : [center + distance, center - distance]) {
        if (i >= 0 && i < this.keys.length && !this.answered.has(this.interner.intern(this.keys[i]))) {
          indices.push(i);
          if (indices.length >= CHUNK_ROWS) {
            break;
          }
        }
      }
    }
    if (indices.length === 0) {
      return;
    }
    this._writeRecords(state, indices, false);
    this._flush();
    if (version === this.version && !this.disposedFlag) {
      this._scheduleBand();
    }
  }

  _flush(): void {
    if (hasOps() && this.container != null) {
      commit(this.container.containerTag);
    }
  }

  // ---- Events from native

  handleEvent(event: any): void {
    const state = this.state;
    if (state == null || this.disposedFlag) {
      return;
    }
    switch (event.type) {
      case 'window': {
        // React rows: the keys native wants mounted.
        const names = [];
        for (let i = 0; i < event.keys.length; i++) {
          names.push(this.interner.nameOf(event.keys[i]));
        }
        if (typeof event.anchorIndex === 'number') {
          this.anchorIndex = event.anchorIndex;
        }
        this.touch = true;
        if (this.onWindow != null) {
          this.onWindow(names);
        }
        break;
      }
      case 'need': {
        // Native wants records for rows it has no answer for (a jump outside the band, an underfilled first mount).
        const indices = [];
        const lookup = this._indexByKey();
        for (let i = 0; i < event.keys.length; i++) {
          const index = lookup.get(this.interner.nameOf(event.keys[i]));
          if (index !== undefined) {
            indices.push(index);
          }
        }
        this._writeRecords(state, indices, true);
        this._flush();
        break;
      }
      case 'anchor': {
        this.anchorIndex = event.index;
        this._scheduleBand();
        state.onEvent(event);
        break;
      }
      case 'press': {
        this._press(state, event);
        break;
      }
      case 'viewable': {
        const mapKeys = (ids: Array<number>) => ids.map(id => this.interner.nameOf(id));
        state.onEvent({...event, entered: mapKeys(event.entered), left: mapKeys(event.left)});
        break;
      }
      default:
        state.onEvent(event);
    }
  }

  _indexByKey(): Map<string, number> {
    if (this.indexByKey == null) {
      const map = new Map();
      for (let i = 0; i < this.keys.length; i++) {
        map.set(this.keys[i], i);
      }
      this.indexByKey = map;
    }
    return this.indexByKey;
  }

  /** A tap on a native row: project that one item again, take the fresh handler from the result and call it. */
  _press(state: ListState, event: any): void {
    const name = this.interner.nameOf(event.key);
    const index = this._indexByKey().get(name);
    if (index === undefined) {
      return;
    }
    const data: any = this.data;
    const element = state.renderItem({
      item: data[index],
      index,
      previous: index > 0 ? data[index - 1] : undefined,
      next: index + 1 < data.length ? data[index + 1] : undefined,
    });
    const row = rowOf(element != null && typeof element === 'object' ? element.type : null);
    if (row === null) {
      return;
    }
    let projected = null;
    setProjecting(true);
    try {
      projected = row(element.props);
    } finally {
      setProjecting(false);
    }
    if (projected == null || projected === NOT_NATIVE || projected.desc === undefined) {
      return;
    }
    const node = projected.desc.nodes[event.node];
    if (node == null || node.dynamic == null) {
      return;
    }
    const propName = event.kind === 'longPress' ? 'onLongPress' : 'onPress';
    for (let d = 0; d < node.dynamic.length; d += 2) {
      if (node.dynamic[d] === propName) {
        const handler = projected.values[node.dynamic[d + 1]];
        if (typeof handler === 'function') {
          handler({nativeEvent: {key: name}});
        }
        return;
      }
    }
  }

  // ---- Commands (imperative handle)

  _command(command: number, a: number, b: number, c: number): void {
    if (this.tag === 0 || this.container == null) {
      return;
    }
    writeListCommand(this.tag, command, a, b, c);
    this._flush();
  }

  scrollToIndex(index: number, align: string, offset: number, animated: boolean): void {
    this._command(CMD_SCROLL_TO_INDEX, index, (ALIGN[align] || 0) + (animated ? 8 : 0), offset);
  }

  scrollToKey(key: string, align: string, offset: number, animated: boolean): void {
    this._command(CMD_SCROLL_TO_KEY, this.interner.intern(key), (ALIGN[align] || 0) + (animated ? 8 : 0), offset);
  }

  scrollToOffset(offset: number, animated: boolean): void {
    this._command(CMD_SCROLL_TO_OFFSET, offset, animated ? 1 : 0, 0);
  }

  scrollToEnd(animated: boolean): void {
    this._command(CMD_SCROLL_TO_END, animated ? 1 : 0, 0, 0);
  }

  scrollToStart(animated: boolean): void {
    this._command(CMD_SCROLL_TO_START, animated ? 1 : 0, 0, 0);
  }

  /** The app's data confirmed (or rejected) a reorder: native settles its overlay (plan 18.5). */
  settleReorder(accepted: boolean): void {
    this._command(CMD_SETTLE_REORDER, accepted ? 1 : 0, 0, 0);
  }
}

const reported: Set<any> = new Set();
function reportReactRow(type: any): void {
  const name = type == null ? 'a host element' : typeof type === 'function' ? type.displayName || type.name : String(type);
  if (reported.has(name)) {
    return;
  }
  reported.add(name);
  if (typeof type === 'function' && type.loomRow !== true) {
    console.info(
      `LoomList: rows of "${name}" render as React rows (it is not a folded, hook-free row component). ` +
        'They keep React state; native rows need a component with no hooks whose root is a View or Text tree.',
    );
  }
}

module.exports = {LoomListController, FLAG_FULL, FLAG_STICKY, CMD_SETTLE_REORDER};
