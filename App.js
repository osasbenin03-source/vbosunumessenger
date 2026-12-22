import 'react-native-gesture-handler';
import React, { useCallback, useEffect, useRef } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Alert, Linking, Platform, StyleSheet } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as IntentLauncher from 'expo-intent-launcher';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import AppNavigator from './src/navigation/AppNavigator';
import { listenForIncomingCalls } from './src/services/callService';
import {
  addNotificationReceivedListener,
  registerForPushNotifications,
  registerNotificationCategories,
  setReplySender,
} from './src/services/notificationService';
import { sendMessage } from './src/services/messagingService';
import { checkForUpdate } from './src/services/updateService';
import { getAuth } from 'firebase/auth';
import { LanguageProvider } from './src/i18n/LanguageContext';
import { ThemeProvider } from './src/contexts/ThemeContext';

async function requestAllPermissions() {
  // Request each permission individually with proper error handling.
  // Location is deferred — only request when user actually uses location features.
  // This prevents crashes on Samsung devices where location permission
  // requested during startup before the app UI is visible causes a crash.
  try { await Audio.requestPermissionsAsync(); } catch (_) {}
  try { await ImagePicker.requestCameraPermissionsAsync(); } catch (_) {}
  try { await ImagePicker.requestMediaLibraryPermissionsAsync(); } catch (_) {}
  try { await Notifications.requestPermissionsAsync(); } catch (_) {}
  // Location intentionally excluded from startup — requested on first use
}

async function requestFullScreenIntentPermission() {
  if (Platform.OS !== 'android' || Platform.Version < 34) return;

  const packageName = Constants.expoConfig?.android?.package;
  if (!packageName) return;

  // canUseFullScreenIntentAsync is not available in Expo SDK 50 —
  // fall back to the stored flag approach.
  const requested = await AsyncStorage.getItem('fullScreenIntentRequested').catch(() => null);
  if (requested) return;

  const markRequested = () => {
    AsyncStorage.setItem('fullScreenIntentRequested', 'true').catch(() => {});
  };
  Alert.alert(
    'Allow full-screen call alerts?',
    'Android may require this permission to show incoming calls over the lock screen.',
    [
      { text: 'Not now', style: 'cancel', onPress: markRequested },
      {
        text: 'Open settings',
        onPress: async () => {
          markRequested();
          try {
            await IntentLauncher.startActivityAsync(
              'android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT',
              { data: `package:${packageName}` }
            );
          } catch (err) {
            console.warn('[permissions] full-screen intent settings unavailable:', err?.message);
          }
        },
      },
    ],
    { onDismiss: markRequested }
  );
}

export default function App() {
  const navigationRef = useRef(null);

  const navigateToAppScreen = useCallback((screen, params) => {
    let attempts = 0;
    const tryNavigate = () => {
      const navigation = navigationRef.current;
      const appRouteReady = navigation?.getRootState?.()?.routes?.some(
        route => route.name === 'App'
      );
      if (navigation && appRouteReady) {
        navigation.navigate('App', { screen, params });
      } else if (attempts < 100) {
        attempts += 1;
        setTimeout(tryNavigate, 100);
      }
    };
    tryNavigate();
  }, []);

  const navigateToIncomingCall = useCallback(data => {
    navigateToAppScreen('Call', {
      callId: data.callId,
      callType: data.callType || 'voice',
      callerId: data.callerId,
      calleeId: data.calleeId,
      callerName: data.callerName || 'Unknown',
      isCallee: true,
    });
  }, [navigateToAppScreen]);

  useEffect(() => {
    // Request permissions on first launch OR if not yet granted
    AsyncStorage.getItem('permissionsRequested').then(async val => {
      if (!val) {
        // Small delay to ensure the app UI is visible before showing dialogs
        // — prevents crashes on Samsung devices (Android 11) where permission
        // dialogs shown before the window is attached cause a crash.
        await new Promise(resolve => setTimeout(resolve, 500));
        await requestAllPermissions();
        await AsyncStorage.setItem('permissionsRequested', 'true').catch(() => {});
      }
      await requestFullScreenIntentPermission();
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
          navigateToIncomingCall(call);
        });
      }
    });

    const handleNotificationResponse = response => {
      const data = response.notification.request.content.data;
      if (!data) return;

      if (data.type === 'incoming_call') {
        navigateToIncomingCall(data);
      } else if (data.type === 'message') {
        if (data.chatId) {
          navigateToAppScreen('Chat', {
            chatId: data.chatId,
            chatName: data.chatName || data.senderName || 'Chat',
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
        if (parsed.protocol !== 'howfar:') return;
        if (parsed.hostname === 'call') {
          navigateToIncomingCall({
            callId: parsed.searchParams.get('callId'),
            callType: parsed.searchParams.get('callType'),
            callerId: parsed.searchParams.get('callerId'),
            calleeId: parsed.searchParams.get('calleeId'),
            callerName: parsed.searchParams.get('callerName'),
          });
        } else if (parsed.hostname === 'chat') {
          navigateToAppScreen('Chat', {
            chatId: parsed.searchParams.get('chatId'),
            chatName: parsed.searchParams.get('chatName') || 'Chat',
            contactUid: parsed.searchParams.get('senderId'),
          });
        }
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
      if (data?.type === 'incoming_call') {
        // Navigate to call screen — it plays the ringtone
        navigateToIncomingCall(data);
      }
    });
    const messageToneListener = addNotificationReceivedListener();

    return () => {
      authUnsub();
      if (callUnsub) callUnsub();
      responseListener.remove();
      foregroundListener.remove();
      messageToneListener.remove();
      linkingSubscription.remove();
    };
  }, [navigateToAppScreen, navigateToIncomingCall]);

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
