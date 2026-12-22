import 'react-native-gesture-handler';
import React, { useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Linking, Platform, StyleSheet } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as IntentLauncher from 'expo-intent-launcher';
import Constants from 'expo-constants';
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

async function requestFullScreenIntentPermission() {
  if (Platform.OS !== 'android' || Platform.Version < 34) return;

  const packageName = Constants.expoConfig?.android?.package;
  if (!packageName) return;

  // On Android 14+ check if permission is actually granted before skipping.
  // The old 'requested' flag only tracks whether we opened the settings page,
  // not whether the user granted it — re-open every launch until it is granted.
  try {
    const { Linking } = require('react-native');
    // expo-notifications exposes canUseFullScreenIntent in SDK 50+
    const Notifications = require('expo-notifications');
    if (Notifications.canUseFullScreenIntentAsync) {
      const canUse = await Notifications.canUseFullScreenIntentAsync();
      if (canUse) return; // already granted, nothing to do
    } else {
      // Fallback: check the stored flag
      const requested = await AsyncStorage.getItem('fullScreenIntentRequested');
      if (requested) return;
    }
  } catch (_) {
    const requested = await AsyncStorage.getItem('fullScreenIntentRequested');
    if (requested) return;
  }

  await IntentLauncher.startActivityAsync(
    'android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT',
    { data: `package:${packageName}` }
  );
  await AsyncStorage.setItem('fullScreenIntentRequested', 'true');
}

export default function App() {
  const navigationRef = useRef(null);

  function navigateToIncomingCall(data) {
    let attempts = 0;
    const tryNavigate = () => {
      if (navigationRef.current) {
        navigationRef.current.navigate('Call', {
          callId: data.callId,
          callType: data.callType || 'voice',
          callerId: data.callerId,
          calleeId: data.calleeId,
          callerName: data.callerName || 'Unknown',
          isCallee: true,
        });
      } else if (attempts < 20) {
        attempts += 1;
        setTimeout(tryNavigate, 100);
      }
    };
    tryNavigate();
  }

  useEffect(() => {
    // One-time permissions on first launch
    AsyncStorage.getItem('permissionsRequested').then(async val => {
      if (!val) {
        await requestAllPermissions();
        await AsyncStorage.setItem('permissionsRequested', 'true').catch(() => {});
      }
    }).catch(() => {});

    requestFullScreenIntentPermission().catch(() => {});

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

    const handleNotificationResponse = response => {
      const data = response.notification.request.content.data;
      if (!data) return;

      if (data.type === 'incoming_call') {
        navigateToIncomingCall(data);
      } else if (data.type === 'message') {
        if (data.chatId && data.chatName && navigationRef.current) {
          navigationRef.current.navigate('Chat', {
            chatId: data.chatId,
            chatName: data.chatName,
            contactUid: data.senderId,
          });
        }
      }
    };

    // Handle notification tap (app opened from notification)
    const responseListener = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);

    // A killed app does not emit the response listener; process the launch response explicitly.
    Notifications.getLastNotificationResponseAsync()
      .then(response => {
        if (response) handleNotificationResponse(response);
      })
      .catch(() => {});

    const handleIncomingCallUrl = url => {
      if (!url) return;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'howfar:' || parsed.hostname !== 'call') return;
        navigateToIncomingCall({
          callId: parsed.searchParams.get('callId'),
          callType: parsed.searchParams.get('callType'),
          callerId: parsed.searchParams.get('callerId'),
          calleeId: parsed.searchParams.get('calleeId'),
          callerName: parsed.searchParams.get('callerName'),
        });
      } catch (_) {}
    };

    const linkingSubscription = Linking.addEventListener('url', event => {
      handleIncomingCallUrl(event.url);
    });
    Linking.getInitialURL()
      .then(handleIncomingCallUrl)
      .catch(() => {});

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
      linkingSubscription.remove();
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
