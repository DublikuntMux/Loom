import React from 'react';
import Svg, {G, Line, Rect} from 'react-native-svg';

const ROWS = [34, 48, 62];
const COLS = [54, 68, 82];

/** The Loom logo: the app icon with `tile`, the bare weave for the splash screen. */
export function LoomMark({size = 44, tile = true}: {size?: number; tile?: boolean}) {
  const weave = (
    <G strokeLinecap="round">
      {ROWS.map(y => (
        <Line key={y} x1="6" y1={y} x2="88" y2={y} stroke="#E6EDF5" strokeWidth="6" />
      ))}
      {COLS.map(x => (
        <React.Fragment key={x}>
          <Line x1={x} y1="22" x2={x} y2="74" stroke="#20232A" strokeWidth="14" />
          <Line x1={x} y1="22" x2={x} y2="74" stroke="#61DAFB" strokeWidth="8" />
        </React.Fragment>
      ))}
    </G>
  );
  if (tile) {
    return (
      <Svg width={size} height={size} viewBox="0 0 128 128">
        <Rect x="0.75" y="0.75" width="126.5" height="126.5" rx="28" fill="#20232A" stroke="#3A3F4B" strokeWidth="1.5" />
        <G transform="translate(16 16)">{weave}</G>
      </Svg>
    );
  }
  return (
    <Svg width={size} height={(size * 63) / 92} viewBox="2 17 92 63">
      {weave}
    </Svg>
  );
}
