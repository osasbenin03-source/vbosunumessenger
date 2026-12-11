import { useCallback } from 'react';
import { useLanguage } from './LanguageContext';

const MAPS = {
  yo: {
    'sh': 'ṣ', 'gb': 'gb', 'kp': 'kp', 'o_': 'ọ', 'e_': 'ẹ', 's_': 'ṣ', 'n_': 'ṅ',
    'ọ': 'ọ', 'ẹ': 'ẹ', 'ṣ': 'ṣ',
  },
  ha: {
    'b_': 'ɓ', 'd_': 'ɗ', 'k_': 'ƙ', 'y_': 'ƴ',
    'ɓ': 'ɓ', 'ɗ': 'ɗ', 'ƙ': 'ƙ', 'ƴ': 'ƴ', 'ts': 'ts',
  },
  ig: {
    'ch': 'ch', 'gh': 'gh', 'kw': 'kw', 'nw': 'nw', 'ny': 'ny',
    'o_': 'ọ', 'u_': 'ụ', 'i_': 'ị',
    'ọ': 'ọ', 'ụ': 'ụ', 'ị': 'ị',
  },
  am: {
    'che': 'ቸ', 'chu': 'ቹ', 'chi': 'ቺ', 'cha': 'ቻ', 'chh': 'ቼ', 'ch': 'ች',
    'se': 'ሰ', 'su': 'ሱ', 'si': 'ሲ', 'sa': 'ሳ', 'ss': 'ሴ', 's': 'ስ',
    'me': 'መ', 'mu': 'ሙ', 'mi': 'ሚ', 'ma': 'ማ', 'mm': 'ሜ', 'm': 'ም',
    'le': 'ለ', 'lu': 'ሉ', 'li': 'ሊ', 'la': 'ላ', 'll': 'ሌ', 'l': 'ል',
    'ne': 'ነ', 'nu': 'ኑ', 'ni': 'ኒ', 'na': 'ና', 'nn': 'ኔ', 'n': 'ን',
    'he': 'ሀ', 'hu': 'ሁ', 'hi': 'ሂ', 'ha': 'ሃ', 'hh': 'ሄ', 'h': 'ህ',
    'we': 'ወ', 'wu': 'ዉ', 'wi': 'ዊ', 'wa': 'ዋ', 'ww': 'ዌ', 'w': 'ው',
    'ye': 'የ', 'yu': 'ዩ', 'yi': 'ዪ', 'ya': 'ያ', 'yy': 'ዬ', 'y': 'ይ',
    'de': 'ደ', 'du': 'ዱ', 'di': 'ዲ', 'da': 'ዳ', 'dd': 'ዴ', 'd': 'ድ',
    'je': 'ጀ', 'ju': 'ጁ', 'ji': 'ጂ', 'ja': 'ጃ', 'jj': 'ጄ', 'j': 'ጅ',
    'ge': 'ገ', 'gu': 'ጉ', 'gi': 'ጊ', 'ga': 'ጋ', 'gg': 'ጌ', 'g': 'ግ',
    'te': 'ተ', 'tu': 'ቱ', 'ti': 'ቲ', 'ta': 'ታ', 'tt': 'ቴ', 't': 'ት',
    'fe': 'ፈ', 'fu': 'ፉ', 'fi': 'ፊ', 'fa': 'ፋ', 'ff': 'ፌ', 'f': 'ፍ',
    'pe': 'ፐ', 'pu': 'ፑ', 'pi': 'ፒ', 'pa': 'ፓ', 'pp': 'ፔ', 'p': 'ፕ',
    'be': 'በ', 'bu': 'ቡ', 'bi': 'ቢ', 'ba': 'ባ', 'bb': 'ቤ', 'b': 'ብ',
    'ke': 'ከ', 'ku': 'ኩ', 'ki': 'ኪ', 'ka': 'ካ', 'kk': 'ኬ', 'k': 'ክ',
    're': 'ረ', 'ru': 'ሩ', 'ri': 'ሪ', 'ra': 'ራ', 'rr': 'ሬ', 'r': 'ር',
    'ze': 'ዘ', 'zu': 'ዙ', 'zi': 'ዚ', 'za': 'ዛ', 'zz': 'ዜ', 'z': 'ዝ',
    'ae': 'አ', 'ai': 'ኢ', 'aa': 'ኣ', 'ao': 'ኦ', 'au': 'ኡ',
    'ie': 'እ', 'ii': 'ኢ',
    'oe': 'ኦ', 'o': 'ኦ', 'u': 'ኡ', 'e': 'እ', 'a': 'ኤ', 'i': 'ኢ',
  },
  hi_af: {
    'kh': 'ख', 'gh': 'घ', 'chh': 'छ', 'ch': 'च', 'jh': 'झ', 'th': 'थ',
    'dh': 'ध', 'ph': 'फ', 'bh': 'भ', 'sh': 'श',
    'aa': 'आ', 'ii': 'ई', 'uu': 'ऊ', 'ai': 'ऐ', 'au': 'औ',
    'ka': 'का', 'ki': 'कि', 'ku': 'कु', 'ke': 'के', 'ko': 'को',
    'ga': 'गा', 'gi': 'गि', 'gu': 'गु', 'ge': 'गे', 'go': 'गो',
    'ja': 'जा', 'ji': 'जि', 'ju': 'जु', 'je': 'जे', 'jo': 'जो',
    'ta': 'ता', 'ti': 'ति', 'tu': 'तु', 'te': 'ते', 'to': 'तो',
    'da': 'दा', 'di': 'दि', 'du': 'दु', 'de': 'दे', 'do': 'दो',
    'na': 'ना', 'ni': 'नि', 'nu': 'नु', 'ne': 'ने', 'no': 'नो',
    'pa': 'पा', 'pi': 'पि', 'pu': 'पु', 'pe': 'पे', 'po': 'पो',
    'ba': 'बा', 'bi': 'बि', 'bu': 'बु', 'be': 'बे', 'bo': 'बो',
    'ma': 'मा', 'mi': 'मि', 'mu': 'मु', 'me': 'मे', 'mo': 'मो',
    'ya': 'या', 'yi': 'यि', 'yu': 'यु', 'ye': 'ये', 'yo': 'यो',
    'ra': 'रा', 'ri': 'रि', 'ru': 'रु', 're': 'रे', 'ro': 'रो',
    'la': 'ला', 'li': 'लि', 'lu': 'लु', 'le': 'ले', 'lo': 'लो',
    'va': 'वा', 'vi': 'वि', 'vu': 'वु', 've': 'वे', 'vo': 'वो',
    'sa': 'सा', 'si': 'सि', 'su': 'सु', 'se': 'से', 'so': 'सो',
    'ha': 'हा', 'hi': 'हि', 'hu': 'हु', 'he': 'हे', 'ho': 'हो',
    'k': 'क', 'g': 'ग', 'c': 'च', 'j': 'ज', 't': 'त', 'd': 'द',
    'n': 'न', 'p': 'प', 'b': 'ब', 'm': 'म', 'y': 'य', 'r': 'र',
    'l': 'ल', 'v': 'व', 's': 'स', 'h': 'ह',
    'a': 'अ', 'i': 'इ', 'u': 'उ', 'e': 'ए', 'o': 'ओ',
  },
  ar: {
    'th': 'ث', 'kh': 'خ', 'dh': 'ذ', 'sh': 'ش', 'gh': 'غ',
    'aa': 'آ', 'ii': 'ي', 'uu': 'و',
    'a': 'ا', 'b': 'ب', 't': 'ت', 'j': 'ج', 'h': 'ح', 'd': 'د',
    'r': 'ر', 'z': 'ز', 's': 'س', 'f': 'ف', 'q': 'ق', 'k': 'ك',
    'l': 'ل', 'm': 'م', 'n': 'ن', 'w': 'و', 'y': 'ي', 'e': 'ع',
  },
};

export function useTransliterate() {
  const { selectedLanguage } = useLanguage();
  const map = MAPS[selectedLanguage];

  const transliterate = useCallback((text) => {
    if (!map) return text;
    let result = '';
    let i = 0;
    while (i < text.length) {
      let matched = false;
      for (let len = 3; len >= 1; len--) {
        const chunk = text.slice(i, i + len).toLowerCase();
        if (map[chunk]) {
          result += map[chunk];
          i += len;
          matched = true;
          break;
        }
      }
      if (!matched) {
        result += text[i];
        i++;
      }
    }
    return result;
  }, [selectedLanguage, map]);

  const hasTransliteration = !!map;
  return { transliterate, hasTransliteration, selectedLanguage };
}
