import React, {createContext, useContext, useEffect, useMemo} from 'react';
import {Appearance} from 'react-native';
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
  soft: string;
  brandSoft: string;
  onPrimary: string;
};

// The website's tokens: the logo's cyan is the brand colour, deeper in light mode for contrast.
const light: Colors = {bg: '#ffffff', card: '#f6f6f7', text: '#3c3c43', sub: '#67676c', border: '#e2e2e3', primary: '#0a7ea4', bubbleMine: '#0a7ea4', bubbleTheirs: '#ebebef', accent: '#149eca', soft: '#f6f6f7', brandSoft: 'rgba(97,218,251,0.16)', onPrimary: '#ffffff'};
const dark: Colors = {bg: '#1b1b1f', card: '#202127', text: '#dfdfd6', sub: '#98989f', border: '#2e2e32', primary: '#61dafb', bubbleMine: '#1c6f8a', bubbleTheirs: '#2e2e32', accent: '#2fb8dd', soft: '#202127', brandSoft: 'rgba(97,218,251,0.14)', onPrimary: '#0b1a20'};

/** The current palette, read without a hook: for rows that must stay hook-free. Screens remount on a theme change. */
export const themeColors = (): Colors => (useSession.getState().theme === 'dark' ? dark : light);

/** A stylesheet built from the current palette on every access (screens remount when the theme changes). */
export function themedSheet<T extends object>(make: (c: Colors) => T): T {
  let key: Colors | undefined;
  let sheet: T;
  return new Proxy({} as T, {
    get(_, name) {
      const c = themeColors();
      if (key !== c) {
        key = c;
        sheet = make(c);
      }
      return (sheet as any)[name];
    },
  });
}

/** The theme's text colour as a style, for text inside hook-free rows. */
export const tc = () => ({color: themeColors().text});

/** A soft surface tinted by `h`, readable under the theme's text colour. */
export const tint = (h: number): string => (useSession.getState().theme === 'dark' ? `hsl(${h}, 30%, 24%)` : `hsl(${h}, 70%, 88%)`);

const Ctx = createContext<{colors: Colors; dark: boolean; nav: NavTheme}>({colors: light, dark: false, nav: DefaultTheme});

export function ThemeProvider({children}: {children: React.ReactNode}) {
  const theme = useSession(s => s.theme);
  // `when` colour-scheme styles follow the app's theme.
  useEffect(() => {
    Appearance.setColorScheme?.(theme);
  }, [theme]);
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
