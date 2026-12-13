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

function incomingCallServiceSource(packageName) {
  return `package ${packageName}

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.RemoteMessage
import com.google.firebase.messaging.FirebaseMessagingService

class IncomingCallMessagingService : FirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val remoteData = remoteMessage.data
    val type = remoteData["type"]
    if (type != "incoming_call" && type != "group_call") return

    val callId = remoteData["callId"] ?: return
    val callerName = remoteData["callerName"] ?: "Incoming call"
    val callerId = remoteData["callerId"] ?: ""
    val calleeId = remoteData["calleeId"] ?: ""
    val callType = remoteData["callType"] ?: "voice"
    val scheme = if (type == "group_call") "group-call" else "call"
    val uri = Uri.parse(
      "howfar://$scheme?callId=" + Uri.encode(callId) +
        "&callerName=" + Uri.encode(callerName) +
        "&callerId=" + Uri.encode(callerId) +
        "&calleeId=" + Uri.encode(calleeId) +
        "&callType=" + Uri.encode(callType) +
        "&groupId=" + Uri.encode(remoteData["groupId"] ?: "") +
        "&participants=" + Uri.encode(remoteData["participants"] ?: "")
    )

    val launchIntent = Intent(this, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      data = uri
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val fullScreenIntent = PendingIntent.getActivity(
      this,
      callId.hashCode(),
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val notificationManager = getSystemService(NotificationManager::class.java)
    val channelId = "calls"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        channelId,
        "Incoming Calls",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Incoming call alerts"
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 500, 500, 500)
        setSound(
          RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .build()
        )
      }
      notificationManager.createNotificationChannel(channel)
    }

    val notification = NotificationCompat.Builder(this, channelId)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle("Incoming Call")
      .setContentText("$callerName is calling")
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

module.exports = function withIncomingCall(config) {
  config = withAndroidManifest(config, modConfig => {
    const manifest = modConfig.modResults.manifest;

    ensurePermission(manifest, 'android.permission.WAKE_LOCK');
    ensurePermission(manifest, 'android.permission.USE_FULL_SCREEN_INTENT');

    const application = manifest.application?.[0];
    const mainActivity = application?.activity?.find(
      activity => activity?.$?.['android:name'] === '.MainActivity'
    );

    if (mainActivity) {
      mainActivity.$['android:showWhenLocked'] = 'true';
      mainActivity.$['android:turnScreenOn'] = 'true';

      const intentFilters = mainActivity['intent-filter'] || [];
      if (!intentFilters.some(filter =>
        filter?.data?.some(data =>
          data?.$?.['android:scheme'] === 'howfar'
          && data?.$?.['android:host'] === 'group-call'
        )
      )) {
        intentFilters.push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [
            { $: { 'android:name': 'android.intent.category.DEFAULT' } },
            { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
          ],
          data: [
            {
              $: {
                'android:scheme': 'howfar',
                'android:host': 'call',
              },
            },
            {
              $: {
                'android:scheme': 'howfar',
                'android:host': 'group-call',
              },
            },
          ],
        });
      }
      mainActivity['intent-filter'] = intentFilters;
    }

    const services = application?.service || [];
    if (!services.some(service =>
      service?.$?.['android:name'] === 'expo.modules.notifications.service.ExpoFirebaseMessagingService'
    )) {
      services.push({
        $: {
          'android:name': 'expo.modules.notifications.service.ExpoFirebaseMessagingService',
          'tools:node': 'remove',
        },
      });
    }
    if (!services.some(service => service?.$?.['android:name'] === '.IncomingCallMessagingService')) {
      services.push({
        $: {
          'android:name': '.IncomingCallMessagingService',
          'android:exported': 'false',
          'android:directBootAware': 'true',
        },
        'intent-filter': [{
          $: { 'android:priority': '0' },
          action: [{ $: { 'android:name': 'com.google.firebase.MESSAGING_EVENT' } }],
        }],
      });
    }
    if (application) application.service = services;

    return modConfig;
  });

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
    return modConfig;
  }]);
};
