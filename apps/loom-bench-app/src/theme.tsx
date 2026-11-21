import React, {createContext, useContext, useMemo} from 'react';
import {DarkTheme, DefaultTheme, type Theme as NavTheme} from '@react-navigation/native';
import {useSession} from './store';

export type Colors = {
  bg: string;
  card: string;
  text: string;
  sub: string;
  border: string;
  primary: string;
  bubbleMine: string;
  bubbleTheirs: string;
  accent: string;
};

const light: Colors = {bg: '#f4f5f7', card: '#ffffff', text: '#14171a', sub: '#657786', border: '#e1e8ed', primary: '#1d9bf0', bubbleMine: '#1d9bf0', bubbleTheirs: '#e8ebed', accent: '#7856ff'};
const dark: Colors = {bg: '#0b0d10', card: '#16181c', text: '#e7e9ea', sub: '#71767b', border: '#2f3336', primary: '#1d9bf0', bubbleMine: '#1a6fb8', bubbleTheirs: '#2a2d31', accent: '#9d86ff'};

const Ctx = createContext<{colors: Colors; dark: boolean; nav: NavTheme}>({colors: light, dark: false, nav: DefaultTheme});

export function ThemeProvider({children}: {children: React.ReactNode}) {
  const theme = useSession(s => s.theme);
  const value = useMemo(() => {
    const colors = theme === 'dark' ? dark : light;
    const base = theme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      colors,
      dark: theme === 'dark',
      nav: {...base, colors: {...base.colors, background: colors.bg, card: colors.card, text: colors.text, border: colors.border, primary: colors.primary}},
    };
  }, [theme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
