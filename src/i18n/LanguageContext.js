import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import translations from './translations';

const STORAGE_KEY = 'app_language';

const LanguageContext = createContext({
  selectedLanguage: 'en',
  setLanguage: () => {},
  t: key => key,
});

export function LanguageProvider({ children }) {
  const [selectedLanguage, setSelectedLanguage] = useState('en');

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then(lang => {
      if (lang && translations[lang]) setSelectedLanguage(lang);
    }).catch(() => {});
  }, []);

  const setLanguage = useCallback(async (lang) => {
    setSelectedLanguage(lang);
    try { await AsyncStorage.setItem(STORAGE_KEY, lang); } catch (_) {}
  }, []);

  const t = useCallback((key) => {
    const lang = translations[selectedLanguage];
    if (lang?.strings?.[key]) return lang.strings[key];
    // Fall back to English
    return translations.en?.strings?.[key] || key;
  }, [selectedLanguage]);

  return (
    <LanguageContext.Provider value={{ selectedLanguage, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export default LanguageContext;
