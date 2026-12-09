import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';

export default function SplashScreen() {
  return (
    <View style={styles.container}>
      <Image source={require('../../assets/logo.png')} style={styles.logo} resizeMode="contain" />
      <Text style={styles.name}>HowFar Messenger</Text>
      <Text style={styles.tagline}>by Obosa</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#008751', justifyContent: 'center', alignItems: 'center' },
  logo: { width: 120, height: 120, marginBottom: 24 },
  name: { fontSize: 28, fontWeight: 'bold', color: '#fff', marginBottom: 6 },
  tagline: { fontSize: 14, color: 'rgba(255,255,255,0.8)', fontStyle: 'italic' },
});
