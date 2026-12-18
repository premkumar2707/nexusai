import React, { createContext, useContext, useEffect, useState } from 'react';

type ThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  theme: ThemeMode;
  reducedTransparency: boolean;
  toggleTheme: () => void;
  toggleReducedTransparency: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const THEME_STORAGE_KEY = 'examnexus_theme_v2';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [reducedTransparency, setReducedTransparency] = useState<boolean>(() => {
    try {
      return localStorage.getItem('examnexus_reduced_transparency') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('theme-light');
    } else {
      root.classList.remove('dark');
      root.classList.add('theme-light');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (reducedTransparency) {
      root.classList.add('reduced-transparency');
    } else {
      root.classList.remove('reduced-transparency');
    }
    try {
      localStorage.setItem('examnexus_reduced_transparency', String(reducedTransparency));
    } catch {
      // Ignore storage quota errors
    }
  }, [reducedTransparency]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        reducedTransparency,
        toggleTheme: () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark')),
        toggleReducedTransparency: () => setReducedTransparency((prev) => !prev),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
