import React from 'react';
import Svg, {Circle, Path, Rect} from 'react-native-svg';

const PATHS: Record<string, React.ReactNode> = {
  compass: (
    <>
      <Circle cx="12" cy="12" r="9" />
      <Path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </>
  ),
  home: <Path d="M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6H9v6H5a1 1 0 01-1-1z" />,
  chat: <Path d="M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1h-8l-5 4v-4H5a1 1 0 01-1-1V6a1 1 0 011-1z" />,
  bag: (
    <>
      <Path d="M5 8h14l-1 12H6z" />
      <Path d="M9 8V7a3 3 0 016 0v1" />
    </>
  ),
  note: (
    <>
      <Path d="M7 3h7l5 5v12a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z" />
      <Path d="M14 3v5h5M9 13h6M9 17h6" />
    </>
  ),
  user: (
    <>
      <Circle cx="12" cy="8" r="4" />
      <Path d="M4 20a8 8 0 0116 0" />
    </>
  ),
  list: <Path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  grid: (
    <>
      <Rect x="4" y="4" width="7" height="7" rx="1.5" />
      <Rect x="13" y="4" width="7" height="7" rx="1.5" />
      <Rect x="4" y="13" width="7" height="7" rx="1.5" />
      <Rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  layers: <Path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5" />,
  motion: (
    <>
      <Circle cx="6" cy="12" r="2.5" />
      <Path d="M12 12h8M17 8l4 4-4 4" />
    </>
  ),
  hand: <Path d="M9 12V5.5a1.5 1.5 0 013 0V11m0-3.5a1.5 1.5 0 013 0V12m0-2.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-1a6 6 0 01-5-3l-2-3.5a1.5 1.5 0 012.5-1.5L9 15" />,
  bolt: <Path d="M13 3L5 13h6l-1 8 8-10h-6z" />,
  signal: <Path d="M3 12h3l3-7 4 14 3-7h5" />,
  type: <Path d="M5 7V5h14v2M12 5v14M9 19h6" />,
  camera: (
    <>
      <Path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z" />
      <Circle cx="12" cy="13" r="3.5" />
    </>
  ),
  gauge: (
    <>
      <Path d="M4 17a8 8 0 1116 0" />
      <Path d="M12 17l4-5" />
    </>
  ),
  rocket: (
    <>
      <Path d="M12 3c4 2 6 6 5 12h-10c-1-6 1-10 5-12z" />
      <Circle cx="12" cy="10" r="1.5" />
      <Path d="M9 18l-2 3M15 18l2 3" />
    </>
  ),
  search: (
    <>
      <Circle cx="11" cy="11" r="6" />
      <Path d="M16 16l4 4" />
    </>
  ),
  sun: (
    <>
      <Circle cx="12" cy="12" r="4" />
      <Path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
    </>
  ),
  moon: <Path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z" />,
  menu: <Path d="M4 7h16M4 12h16M4 17h16" />,
  chevron: <Path d="M9 6l6 6-6 6" />,
  columns: (
    <>
      <Rect x="4" y="4" width="16" height="16" rx="2" />
      <Path d="M12 4v16" />
    </>
  ),
  edit: <Path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />,
  wave: <Path d="M3 12c3-6 6-6 9 0s6 6 9 0" />,
  snapshot: (
    <>
      <Path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3" />
      <Circle cx="12" cy="12" r="3" />
    </>
  ),
};

export type IconName = keyof typeof PATHS;

export function Icon({name, size = 20, color = '#000', strokeWidth = 1.8, style}: {name: IconName; size?: number; color?: string; strokeWidth?: number; style?: object}) {
  return (
    <Svg style={style} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </Svg>
  );
}
