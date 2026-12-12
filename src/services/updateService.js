/**
 * In-app update checker for HowFar Messenger.
 *
 * How it works:
 * 1. On app launch, reads the current version from app.json (1.0.0)
 * 2. Fetches the latest version from Firestore doc: appConfig/version
 * 3. If Firestore version > local version, shows an Alert to update
 * 4. User taps Update → downloads new APK from GitHub and opens it via Linking
 *
 * To push an update:
 * - Build new APK and upload to GitHub releases
 * - In Firebase Firestore, update appConfig/version:
 *     { version: "1.0.1", apkUrl: "https://github.com/.../releases/download/v1.0.1/app-release.apk" }
 */

import { Alert, Linking } from 'react-native';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

// Current app version — bump this in app.json AND here when releasing
const CURRENT_VERSION = '1.0.0';

function parseVersion(v) {
  return (v || '0.0.0').split('.').map(Number);
}

function isNewer(remote, local) {
  const r = parseVersion(remote);
  const l = parseVersion(local);
  for (let i = 0; i < 3; i++) {
    if ((r[i] || 0) > (l[i] || 0)) return true;
    if ((r[i] || 0) < (l[i] || 0)) return false;
  }
  return false;
}

export async function checkForUpdate() {
  try {
    const snap = await getDoc(doc(db, 'appConfig', 'version'));
    if (!snap.exists()) return;

    const data = snap.data();
    const remoteVersion = data?.version;
    const apkUrl = data?.apkUrl;

    if (!remoteVersion || !apkUrl) return;
    if (!isNewer(remoteVersion, CURRENT_VERSION)) return;

    // New version available — prompt user
    Alert.alert(
      'Update Available',
      `HowFar Messenger v${remoteVersion} is ready.\n\nWhat's new:\n${data?.changelog || 'Bug fixes and improvements'}`,
      [
        { text: 'Later', style: 'cancel' },
        {
          text: 'Update Now',
          onPress: () => {
            Linking.openURL(apkUrl).catch(() => {
              Alert.alert('Error', 'Could not open download link. Please visit the app store.');
            });
          },
        },
      ]
    );
  } catch (_) {
    // Silently ignore — update check is non-critical
  }
}
