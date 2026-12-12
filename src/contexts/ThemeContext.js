import React, { createContext, useContext, useState, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

// MIDNIGHT BLUE — the active dark theme
const DARK = {
  bg: '#060d14',
  surface: '#0f2033',
  input: '#0d1b2a',
  inputField: 'rgba(255,255,255,0.07)',
  header: '#0d1b2a',
  tabBar: '#0a1520',
  bottomNav: '#0d1b2a',
  sectionHeader: '#0a1520',
  text: '#E8F4F8',
  secondary: '#4a7fa5',
  accent: '#00A86B',
  sentBubble: '#00A86B',
  receivedBubble: '#0f2033',
  receivedBubbleBorder: 'rgba(0,168,107,0.15)',
  receivedBubbleText: '#a8c8e8',
  border: 'rgba(255,255,255,0.07)',
  modal: '#0d1b2a',
  iconInactive: '#4a7fa5',
  mode: 'dark'
};

// LIGHT — stub ready but not wired to screens yet
const LIGHT = {
  bg: '#FFFFFF',
  surface: '#F5F5F5',
  input: '#EEEEEE',
  inputField: 'rgba(0,0,0,0.05)',
  header: '#FFFFFF',
  tabBar: '#F5F5F5',
  bottomNav: '#FFFFFF',
  sectionHeader: '#EEEEEE',
  text: '#1A1A1A',
  secondary: '#666666',
  accent: '#008751',
  sentBubble: '#008751',
  receivedBubble: '#F0F0F0',
  receivedBubbleBorder: 'rgba(0,135,81,0.15)',
  receivedBubbleText: '#333333',
  border: 'rgba(0,0,0,0.08)',
  modal: '#FFFFFF',
  iconInactive: '#666666',
  mode: 'light'
};

const ThemeContext = createContext(null);
export function useTheme() { return useContext(ThemeContext); }
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(DARK);
  useEffect(() => {
    AsyncStorage.getItem('appTheme').then(v => {
      if (v === 'light') setTheme(LIGHT);
      else setTheme(DARK);
    });
  }, []);
  function toggleTheme(m) {
    const t = m === 'light' ? LIGHT : DARK;
    setTheme(t);
    AsyncStorage.setItem('appTheme', m);
  }
  return <ThemeContext.Provider value={{theme, toggleTheme}}>{children}</ThemeContext.Provider>;
}
