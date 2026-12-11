import 'react-native-gesture-handler';
import React, { useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StyleSheet, Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import AppNavigator from './src/navigation/AppNavigator';
import { listenForIncomingCalls, declineCall } from './src/services/callService';
import { registerForPushNotifications, registerNotificationCategories, setReplySender } from './src/services/notificationService';
import { sendMessage } from './src/services/messagingService';
import { playRingtone, stopRingtone } from './src/services/ringtone';
import { getAuth } from 'firebase/auth';
import { LanguageProvider } from './src/i18n/LanguageContext';

export default function App() {
  const navigationRef = useRef(null);

  useEffect(() => {
    const auth = getAuth();
    let callUnsub = null;

    // Wire up quick-reply handler (avoids circular import in notificationService)
    setReplySender((chatId, senderId, replyText) => {
      const auth = getAuth();
      const currentUser = auth.currentUser;
      if (!currentUser || !chatId || !replyText) return;
      sendMessage(chatId, {
        senderId: currentUser.uid,
        text: replyText,
        type: 'text',
      }).catch(() => {});
    });

    // Register interactive notification categories (reply button, etc.)
    registerNotificationCategories().catch(() => {});

    const authUnsub = auth.onAuthStateChanged(user => {
      if (callUnsub) { callUnsub(); callUnsub = null; }
      if (user) {
        // Register push token and save expoPushToken to Firestore
        registerForPushNotifications(user.uid).catch(() => {});

        callUnsub = listenForIncomingCalls(user.uid, call => {
          console.log('[App] Incoming call:', call.callId);
          // Play ringtone while alert is showing
          playRingtone().catch(() => {});
          Alert.alert(
            'Incoming Call',
            `${call.callerName || 'Someone'} is calling you`,
            [
              {
                text: 'Decline',
                style: 'destructive',
                onPress: () => {
                  stopRingtone().catch(() => {});
                  declineCall(call.callId).catch(() => {});
                },
              },
              {
                text: 'Accept',
                onPress: () => {
                  stopRingtone().catch(() => {});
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

    // Handle notification tap (app opened from notification)
    const responseListener = Notifications.addNotificationResponseReceivedListener(response => {
      const data = response.notification.request.content.data;
      if (!data || !navigationRef.current) return;

      if (data.type === 'incoming_call') {
        navigationRef.current.navigate('Call', {
          callId: data.callId,
          callType: data.callType || 'voice',
          callerId: data.callerId,
          calleeId: data.calleeId,
          callerName: data.callerName || 'Unknown',
          isCallee: true,
        });
      } else if (data.type === 'message') {
        if (data.chatId && data.chatName) {
          navigationRef.current.navigate('Chat', {
            chatId: data.chatId,
            chatName: data.chatName,
            contactUid: data.senderId,
          });
        }
      }
    });

    // Handle incoming call notification while app is foregrounded
    const foregroundListener = Notifications.addNotificationReceivedListener(notification => {
      const data = notification.request.content.data;
      if (data?.type === 'incoming_call') {
        playRingtone().catch(() => {});
      }
    });

    return () => {
      authUnsub();
      if (callUnsub) callUnsub();
      responseListener.remove();
      foregroundListener.remove();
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
