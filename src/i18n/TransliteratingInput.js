import React from 'react';
import { TextInput, View, Text, StyleSheet } from 'react-native';
import { useTransliterate } from './useTransliterate';
import { useLanguage } from './LanguageContext';
import translations from './translations';

export default function TransliteratingInput(props) {
  const { onChangeText, style, ...rest } = props;
  const { transliterate, hasTransliteration, selectedLanguage } = useTransliterate();
  const langName = translations[selectedLanguage]?.name || selectedLanguage;

  function handleChangeText(raw) {
    if (!onChangeText) return;
    const converted = hasTransliteration ? transliterate(raw) : raw;
    onChangeText(converted);
  }

  return (
    <View style={styles.container}>
      {hasTransliteration && (
        <Text style={styles.pill}>🌐 {langName} input active</Text>
      )}
      <TextInput
        {...rest}
        style={style}
        onChangeText={handleChangeText}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  pill: {
    fontSize: 10,
    color: '#00A86B',
    backgroundColor: 'rgba(0,168,107,0.1)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    alignSelf: 'flex-start',
    marginBottom: 2,
    marginLeft: 2,
  },
});
