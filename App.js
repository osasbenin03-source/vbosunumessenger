import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StyleSheet } from 'react-native';
import AppNavigator from './src/navigation/AppNavigator';
import { listenForIncomingCalls } from './src/services/callService';
import { getAuth } from 'firebase/auth';

export default function App() {
  useEffect(() => {
    const auth = getAuth();
    const unsub = auth.onAuthStateChanged(user => {
      if (user) {
        // Listen for incoming calls
        const callUnsub = listenForIncomingCalls(user.uid, call => {
          // TODO: show incoming call notification
          console.log('[App] Incoming call:', call.callId);
        });
        return callUnsub;
      }
    });
    return unsub;
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <AppNavigator />
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
