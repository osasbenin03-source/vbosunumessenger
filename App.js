import 'react-native-gesture-handler';
import React, { useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StyleSheet, Alert } from 'react-native';
import AppNavigator from './src/navigation/AppNavigator';
import { listenForIncomingCalls, declineCall } from './src/services/callService';
import { getAuth } from 'firebase/auth';
import { LanguageProvider } from './src/i18n/LanguageContext';

export default function App() {
  const navigationRef = useRef(null);

  useEffect(() => {
    const auth = getAuth();
    let callUnsub = null;

    const authUnsub = auth.onAuthStateChanged(user => {
      if (callUnsub) { callUnsub(); callUnsub = null; }
      if (user) {
        callUnsub = listenForIncomingCalls(user.uid, call => {
          console.log('[App] Incoming call:', call.callId);
          Alert.alert(
            'Incoming Call',
            `${call.callerName || 'Someone'} is calling you`,
            [
              {
                text: 'Decline',
                style: 'destructive',
                onPress: () => declineCall(call.callId).catch(() => {}),
              },
              {
                text: 'Accept',
                onPress: () => {
                  if (navigationRef.current) {
                    navigationRef.current.navigate('Call', {
                      callId: call.callId,
                      callType: call.callType || 'voice',
                      callerId: call.callerId,
                      calleeId: call.calleeId,
                      callerName: call.callerName || 'Unknown',
                      isCallee: true,
                    });
                  }
                },
              },
            ],
            { cancelable: false }
          );
        });
      }
    });

    return () => {
      authUnsub();
      if (callUnsub) callUnsub();
    };
  }, []);

  return (
    <LanguageProvider>
      <GestureHandlerRootView style={styles.root}>
        <AppNavigator navigationRef={navigationRef} />
      </GestureHandlerRootView>
    </LanguageProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
