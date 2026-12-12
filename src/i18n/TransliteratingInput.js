import React from 'react';
import { TextInput } from 'react-native';
import { useTransliterate } from './useTransliterate';

export default function TransliteratingInput(props) {
  const { onChangeText, style, ...rest } = props;
  const { transliterate, hasTransliteration } = useTransliterate();

  function handleChangeText(raw) {
    if (!onChangeText) return;
    onChangeText(hasTransliteration ? transliterate(raw) : raw);
  }

  return <TextInput {...rest} style={style} onChangeText={handleChangeText} />;
}
