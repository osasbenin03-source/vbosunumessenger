import 'react-native-gesture-handler';
import React, { useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StyleSheet } from 'react-native';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import AppNavigator from './src/navigation/AppNavigator';
import { listenForIncomingCalls } from './src/services/callService';
import { registerForPushNotifications, registerNotificationCategories, setReplySender } from './src/services/notificationService';
import { sendMessage } from './src/services/messagingService';
import { checkForUpdate } from './src/services/updateService';
import { getAuth } from 'firebase/auth';
import { LanguageProvider } from './src/i18n/LanguageContext';
import { ThemeProvider } from './src/contexts/ThemeContext';

async function requestAllPermissions() {
  await Audio.requestPermissionsAsync().catch(() => {});
  await ImagePicker.requestCameraPermissionsAsync().catch(() => {});
  await ImagePicker.requestMediaLibraryPermissionsAsync().catch(() => {});
  await Location.requestForegroundPermissionsAsync().catch(() => {});
  await Notifications.requestPermissionsAsync().catch(() => {});
}

export default function App() {
  const navigationRef = useRef(null);

  useEffect(() => {
    // One-time permissions on first launch
    AsyncStorage.getItem('permissionsRequested').then(async val => {
      if (!val) {
        await requestAllPermissions();
        await AsyncStorage.setItem('permissionsRequested', 'true').catch(() => {});
      }
    }).catch(() => {});

    // Check for app updates silently in background
    checkForUpdate().catch(() => {});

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
          // Navigate to CallScreen — it handles the ringtone itself
          // Do NOT play ringtone here (CallScreen plays it, avoid duplicate)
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
    // Note: ringtone is handled by CallScreen — do not play here
    const foregroundListener = Notifications.addNotificationReceivedListener(notification => {
      const data = notification.request.content.data;
      if (data?.type === 'incoming_call' && navigationRef.current) {
        // Navigate to call screen — it plays the ringtone
        navigationRef.current.navigate('Call', {
          callId: data.callId,
          callType: data.callType || 'voice',
          callerId: data.callerId,
          calleeId: data.calleeId,
          callerName: data.callerName || 'Unknown',
          isCallee: true,
        });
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
      <ThemeProvider>
        <GestureHandlerRootView style={styles.root}>
          <AppNavigator navigationRef={navigationRef} />
        </GestureHandlerRootView>
      </ThemeProvider>
    </LanguageProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
