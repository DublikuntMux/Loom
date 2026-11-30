// Equivalence screen (launch with `loombench://screen/focus`): views whose `accessible` and `focusable` props
// are in every combination, with and without a props map large enough (more than 48 keys) to change the
// iteration order of the Java props map. A profiling build dumps the resulting view flags (LoomEquiv) after
// 7 s; compare a run with `setprop debug.loom.typed_view_props 0` against one with it on.
import React from 'react';
import {View} from 'react-native';
import {launchConfig} from '../bench/probe';

const MANY: Record<string, number> = {};
// Layout keys only: they make the props map large without changing what the view does.
for (const side of ['', 'Top', 'Right', 'Bottom', 'Left', 'Horizontal', 'Vertical', 'Start', 'End']) {
  MANY[`margin${side}`] = 1;
  MANY[`padding${side}`] = 1;
}
for (const key of ['width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'flexGrow', 'flexShrink', 'marginInline', 'marginBlock', 'paddingInline', 'paddingBlock', 'inset', 'insetInline', 'insetBlock', 'insetInlineStart', 'insetInlineEnd', 'insetBlockStart', 'insetBlockEnd', 'marginInlineStart', 'marginInlineEnd', 'paddingInlineStart', 'paddingInlineEnd', 'top', 'left', 'right', 'bottom', 'start', 'end', 'gap', 'rowGap', 'columnGap', 'aspectRatio', 'borderWidth', 'borderTopWidth', 'borderLeftWidth', 'borderRightWidth', 'borderBottomWidth', 'borderStartWidth', 'borderEndWidth', 'flex']) {
  MANY[key] = 1;
}

const COMBOS: Array<[boolean | undefined, boolean | undefined]> = [
  [false, true], [true, false], [true, true], [false, false], [true, undefined], [undefined, true], [false, undefined], [undefined, false],
];

export function FocusOrder() {
  return (
    <View style={{flex: 1, backgroundColor: '#fff'}}>
      <View nativeID={`bench-ready:${launchConfig.screen}`} style={{position: 'absolute', width: 1, height: 1}} collapsable={false} />
      <View nativeID="bench-ready:home" style={{position: 'absolute', width: 1, height: 1}} collapsable={false} />
      {COMBOS.map(([accessible, focusable], i) => (
        <View key={`s${i}`} accessible={accessible} focusable={focusable} collapsable={false} style={{height: 10, backgroundColor: '#eee'}} />
      ))}
      {COMBOS.map(([accessible, focusable], i) => (
        <View key={`b${i}`} accessible={accessible} focusable={focusable} collapsable={false} style={{height: 10, backgroundColor: '#ddd', ...MANY}} />
      ))}
    </View>
  );
}
