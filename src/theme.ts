import React, {createContext, type ReactNode, useContext} from 'react'

import {themes, THEME_MODES, type ThemeMode, type Theme} from './lib/theme-data.js'
export {THEME_MODES, type ThemeMode, type Theme} from './lib/theme-data.js'

const ThemeContext = createContext<Theme>(themes.dark)

export function themeFor(mode: ThemeMode): Theme {
  return themes[mode]
}

export function ThemeProvider({mode, children}: {mode: ThemeMode; children: ReactNode}) {
  return React.createElement(ThemeContext.Provider, {value: themeFor(mode)}, children)
}

export function useTheme(): Theme {
  return useContext(ThemeContext)
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value)
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  return THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length]!
}
