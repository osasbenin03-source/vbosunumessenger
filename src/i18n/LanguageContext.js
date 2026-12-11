import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import translations from './translations';

const STORAGE_KEY = 'app_language';

export const LOCALE_MAP = {
  en: 'en-US', yo: 'yo-NG', ha: 'ha-NG', ig: 'ig-NG', sw: 'sw-KE',
  am: 'am-ET', zu: 'zu-ZA', af: 'af-ZA', so: 'so-SO', ny: 'ny-MW',
  sn: 'sn-ZW', st: 'st-ZA', xh: 'xh-ZA', rw: 'rw-RW', mg: 'mg-MG',
  ti: 'ti-ET', ak: 'ak-GH', bm: 'bm-ML', ee: 'ee-GH', ff: 'ff-SN',
  ln: 'ln-CD', lg: 'lg-UG', nso: 'nso-ZA', ts: 'ts-ZA', tn: 'tn-BW',
  ve: 've-ZA', nr: 'nr-ZA', ss: 'ss-SZ', ber: 'tzm-MA', dyo: 'dyo-SN',
  kr: 'kr-NG', sg: 'sg-CF', hi_af: 'hi-IN', fr: 'fr-FR', ar: 'ar-SA', pt: 'pt-BR',
};

const LanguageContext = createContext({
  selectedLanguage: 'en',
  setLanguage: () => {},
  t: key => key,
  locale: 'en-US',
  isRTL: false,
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

  const locale = LOCALE_MAP[selectedLanguage] || 'en-US';
  const isRTL = selectedLanguage === 'ar';

  return (
    <LanguageContext.Provider value={{ selectedLanguage, setLanguage, t, locale, isRTL }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export default LanguageContext;
