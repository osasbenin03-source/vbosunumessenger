/**
 * UnicodeText — renders text in the correct Unicode script for the selected language.
 *
 * Android supports all Unicode scripts natively (Devanagari, Ethiopic, Arabic,
 * Latin extended, etc.) without installing anything. This component simply applies
 * the correct font family and text direction so the system renders the script properly.
 *
 * Usage:
 *   <UnicodeText style={styles.msg}>{message.text}</UnicodeText>
 *
 * When no special rendering is needed (e.g. English), it falls back to a plain <Text>.
 */

import React from 'react';
import { Text, StyleSheet, I18nManager } from 'react-native';
import { useLanguage } from './LanguageContext';

// Script families — maps language code to rendering hints
const SCRIPT_INFO = {
  // Latin extended (tonal marks, hooked letters) — system font handles these fine
  yo: { rtl: false, fontFamily: null },   // Yoruba: ọ ẹ ṣ — system renders fine
  ha: { rtl: false, fontFamily: null },   // Hausa: ɓ ɗ ƙ — system renders fine
  ig: { rtl: false, fontFamily: null },   // Igbo: ọ ụ ị — system renders fine
  af: { rtl: false, fontFamily: null },   // Afrikaans
  sw: { rtl: false, fontFamily: null },   // Swahili
  zu: { rtl: false, fontFamily: null },   // Zulu
  xh: { rtl: false, fontFamily: null },   // Xhosa
  sn: { rtl: false, fontFamily: null },   // Shona
  st: { rtl: false, fontFamily: null },   // Sesotho
  ny: { rtl: false, fontFamily: null },   // Chichewa
  rw: { rtl: false, fontFamily: null },   // Kinyarwanda
  mg: { rtl: false, fontFamily: null },   // Malagasy
  ak: { rtl: false, fontFamily: null },   // Akan
  ee: { rtl: false, fontFamily: null },   // Ewe
  ff: { rtl: false, fontFamily: null },   // Fulah
  ln: { rtl: false, fontFamily: null },   // Lingala
  lg: { rtl: false, fontFamily: null },   // Luganda
  nso: { rtl: false, fontFamily: null },  // Northern Sotho
  ts: { rtl: false, fontFamily: null },   // Tsonga
  tn: { rtl: false, fontFamily: null },   // Tswana
  ve: { rtl: false, fontFamily: null },   // Venda
  nr: { rtl: false, fontFamily: null },   // Ndebele
  ss: { rtl: false, fontFamily: null },   // Swati
  dyo: { rtl: false, fontFamily: null },  // Jola
  sg: { rtl: false, fontFamily: null },   // Sango
  so: { rtl: false, fontFamily: null },   // Somali

  // Ethiopic (Geez) script — Android renders natively
  am: { rtl: false, fontFamily: null },   // Amharic: ሰ ሱ ሲ — system Noto Ethiopic
  ti: { rtl: false, fontFamily: null },   // Tigrinya

  // Arabic script — RTL
  ar: { rtl: true, fontFamily: null },    // Arabic — system Noto Arabic
  // Hausa in Arabic script (Ajami) — if user selects Arabic Hausa
  // For standard Hausa (ha) Latin above is used

  // Devanagari — Hindi
  hi_af: { rtl: false, fontFamily: null }, // Hindi: क ख ग — system Noto Devanagari

  // Other
  bm: { rtl: false, fontFamily: null },   // Bambara
  ti_af: { rtl: false, fontFamily: null }, // Tigrinya
  ber: { rtl: false, fontFamily: null },  // Tamazight
  kr: { rtl: false, fontFamily: null },   // Kanuri

  en: { rtl: false, fontFamily: null },
  fr: { rtl: false, fontFamily: null },
  pt: { rtl: false, fontFamily: null },
};

export default function UnicodeText({ children, style, numberOfLines, ...props }) {
  const { selectedLanguage } = useLanguage();
  const info = SCRIPT_INFO[selectedLanguage] || { rtl: false, fontFamily: null };

  const textStyle = [
    info.fontFamily ? { fontFamily: info.fontFamily } : null,
    info.rtl ? styles.rtl : null,
    style,
  ].filter(Boolean);

  return (
    <Text
      style={textStyle}
      numberOfLines={numberOfLines}
      {...props}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  rtl: {
    textAlign: 'right',
    writingDirection: 'rtl',
  },
});
