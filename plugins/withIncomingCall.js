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
    if (type == "message") {
      showMessageNotification(remoteData)
      return
    }
    if (type != "incoming_call" && type != "group_call") return

    val callId       = remoteData["callId"]       ?: return
    val callerName   = remoteData["callerName"]   ?: "Incoming call"
    val callerId     = remoteData["callerId"]     ?: ""
    val calleeId     = remoteData["calleeId"]     ?: ""
    val callType     = remoteData["callType"]     ?: "voice"
    val groupId      = remoteData["groupId"]      ?: ""
    val participants = remoteData["participants"] ?: ""
    val scheme       = if (type == "group_call") "group-call" else "call"

    showIncomingCallNotification(
      callId, callerName, callType, type, scheme,
      callerId, calleeId, groupId, participants
    )
  }

  private fun showMessageNotification(data: Map<String, String>) {
    val chatId = data["chatId"] ?: return
    val title = data["title"] ?: data["senderName"] ?: "New message"
    val body = data["body"] ?: data["message"] ?: "New message"
    val chatName = data["chatName"] ?: "Chat"
    val senderId = data["senderId"] ?: ""
    val uri = Uri.parse(
      "howfar://chat?chatId=" + Uri.encode(chatId) +
        "&chatName=" + Uri.encode(chatName) +
        "&senderId=" + Uri.encode(senderId)
    )
    val launchIntent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      setData(uri)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pendingIntent = PendingIntent.getActivity(
      this, chatId.hashCode(), launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notificationManager = getSystemService(NotificationManager::class.java)
    val channelId = "default"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        channelId, "Messages", NotificationManager.IMPORTANCE_HIGH
      ).apply {
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 100, 100, 100)
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .build()
        )
      }
      notificationManager.createNotificationChannel(channel)
    }
    val notification = NotificationCompat.Builder(this, channelId)
      .setSmallIcon(android.R.drawable.stat_notify_chat)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setContentIntent(pendingIntent)
      .setAutoCancel(true)
      .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_VIBRATE)
      .build()
    notificationManager.notify(chatId.hashCode(), notification)
  }

  private fun tryTelecomIncomingCall(
    callId: String, callerName: String, callerId: String, calleeId: String,
    callType: String, groupId: String, participants: String, scheme: String
  ): Boolean {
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
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build()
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
      .setAutoCancel(true)
      .setDefaults(NotificationCompat.DEFAULT_VIBRATE)
      .build()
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
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
        WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
        WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
      )
    }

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
    val mainIntent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      if (data != null) setData(data)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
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
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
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
    ensurePermission(manifest, 'android.permission.POST_NOTIFICATIONS');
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
      const howfarFilter = intentFilters.find(f =>
        f?.data?.some(d => d?.$?.['android:scheme'] === 'howfar')
      );
      if (!howfarFilter) {
        intentFilters.push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [
            { $: { 'android:name': 'android.intent.category.DEFAULT' } },
            { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
          ],
          data: [
            { $: { 'android:scheme': 'howfar', 'android:host': 'call' } },
            { $: { 'android:scheme': 'howfar', 'android:host': 'group-call' } },
            { $: { 'android:scheme': 'howfar', 'android:host': 'chat' } },
          ],
        });
      } else {
        const data = howfarFilter.data || [];
        for (const host of ['call', 'group-call', 'chat']) {
          if (!data.some(d => d?.$?.['android:host'] === host)) {
            data.push({ $: { 'android:scheme': 'howfar', 'android:host': host } });
          }
        }
        howfarFilter.data = data;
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
