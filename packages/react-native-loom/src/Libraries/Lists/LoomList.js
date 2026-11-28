/**
 * LoomList: a list whose windowing, layout and recycling run natively (plan: .local/loom-list-plan.md). JS keeps the data
 * and the rows' code. Scrolling costs JS nothing for native rows; React rows are mounted for the window native asks for.
 *
 * @flow
 * @format
 */

'use strict';

const React = require('react');
const {Dimensions, StyleSheet, View} = require('react-native');
const LoomListNativeComponent = require('./LoomListNativeComponent').default;
const {LoomListController} = require('./LoomListController');
const {RowKeyContext} = require('./LoomListHooks');
const {flattenSections, addChrome, isChrome, HEADER_ROW, FOOTER_ROW} = require('./LoomListSections');
const {assignSlots} = require('./LoomListSlots');

const KIND = {list: 0, grid: 1, masonry: 2};

export type LoomListProps = {
  data?: $ReadOnlyArray<any>,
  sections?: $ReadOnlyArray<any>,
  keyExtractor: (item: any, index: number) => string,
  renderItem: (info: {item: any, index: number, previous: any, next: any, section?: any}) => React.Node,
  renderSectionHeader?: ?({section: any}) => React.Node,
  renderSectionFooter?: ?({section: any}) => React.Node,
  getItemType?: ?(item: any, index: number) => string | number,
  getItemSpan?: ?(item: any, index: number) => 'full' | 1,
  isStickyItem?: ?(item: any, index: number) => boolean,
  stickySectionHeaders?: boolean,
  recycleItems?: boolean,
  nativeRows?: boolean,
  horizontal?: boolean,
  estimatedItemSize?: number,
  itemGap?: number,
  numColumns?: number,
  masonry?: boolean,
  columnGap?: number,
  contentContainerStyle?: any,
  ListHeaderComponent?: any,
  ListFooterComponent?: any,
  ListEmptyComponent?: any,
  initialScrollIndex?: number,
  initialScrollKey?: string,
  initialScrollAlign?: 'start' | 'center' | 'end',
  initialScrollOffset?: number,
  keepEdgesWarm?: boolean,
  alignItemsAtEnd?: boolean,
  maintainScrollAtEnd?: boolean | {threshold?: number},
  onStartReached?: ?(info: {distanceFromStart: number}) => void,
  onStartReachedThreshold?: number,
  onEndReached?: ?(info: {distanceFromEnd: number}) => void,
  onEndReachedThreshold?: number,
  onViewableItemsChanged?: ?(info: {viewableItems: Array<any>, changed: Array<any>}) => void,
  reorderable?: boolean,
  reorderScope?: 'list' | 'section',
  onReorder?: ?(info: {key: string, fromIndex: number, toIndex: number, toSection?: ?string}) => void,
  extraData?: mixed,
  listId?: string,
  style?: any,
  ...
};

export type LoomListHandle = {
  scrollToIndex: ({index: number, animated?: boolean, align?: string, offset?: number}) => void,
  scrollToKey: ({key: string, animated?: boolean, align?: string, offset?: number}) => void,
  scrollToOffset: ({offset: number, animated?: boolean}) => void,
  scrollToEnd: ({animated?: boolean}) => void,
  scrollToStart: ({animated?: boolean}) => void,
  getAnchor: () => ?{key: string, index: number, offset: number},
  settleReorder: (accepted: boolean) => void,
};

function hashId(id: ?string): number {
  if (id == null) {
    return 0;
  }
  let hash = 5381;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) + hash + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) + 1;
}

/** The numbers the list core reads as its settings: the order is LoomListController.cpp `readConfig`. */
function configWords(props: LoomListProps, nativeRows: boolean, hasSections: boolean): Array<number> {
  const columns = Math.max(1, props.numColumns || 1);
  const kind = columns > 1 ? (props.masonry === true ? KIND.masonry : KIND.grid) : KIND.list;
  const padding = StyleSheet.flatten(props.contentContainerStyle) || {};
  const horizontal = props.horizontal === true;
  const padStart = (horizontal ? padding.paddingLeft ?? padding.paddingHorizontal : padding.paddingTop ?? padding.paddingVertical) ?? padding.padding ?? 0;
  const padEnd = (horizontal ? padding.paddingRight ?? padding.paddingHorizontal : padding.paddingBottom ?? padding.paddingVertical) ?? padding.padding ?? 0;
  const padCrossStart = (horizontal ? padding.paddingTop ?? padding.paddingVertical : padding.paddingLeft ?? padding.paddingHorizontal) ?? padding.padding ?? 0;
  const padCrossEnd = (horizontal ? padding.paddingBottom ?? padding.paddingVertical : padding.paddingRight ?? padding.paddingHorizontal) ?? padding.padding ?? 0;
  const maintain = props.maintainScrollAtEnd;
  const maintainThreshold = maintain == null || maintain === false ? -1 : maintain === true ? 0.1 : maintain.threshold ?? 0.1;
  return [
    kind, // 0
    columns, // 1
    props.columnGap ?? 0, // 2
    props.itemGap ?? 0, // 3
    padStart, // 4
    padEnd, // 5
    padCrossStart, // 6
    padCrossEnd, // 7
    props.estimatedItemSize ?? 64, // 8
    props.alignItemsAtEnd === true ? 1 : 0, // 9
    props.keepEdgesWarm === false ? 0 : 1, // 10
    props.onStartReachedThreshold ?? 1, // 11
    props.onEndReachedThreshold ?? 1, // 12
    horizontal ? 1 : 0, // 13
    props.recycleItems !== false ? 1 : 0, // 14
    nativeRows ? 1 : 0, // 15
    props.reorderable === true ? 1 : 0, // 16
    props.reorderScope === 'section' ? 1 : 0, // 17
    hasSections && props.stickySectionHeaders === true ? 1 : 0, // 18
    hashId(props.listId), // 19
    maintainThreshold, // 20
    1, // 21: hold the list's content until the first frame is complete (plan 9.2)
    props.loomTestHooks === true ? 1 : 0, // 22: bench-only stale-frame check (LoomListController publishes loomRows)
    props.loomProfile === true ? 1 : 0, // 23: bench-only projection timing (`globalThis.__llProfile`)
  ];
}

function initialCount(estimated: number, horizontal: boolean): number {
  const window = Dimensions.get('window');
  const extent = horizontal ? window.width : window.height;
  return Math.min(60, Math.ceil((extent / Math.max(1, estimated)) * 1.25) + 2);
}

function LoomListImpl(props: LoomListProps, ref: any): React.Node {
  const controllerRef = React.useRef<?LoomListController>(null);
  if (controllerRef.current == null) {
    controllerRef.current = new LoomListController();
  }
  const controller: LoomListController = controllerRef.current;

  const hasSections = props.sections != null;
  const sectionCache = React.useRef<any>(null);
  const flat = React.useMemo(
    () => (props.sections != null ? flattenSections(props.sections, sectionCache, props) : null),
    [props.sections, props.renderSectionHeader, props.renderSectionFooter, props.stickySectionHeaders],
  );
  const baseRows: $ReadOnlyArray<any> = flat != null ? flat.rows : props.data ?? EMPTY;
  const hasHeader = props.ListHeaderComponent != null;
  const hasFooter = props.ListFooterComponent != null;
  const hasEmpty = props.ListEmptyComponent != null;
  const data = React.useMemo(() => addChrome(baseRows, hasHeader, hasFooter, hasEmpty), [baseRows, hasHeader, hasFooter, hasEmpty]);
  const baseKey = flat != null ? flat.keyExtractor : props.keyExtractor;
  const baseRender = flat != null ? flat.renderItem(props.renderItem, props.renderSectionHeader, props.renderSectionFooter) : props.renderItem;
  const chromeKey = (row: any, index: number) => (isChrome(row) ? '__loom_' + row.loomChrome : baseKey(row, index));
  const keyExtractor = hasHeader || hasFooter || hasEmpty ? chromeKey : baseKey;
  const renderItem = (info: any) => {
    if (isChrome(info.item)) {
      const chrome = info.item === HEADER_ROW ? props.ListHeaderComponent : info.item === FOOTER_ROW ? props.ListFooterComponent : props.ListEmptyComponent;
      return typeof chrome === 'function' ? React.createElement(chrome) : chrome;
    }
    return baseRender({...info, previous: isChrome(info.previous) ? undefined : info.previous, next: isChrome(info.next) ? undefined : info.next});
  };

  const nativeRows = props.nativeRows !== false;
  // React rows recycle by default (plan 7.3): a fixed set of cells is reassigned as rows leave and enter the window.
  // `recycleItems={false}` keys cells by item instead, for rows that must keep their own state or a native player.
  const recycle = props.recycleItems !== false;
  const anchorRef = React.useRef<any>(null);
  const propsRef = React.useRef<LoomListProps>(props);
  propsRef.current = props;

  // ---- React rows: the keys native wants mounted.
  const [windowKeys, setWindowKeys] = React.useState<?$ReadOnlyArray<string>>(null);
  const slots = React.useRef<Map<string, number>>(new Map());
  React.useEffect(() => {
    controller.onWindow = keys => setWindowKeys(keys);
    return () => {
      controller.onWindow = null;
    };
  }, [controller]);

  const onEvent = React.useCallback((event: any) => {
    const current = propsRef.current;
    switch (event.type) {
      case 'anchor':
        anchorRef.current = {key: controller.interner.nameOf(event.key), index: event.index, offset: event.offset};
        break;
      case 'startReached':
        current.onStartReached?.({distanceFromStart: event.distance});
        break;
      case 'endReached':
        current.onEndReached?.({distanceFromEnd: event.distance});
        break;
      case 'viewable': {
        if (current.onViewableItemsChanged != null) {
          const lookup = controller._indexByKey();
          const toItem = (name: string) => {
            const index = lookup.get(name);
            return index === undefined ? null : {key: name, index, item: (controller.data: any)[index], isViewable: true};
          };
          current.onViewableItemsChanged({
            viewableItems: (event.entered: Array<string>).map(toItem).filter(Boolean),
            changed: [
              ...(event.entered: Array<string>).map(toItem).filter(Boolean),
              ...(event.left: Array<string>).map(name => {
                const row = toItem(name);
                return row == null ? null : {...row, isViewable: false};
              }).filter(Boolean),
            ],
          });
        }
        break;
      }
      case 'reorder':
        current.onReorder?.({
          key: controller.interner.nameOf(event.key),
          fromIndex: event.from,
          toIndex: event.to,
          toSection: event.section != null ? String(event.section) : null,
        });
        break;
      case 'refresh':
        // The host's pull-to-refresh: run the app's RefreshControl handler (the element itself is never mounted).
        current.refreshControl?.props?.onRefresh?.();
        break;
      default:
        break;
    }
  }, [controller]);

  const config = React.useMemo(
    () => configWords(props, nativeRows, hasSections),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      props.numColumns,
      props.masonry,
      props.columnGap,
      props.itemGap,
      props.contentContainerStyle,
      props.horizontal,
      props.estimatedItemSize,
      props.alignItemsAtEnd,
      props.keepEdgesWarm,
      props.onStartReachedThreshold,
      props.onEndReachedThreshold,
      props.recycleItems,
      props.reorderable,
      props.reorderScope,
      props.stickySectionHeaders,
      props.listId,
      props.maintainScrollAtEnd,
      nativeRows,
      hasSections,
    ],
  );

  const state = React.useMemo(
    () => ({
      data,
      keyExtractor,
      renderItem: (info: any) => renderItem(info),
      getItemType: props.getItemType,
      getItemSpan: chromeAware(flat != null ? flat.getItemSpan(props.getItemSpan) : props.getItemSpan, 'full'),
      isStickyItem: chromeAware(flat != null ? flat.isStickyItem(props.isStickyItem) : props.isStickyItem, false),
      extraData: props.extraData,
      config,
      nativeRows,
      initialScrollIndex: props.initialScrollIndex,
      initialScrollKey: props.initialScrollKey,
      initialScrollAlign: props.initialScrollAlign,
      initialScrollOffset: props.initialScrollOffset,
      estimatedItemSize: props.estimatedItemSize ?? 64,
      onEvent,
    }),
    // renderItem identity is ignored on purpose (an inline arrow is new on every render); extraData re-projects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, keyExtractor, props.getItemType, props.getItemSpan, props.isStickyItem, props.extraData, config, nativeRows, onEvent, flat],
  );
  // The projection and the cells always call the latest renderItem.
  (state: any).renderItem = (info: any) => renderItem(info);

  React.useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: ({index, animated, align, offset}) => controller.scrollToIndex(index, align ?? 'start', offset ?? 0, animated === true),
      scrollToKey: ({key, animated, align, offset}) => controller.scrollToKey(key, align ?? 'start', offset ?? 0, animated === true),
      scrollToOffset: ({offset, animated}) => controller.scrollToOffset(offset, animated === true),
      scrollToEnd: opts => controller.scrollToEnd(opts?.animated === true),
      scrollToStart: opts => controller.scrollToStart(opts?.animated === true),
      getAnchor: () => anchorRef.current,
      settleReorder: accepted => controller.settleReorder(accepted),
    }),
    [controller],
  );

  // ---- The cells of React rows (plan 7.3, 7.4).
  const total = data.length;
  let cellKeys: $ReadOnlyArray<string>;
  if (windowKeys != null) {
    cellKeys = windowKeys;
  } else if (!nativeRows) {
    // Every row is a React row: render the rows around the initial anchor before native has said anything.
    const count = initialCount(props.estimatedItemSize ?? 64, props.horizontal === true);
    const anchor = props.initialScrollIndex ?? (props.alignItemsAtEnd === true ? Math.max(0, total - count) : 0);
    const keys: Array<string> = [];
    for (let i = Math.max(0, anchor); i < Math.min(total, anchor + count); i++) {
      keys.push(keyExtractor(data[i], i));
    }
    cellKeys = keys;
  } else {
    // Native decides which rows are React rows (mixed lists); until its first window event there is nothing to mount.
    // Rendering the initial window here would pile React cells over the native rows of the same keys.
    cellKeys = EMPTY;
  }
  const children: Array<React.Node> = [];
  if (cellKeys.length > 0) {
    const lookup = controller._indexByKey();
    if (controller.data !== data) {
      // The data changed in this render and the controller has not seen it yet: look keys up from the new array.
      lookup.clear();
      for (let i = 0; i < total; i++) {
        lookup.set(controller.keys[i] ?? keyExtractor(data[i], i), i);
      }
    }
    const assignment = recycle ? assignSlots(slots.current, cellKeys) : null;
    if (assignment != null) {
      slots.current = assignment.slotOf;
    }
    for (let i = 0; i < cellKeys.length; i++) {
      const name = cellKeys[i];
      const index = lookup.get(name) ?? (controller.keys.indexOf(name) >= 0 ? controller.keys.indexOf(name) : -1);
      if (index < 0 || index >= total) {
        continue;
      }
      const item = data[index];
      const keyId = controller.interner.intern(name);
      children.push(
        <View
          key={recycle && assignment != null ? 'slot' + String(assignment.slotOf.get(name)) : name}
          nativeID={'loomcell:' + String(keyId)}
          style={styles.cell}>
          <RowKeyContext.Provider value={name}>
            {renderItem({
              item,
              index,
              previous: index > 0 ? data[index - 1] : undefined,
              next: index + 1 < total ? data[index + 1] : undefined,
            })}
          </RowKeyContext.Provider>
        </View>,
      );
    }
  }

  if (__DEV__) {
    warnUnsupportedProps(props);
  }
  const horizontal = props.horizontal === true;
  const refreshControl = props.refreshControl;
  const refreshProps = refreshControl != null && refreshControl.props != null ? refreshControl.props : null;
  // RN's ScrollView resolves the two named deceleration rates in JS; the hosts take a number.
  const decelerationRate =
    props.decelerationRate === 'normal' ? 0.998 : props.decelerationRate === 'fast' ? 0.99 : props.decelerationRate;
  return (
    <LoomListNativeComponent
      {...(props: any)}
      style={[styles.list, horizontal ? styles.horizontal : null, props.style]}
      horizontal={horizontal}
      decelerationRate={decelerationRate}
      loomListController={controller}
      loomListState={state}
      loomListId={hashId(props.listId)}
      // A screen reader announces the host as a list and can say how many rows it has (plan 6.4, accessibility).
      accessibilityRole={props.accessibilityRole ?? 'list'}
      loomItemCount={data.length}
      // refreshControl is read in JS: the host gets its props, never the RN element (plan 6.4).
      refreshControl={undefined}
      loomRefresh={refreshProps != null}
      loomRefreshing={refreshProps != null && refreshProps.refreshing === true}
      loomRefreshTint={refreshProps?.tintColor ?? undefined}
      loomRefreshTitle={refreshProps?.title ?? undefined}
      loomRefreshTitleColor={refreshProps?.titleColor ?? undefined}
      onLoomListEvent={(event: any) => controller.handleEvent(event.nativeEvent)}
      // The list wraps its own header, footer and empty component as rows (plan 13); they are not rendered here.
    >
      {children}
    </LoomListNativeComponent>
  );
}

const EMPTY: $ReadOnlyArray<any> = [];

// Props that are not part of v1 (plan 2, 6.4): a dev warning beats a prop that silently does nothing.
const UNSUPPORTED_PROPS = [
  'stickyHeaderIndices',
  'viewabilityConfig',
  'maintainVisibleContentPosition',
  'inverted',
  'getItemLayout',
];
const warnedUnsupported = new Set<string>();

function warnUnsupportedProps(props: any): void {
  for (const key of UNSUPPORTED_PROPS) {
    if (props[key] != null && !warnedUnsupported.has(key)) {
      warnedUnsupported.add(key);
      console.warn(
        `LoomList: \`${key}\` is not supported in v1 and is ignored; see plan section 2 for the supported surface.`,
      );
    }
  }
  if (props.contentContainerStyle != null && !warnedUnsupported.has('contentContainerStyle')) {
    const style = StyleSheet.flatten(props.contentContainerStyle);
    const dropped = Object.keys(style ?? {}).filter(key => !key.startsWith('padding'));
    if (dropped.length > 0) {
      warnedUnsupported.add('contentContainerStyle');
      console.warn(
        `LoomList: contentContainerStyle is mapped to padding only; dropped: ${dropped.join(', ')} (plan 6.4).`,
      );
    }
  }
}

/** Chrome rows (header, footer, empty) are full-span and not sticky, whatever the app's callbacks say about items. */
function chromeAware(callback: any, chromeValue: any): any {
  if (callback == null && chromeValue === false) {
    return callback;
  }
  return (row: any, index: number) => (isChrome(row) ? chromeValue : callback != null ? callback(row, index) : 1);
}

const styles = StyleSheet.create({
  list: {flexGrow: 1, flexShrink: 1, overflow: 'hidden'},
  horizontal: {flexDirection: 'row'},
  cell: {position: 'absolute', left: 0, top: 0},
});

const LoomList: React.AbstractComponent<LoomListProps, LoomListHandle> = React.forwardRef<LoomListProps, LoomListHandle>(LoomListImpl);
LoomList.displayName = 'LoomList';

module.exports = LoomList;
