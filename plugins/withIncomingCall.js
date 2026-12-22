const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

function ensurePermission(manifest, name) {
  const permissions = manifest['uses-permission'] || [];
  if (!permissions.some(item => item?.$?.['android:name'] === name)) {
    permissions.push({ $: { 'android:name': name } });
  }
  manifest['uses-permission'] = permissions;
}

// ── IncomingCallMessagingService.kt ──────────────────────────────────────
function incomingCallServiceSource(packageName) {
  return `package ${packageName}

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telecom.VideoProfile
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class IncomingCallMessagingService : FirebaseMessagingService() {

  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val remoteData = remoteMessage.data
    val type = remoteData["type"]
    if (type != "incoming_call" && type != "group_call") return

    val callId       = remoteData["callId"]       ?: return
    val callerName   = remoteData["callerName"]   ?: "Incoming call"
    val callerId     = remoteData["callerId"]     ?: ""
    val calleeId     = remoteData["calleeId"]     ?: ""
    val callType     = remoteData["callType"]     ?: "voice"
    val groupId      = remoteData["groupId"]      ?: ""
    val participants = remoteData["participants"] ?: ""
    val scheme       = if (type == "group_call") "group-call" else "call"

    val telecomUsed = tryTelecomIncomingCall(
      callId, callerName, callerId, calleeId, callType, groupId, participants, scheme
    )
    if (!telecomUsed) {
      showIncomingCallNotification(
        callId, callerName, callType, type, scheme,
        callerId, calleeId, groupId, participants
      )
    }
  }

  private fun tryTelecomIncomingCall(
    callId: String, callerName: String, callerId: String, calleeId: String,
    callType: String, groupId: String, participants: String, scheme: String
  ): Boolean {
    // Self-managed Telecom calls require API 26+ (Android 8.0)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return try {
      val telecomManager = getSystemService(TELECOM_SERVICE) as TelecomManager
      val handle = PhoneAccountHandle(
        android.content.ComponentName(this, HowFarConnectionService::class.java),
        "HowFarMessenger"
      )
      if (telecomManager.getPhoneAccount(handle) == null) {
        val account = PhoneAccount.builder(handle, "HowFar Messenger")
          .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
          .build()
        telecomManager.registerPhoneAccount(account)
      }
      val extras = Bundle().apply {
        putString("callId",       callId)
        putString("callerName",   callerName)
        putString("callerId",     callerId)
        putString("calleeId",     calleeId)
        putString("callType",     callType)
        putString("groupId",      groupId)
        putString("participants", participants)
        putString("scheme",       scheme)
        putInt(TelecomManager.EXTRA_INCOMING_VIDEO_STATE,
          if (callType == "video") VideoProfile.STATE_BIDIRECTIONAL
          else VideoProfile.STATE_AUDIO_ONLY)
        putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
      }
      telecomManager.addNewIncomingCall(handle, extras)
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun showIncomingCallNotification(
    callId: String, callerName: String, callType: String, type: String,
    scheme: String, callerId: String, calleeId: String,
    groupId: String, participants: String
  ) {
    val uri = Uri.parse(
      "howfar://\$scheme?callId=" + Uri.encode(callId) +
        "&callerName=" + Uri.encode(callerName) +
        "&callerId=" + Uri.encode(callerId) +
        "&calleeId=" + Uri.encode(calleeId) +
        "&callType=" + Uri.encode(callType) +
        "&groupId=" + Uri.encode(groupId) +
        "&participants=" + Uri.encode(participants)
    )
    val launchIntent = Intent(this, ScreenUnlockActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      setData(uri)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val fullScreenIntent = PendingIntent.getActivity(
      this, callId.hashCode(), launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notificationManager = getSystemService(NotificationManager::class.java)
    val channelId = "calls"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        channelId, "Incoming Calls", NotificationManager.IMPORTANCE_HIGH
      ).apply {
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 500, 500, 500)
        // DND bypass requires API 28+; guard to avoid NoSuchMethodError on Android 8.0/8.1
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          setBypassDnd(true)
        }
        setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        // Call-signalling usage on the channel sound (and on the builder's
        // pre-O sound below) as prescribed for call-category notifications.
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING).build()
        )
      }
      notificationManager.createNotificationChannel(channel)
    }
    val label = if (type == "group_call") "Group Call" else "Incoming Call"
    val notification = NotificationCompat.Builder(this, channelId)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(label)
      .setContentText("\$callerName is calling")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(fullScreenIntent)
      .setFullScreenIntent(fullScreenIntent, true)
      .setOngoing(true)
      .setAutoCancel(true)
      // Explicit insistent vibration pattern replaces the single-shot
      // DEFAULT_VIBRATE so the device keeps pulsing until answered.
      .setVibrate(longArrayOf(0, 500, 500, 500))
      // Pre-O sound path: just the URI, no AudioAttributes (Builder.setSound
      // only accepts Uri; AudioAttributes overload is NotificationChannel only).
      .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
      // Hard stop matching the 45s missed-call timer, so an unanswered
      // insistent notification can never ring forever.
      .setTimeoutAfter(45000L)
      .build()
    // FLAG_INSISTENT loops the ringtone/vibration until the notification is
    // cancelled — the notification path keeps ringing like a real call.
    notification.flags = notification.flags or android.app.Notification.FLAG_INSISTENT
    notificationManager.notify(callId.hashCode(), notification)
  }
}
`;
}

// ── ScreenUnlockActivity.kt ───────────────────────────────────────────────
// Transparent activity — turns screen on, dismisses swipe-lock, then
// forwards to MainActivity. Same pattern WhatsApp uses.
function screenUnlockActivitySource(packageName) {
  return `package ${packageName}

import android.app.Activity
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager

class ScreenUnlockActivity : Activity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    }
    // Window flags work on all API levels and are required when the activity
    // has no content view (no layout commit). Add them unconditionally so the
    // screen reliably wakes on every Android version and OEM skin.
    @Suppress("DEPRECATION")
    window.addFlags(
      WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
      WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
      WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
      WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
    )

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val km = getSystemService(KEYGUARD_SERVICE) as KeyguardManager
      km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() { forward() }
        override fun onDismissCancelled()  { forward() }
        override fun onDismissError()      { forward() }
      })
    } else {
      forward()
    }
  }

  private fun forward() {
    val data = intent?.data
    // The app is taking over alerting now (in-app ringtone / call UI), so the
    // ongoing insistent fallback notification must stop looping the device
    // ringtone over live call audio. It was posted with the callId's hashCode
    // as its notification id, so cancel that same id here.
    val callId = data?.getQueryParameter("callId")
    if (callId != null) {
      try {
        val notificationManager = getSystemService(NotificationManager::class.java)
        notificationManager.cancel(callId.hashCode())
      } catch (e: Exception) { /* best effort — timeoutAfter still bounds it */ }
    }
    val mainIntent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      if (data != null) setData(data)
      // REORDER_TO_FRONT brings an already-running MainActivity forward
      // (keeps its navigation state) instead of recreating it.
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    startActivity(mainIntent)
    finish()
  }
}
`;
}

// ── HowFarConnectionService.kt ───────────────────────────────────────────
function connectionServiceSource(packageName) {
  return `package ${packageName}

import android.os.Bundle
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.PhoneAccountHandle

class HowFarConnectionService : ConnectionService() {

  override fun onCreateIncomingConnection(
    connectionManagerPhoneAccount: PhoneAccountHandle?,
    request: ConnectionRequest?
  ): Connection {
    val extras = request?.extras ?: Bundle()
    val conn = HowFarConnection(applicationContext, extras)
    conn.setInitializing()
    conn.setRinging()
    return conn
  }

  override fun onCreateIncomingConnectionFailed(
    connectionManagerPhoneAccount: PhoneAccountHandle?,
    request: ConnectionRequest?
  ) { /* Telecom rejected — FCM service falls back to notification */ }

  override fun onCreateOutgoingConnection(
    connectionManagerPhoneAccount: PhoneAccountHandle?,
    request: ConnectionRequest?
  ): Connection {
    val extras = request?.extras ?: Bundle()
    val conn = HowFarConnection(applicationContext, extras)
    conn.setInitializing()
    conn.setDialing()
    return conn
  }
}
`;
}

// ── HowFarConnection.kt ───────────────────────────────────────────────────
function connectionSource(packageName) {
  return `package ${packageName}

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.telecom.Connection
import android.telecom.DisconnectCause

class HowFarConnection(
  private val context: Context,
  private val extras: Bundle
) : Connection() {

  init {
    connectionProperties = PROPERTY_SELF_MANAGED
    audioModeIsVoip = true
  }

  override fun onAnswer(videoState: Int) { setActive(); navigateToCallScreen() }
  override fun onAnswer()                { setActive(); navigateToCallScreen() }

  override fun onReject() {
    setDisconnected(DisconnectCause(DisconnectCause.REJECTED)); destroy()
  }
  override fun onDisconnect() {
    setDisconnected(DisconnectCause(DisconnectCause.LOCAL)); destroy()
  }
  override fun onAbort() {
    setDisconnected(DisconnectCause(DisconnectCause.UNKNOWN)); destroy()
  }

  private fun navigateToCallScreen() {
    val callId       = extras.getString("callId", "")
    val callerName   = extras.getString("callerName", "Unknown")
    val callerId     = extras.getString("callerId", "")
    val calleeId     = extras.getString("calleeId", "")
    val callType     = extras.getString("callType", "voice")
    val groupId      = extras.getString("groupId", "")
    val participants = extras.getString("participants", "")
    val scheme       = extras.getString("scheme", "call")

    val uri = Uri.parse(
      "howfar://\$scheme?callId=" + Uri.encode(callId) +
        "&callerName=" + Uri.encode(callerName) +
        "&callerId=" + Uri.encode(callerId) +
        "&calleeId=" + Uri.encode(calleeId) +
        "&callType=" + Uri.encode(callType) +
        "&groupId=" + Uri.encode(groupId) +
        "&participants=" + Uri.encode(participants)
    )
    // Route through ScreenUnlockActivity so the screen unlocks first
    val intent = Intent(context, ScreenUnlockActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      setData(uri)
      // REORDER_TO_FRONT mirrors ScreenUnlockActivity.forward(): bring a
      // running MainActivity forward instead of recreating it.
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    context.startActivity(intent)
  }
}
`;
}

// ─────────────────────────────────────────────────────────────────────────
module.exports = function withIncomingCall(config) {

  config = withAndroidManifest(config, modConfig => {
    const manifest = modConfig.modResults.manifest;

    ensurePermission(manifest, 'android.permission.WAKE_LOCK');
    ensurePermission(manifest, 'android.permission.USE_FULL_SCREEN_INTENT');
    ensurePermission(manifest, 'android.permission.MANAGE_OWN_CALLS');
    ensurePermission(manifest, 'android.permission.READ_PHONE_STATE');
    ensurePermission(manifest, 'android.permission.READ_CALL_LOG');

    const application = manifest.application?.[0];

    // MainActivity — wake screen on incoming deep link
    const mainActivity = application?.activity?.find(
      a => a?.$?.['android:name'] === '.MainActivity'
    );
    if (mainActivity) {
      mainActivity.$['android:showWhenLocked'] = 'true';
      mainActivity.$['android:turnScreenOn'] = 'true';

      const intentFilters = mainActivity['intent-filter'] || [];
      const hasHowfarFilter = intentFilters.some(f =>
        f?.data?.some(d => d?.$?.['android:scheme'] === 'howfar')
      );
      if (!hasHowfarFilter) {
        intentFilters.push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [
            { $: { 'android:name': 'android.intent.category.DEFAULT' } },
            { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
          ],
          data: [
            { $: { 'android:scheme': 'howfar', 'android:host': 'call' } },
            { $: { 'android:scheme': 'howfar', 'android:host': 'group-call' } },
          ],
        });
      }
      mainActivity['intent-filter'] = intentFilters;
    }

    // ScreenUnlockActivity — transparent, dismisses lock, forwards to main
    const activities = application?.activity || [];
    if (!activities.some(a => a?.$?.['android:name'] === '.ScreenUnlockActivity')) {
      activities.push({
        $: {
          'android:name': '.ScreenUnlockActivity',
          'android:theme': '@android:style/Theme.Translucent.NoTitleBar',
          'android:showWhenLocked': 'true',
          'android:turnScreenOn': 'true',
          'android:exported': 'false',
        },
      });
    }
    if (application) application.activity = activities;

    const services = application?.service || [];

    // Remove Expo's FCM service — ours handles it
    const expoIdx = services.findIndex(s =>
      s?.$?.['android:name'] ===
      'expo.modules.notifications.service.ExpoFirebaseMessagingService'
    );
    if (expoIdx !== -1) services.splice(expoIdx, 1);

    // Our FCM service
    if (!services.some(s => s?.$?.['android:name'] === '.IncomingCallMessagingService')) {
      services.push({
        $: {
          'android:name': '.IncomingCallMessagingService',
          'android:exported': 'false',
          'android:directBootAware': 'true',
        },
        'intent-filter': [{
          $: { 'android:priority': '1' },
          action: [{ $: { 'android:name': 'com.google.firebase.MESSAGING_EVENT' } }],
        }],
      });
    }

    // Telecom ConnectionService
    if (!services.some(s => s?.$?.['android:name'] === '.HowFarConnectionService')) {
      services.push({
        $: {
          'android:name': '.HowFarConnectionService',
          'android:exported': 'true',
          'android:permission': 'android.permission.BIND_TELECOM_CONNECTION_SERVICE',
        },
        'intent-filter': [{
          action: [{ $: { 'android:name': 'android.telecom.ConnectionService' } }],
        }],
      });
    }

    if (application) application.service = services;
    return modConfig;
  });

  // Write all 4 Kotlin source files
  return withDangerousMod(config, ['android', async modConfig => {
    const packageName = config.android?.package;
    if (!packageName) return modConfig;

    const sourceDir = path.join(
      modConfig.modRequest.platformProjectRoot,
      'app/src/main/java',
      ...packageName.split('.')
    );
    fs.mkdirSync(sourceDir, { recursive: true });

    fs.writeFileSync(
      path.join(sourceDir, 'IncomingCallMessagingService.kt'),
      incomingCallServiceSource(packageName)
    );
    fs.writeFileSync(
      path.join(sourceDir, 'ScreenUnlockActivity.kt'),
      screenUnlockActivitySource(packageName)
    );
    fs.writeFileSync(
      path.join(sourceDir, 'HowFarConnectionService.kt'),
      connectionServiceSource(packageName)
    );
    fs.writeFileSync(
      path.join(sourceDir, 'HowFarConnection.kt'),
      connectionSource(packageName)
    );

    return modConfig;
  }]);
};
