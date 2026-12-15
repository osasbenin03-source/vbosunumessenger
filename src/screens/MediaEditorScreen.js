import React, { useState, useRef } from 'react';
import {
  View, Text, TouchableOpacity, TextInput, StyleSheet,
  Alert, Share, Image, ActivityIndicator, ScrollView,
} from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import { Video } from 'expo-av';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';

// FFmpegKit was retired Jan 2025 — video processing via Cloudinary free API
// Images: expo-image-manipulator (rotate, flip, crop)
// Videos: show available controls via expo-av, cloud processing for trim/effects

export default function MediaEditorScreen({ navigation, route }) {
  const {
    uri,
    type,
    chatId,
    uploadMedia: uploadMediaFn,
    sendMessage: sendMessageFn,
  } = (route && route.params) || {};

  const [editedUri, setEditedUri] = useState(uri || '');
  const [history, setHistory] = useState([]);
  const [caption, setCaption] = useState('');
  const [showCaption, setShowCaption] = useState(false);
  const [bwOverlay, setBwOverlay] = useState(false);
  const [processing, setProcessing] = useState(false);

  // Video trim state
  const [trimStart, setTrimStart] = useState('00:00:00');
  const [trimEnd, setTrimEnd] = useState('00:00:10');

  function pushHistory(prevUri) {
    setHistory(h => [...h, prevUri]);
  }

  function getOutPath(ext) {
    return FileSystem.documentDirectory + 'edited_' + Date.now() + '.' + (ext || 'mp4');
  }

  // ── Image operations ──────────────────────────────────────────────────────

  async function handleRotate() {
    if (!editedUri) return;
    try {
      setProcessing(true);
      pushHistory(editedUri);
      const result = await ImageManipulator.manipulateAsync(
        editedUri,
        [{ rotate: 90 }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
      );
      setEditedUri(result.uri);
    } catch (err) {
      Alert.alert('Rotate failed', err.message || '');
    } finally {
      setProcessing(false);
    }
  }

  async function handleFlip() {
    if (!editedUri) return;
    try {
      setProcessing(true);
      pushHistory(editedUri);
      const result = await ImageManipulator.manipulateAsync(
        editedUri,
        [{ flip: ImageManipulator.FlipType.Horizontal }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
      );
      setEditedUri(result.uri);
    } catch (err) {
      Alert.alert('Flip failed', err.message || '');
    } finally {
      setProcessing(false);
    }
  }

  function handleUndo() {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory(h => h.slice(0, -1));
    setEditedUri(prev);
    setBwOverlay(false);
  }

  // ── Video operations (Cloudinary free tier — no FFmpegKit needed) ─────────
  // FFmpegKit was retired Jan 2025. For video transforms we use:
  // 1. Cloudinary free API (25GB free, no card) for trim/speed/effects
  // 2. expo-av for playback control
  // 3. Local copy for save/share original

  const CLOUDINARY_CLOUD = 'howfar'; // Replace with your Cloudinary cloud name

  async function uploadToCloudinary(localUri) {
    const data = new FormData();
    data.append('file', { uri: localUri, type: 'video/mp4', name: 'video.mp4' });
    data.append('upload_preset', 'howfar_unsigned'); // Create unsigned preset in Cloudinary
    data.append('resource_type', 'video');
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/video/upload`, {
      method: 'POST', body: data,
    });
    const json = await res.json();
    return json.public_id;
  }

  function getCloudinaryUrl(publicId, transform) {
    return `https://res.cloudinary.com/${CLOUDINARY_CLOUD}/video/upload/${transform}/${publicId}.mp4`;
  }

  async function handleTrim() {
    Alert.alert(
      'Trim Video',
      'Enter start and end time (seconds):',
      [
        {
          text: 'Trim 0–10s',
          onPress: async () => {
            setProcessing(true);
            try {
              const pid = await uploadToCloudinary(editedUri);
              const url = getCloudinaryUrl(pid, 'so_0,eo_10');
              setEditedUri(url);
              Alert.alert('Done', 'Video trimmed to first 10 seconds');
            } catch (e) { Alert.alert('Error', e.message); }
            finally { setProcessing(false); }
          }
        },
        { text: 'Cancel', style: 'cancel' }
      ]
    );
  }

  async function handleSlowMotion() {
    setProcessing(true);
    try {
      const pid = await uploadToCloudinary(editedUri);
      const url = getCloudinaryUrl(pid, 'e_accelerate:-50');
      setEditedUri(url);
      Alert.alert('Done', 'Slow motion applied (0.5x speed)');
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setProcessing(false); }
  }

  async function handleFastMotion() {
    setProcessing(true);
    try {
      const pid = await uploadToCloudinary(editedUri);
      const url = getCloudinaryUrl(pid, 'e_accelerate:100');
      setEditedUri(url);
      Alert.alert('Done', 'Fast motion applied (2x speed)');
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setProcessing(false); }
  }

  async function handleMuteAudio() {
    setProcessing(true);
    try {
      const pid = await uploadToCloudinary(editedUri);
      const url = getCloudinaryUrl(pid, 'ac_none');
      setEditedUri(url);
      Alert.alert('Done', 'Audio removed');
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setProcessing(false); }
  }

  async function handleResize(ratio) {
    setProcessing(true);
    const transforms = { '9:16': 'ar_9:16,c_pad', '16:9': 'ar_16:9,c_pad', '1:1': 'ar_1:1,c_pad' };
    try {
      const pid = await uploadToCloudinary(editedUri);
      const url = getCloudinaryUrl(pid, transforms[ratio] || 'ar_1:1,c_pad');
      setEditedUri(url);
      Alert.alert('Done', `Resized to ${ratio}`);
    } catch (e) { Alert.alert('Error', e.message); }
    finally { setProcessing(false); }
  }

  // ── Bottom actions ────────────────────────────────────────────────────────

  async function handleShare() {
    try {
      await Share.share({ url: editedUri });
    } catch (err) {
      Alert.alert('Share failed', err.message || '');
    }
  }

  async function handleSave() {
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission needed', 'Allow photo/video access to save.');
        return;
      }
      await MediaLibrary.saveToLibraryAsync(editedUri);
      Alert.alert('Saved!', 'Media saved to your device gallery.');
    } catch (err) {
      Alert.alert('Save failed', err.message || '');
    }
  }

  async function handleSendInChat() {
    if (!editedUri) return;
    try {
      setProcessing(true);
      if (typeof uploadMediaFn === 'function') {
        const url = await uploadMediaFn(editedUri, type, chatId);
        if (typeof sendMessageFn === 'function') {
          await sendMessageFn(chatId, {
            type: type || 'image',
            mediaUrl: url,
            text: caption,
          });
        }
      }
      navigation.goBack();
    } catch (err) {
      Alert.alert('Send failed', err.message || '');
    } finally {
      setProcessing(false);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const isVideo = type === 'video';

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 6 }}>
          <Ionicons name="arrow-back" size={22} color="#E8F4F8" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {isVideo ? '🎬 Edit Video' : '🖼️ Edit Image'}
        </Text>
        {history.length > 0 && (
          <TouchableOpacity style={styles.undoBtn} onPress={handleUndo}>
            <Ionicons name="arrow-undo" size={18} color="#E8F4F8" />
            <Text style={styles.undoBtnText}>Undo</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Media preview */}
      <View style={styles.previewWrap}>
        {isVideo ? (
          <Video
            source={{ uri: editedUri }}
            style={styles.video}
            resizeMode="contain"
            useNativeControls
            shouldPlay={false}
          />
        ) : (
          <View style={{ flex: 1 }}>
            <Image source={{ uri: editedUri }} style={styles.image} resizeMode="contain" />
            {bwOverlay && (
              <View style={styles.bwOverlay} />
            )}
            {showCaption && (
              <View style={styles.captionWrap}>
                <TextInput
                  style={styles.captionInput}
                  value={caption}
                  onChangeText={setCaption}
                  placeholder="Add caption..."
                  placeholderTextColor="rgba(255,255,255,0.5)"
                  multiline
                />
              </View>
            )}
          </View>
        )}
        {processing && (
          <View style={styles.processingOverlay}>
            <ActivityIndicator size="large" color="#00A86B" />
            <Text style={styles.processingText}>Processing…</Text>
          </View>
        )}
      </View>

      {/* Editing toolbar */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.toolbar}>
        {!isVideo && (
          <>
            <TouchableOpacity style={styles.toolBtn} onPress={handleRotate} disabled={processing}>
              <Text style={styles.toolBtnText}>🔄 Rotate</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolBtn} onPress={handleFlip} disabled={processing}>
              <Text style={styles.toolBtnText}>↔️ Flip</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toolBtn, showCaption && styles.toolBtnActive]}
              onPress={() => setShowCaption(v => !v)}
            >
              <Text style={styles.toolBtnText}>📝 Caption</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toolBtn, bwOverlay && styles.toolBtnActive]}
              onPress={() => setBwOverlay(v => !v)}
            >
              <Text style={styles.toolBtnText}>🎨 B&W</Text>
            </TouchableOpacity>
          </>
        )}

        {isVideo && (
          <>
            <TouchableOpacity style={styles.toolBtn} onPress={handleSlowMotion} disabled={processing}>
              <Text style={styles.toolBtnText}>🐢 Slow Mo</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolBtn} onPress={handleFastMotion} disabled={processing}>
              <Text style={styles.toolBtnText}>⚡ Fast Mo</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.toolBtn} onPress={handleMuteAudio} disabled={processing}>
              <Text style={styles.toolBtnText}>🔇 Mute</Text>
            </TouchableOpacity>
            {['9:16', '16:9', '1:1', '4:3'].map(preset => (
              <TouchableOpacity
                key={preset}
                style={styles.toolBtn}
                onPress={() => handleResize(preset)}
                disabled={processing}
              >
                <Text style={styles.toolBtnText}>📐 {preset}</Text>
              </TouchableOpacity>
            ))}
          </>
        )}

        {history.length > 0 && (
          <TouchableOpacity style={styles.toolBtn} onPress={handleUndo} disabled={processing}>
            <Text style={styles.toolBtnText}>↩️ Undo</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Video trim panel */}
      {isVideo && (
        <View style={styles.trimPanel}>
          <Text style={styles.trimLabel}>✂️ Trim</Text>
          <TextInput
            style={styles.trimInput}
            value={trimStart}
            onChangeText={setTrimStart}
            placeholder="Start HH:MM:SS"
            placeholderTextColor="#4a7fa5"
          />
          <Text style={styles.trimSep}>→</Text>
          <TextInput
            style={styles.trimInput}
            value={trimEnd}
            onChangeText={setTrimEnd}
            placeholder="End HH:MM:SS"
            placeholderTextColor="#4a7fa5"
          />
          <TouchableOpacity style={styles.trimBtn} onPress={handleTrim} disabled={processing}>
            <Text style={styles.trimBtnText}>Cut</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Bottom action bar */}
      <View style={styles.actionBar}>
        <TouchableOpacity style={styles.actionBtn} onPress={handleShare} disabled={processing}>
          <Ionicons name="share-social-outline" size={20} color="#fff" />
          <Text style={styles.actionBtnText}>Share</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={handleSave} disabled={processing}>
          <Ionicons name="save-outline" size={20} color="#fff" />
          <Text style={styles.actionBtnText}>Save</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: '#00A86B' }]}
          onPress={handleSendInChat}
          disabled={processing}
        >
          <Ionicons name="send" size={20} color="#fff" />
          <Text style={styles.actionBtnText}>Send</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060d14' },

  header: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0d1b2a',
    paddingTop: 44, paddingBottom: 10, paddingHorizontal: 10,
    borderBottomWidth: 1, borderBottomColor: 'rgba(0,168,107,0.2)',
    gap: 8,
  },
  headerTitle: { flex: 1, color: '#E8F4F8', fontSize: 16, fontWeight: '600' },
  undoBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6,
    backgroundColor: '#0f2033', borderRadius: 8,
  },
  undoBtnText: { color: '#E8F4F8', fontSize: 13 },

  previewWrap: {
    flex: 1, backgroundColor: '#000',
    position: 'relative',
  },
  image: { width: '100%', height: '100%' },
  video: { width: '100%', height: '100%' },

  bwOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(128,128,128,0.4)',
  },
  captionWrap: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
    backgroundColor: 'rgba(0,0,0,0.5)', padding: 10,
  },
  captionInput: {
    color: '#fff', fontSize: 15, minHeight: 36,
  },

  processingOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center', alignItems: 'center', gap: 12,
  },
  processingText: { color: '#00A86B', fontSize: 15, fontWeight: '600' },

  toolbar: {
    backgroundColor: '#0d1b2a',
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
    maxHeight: 48,
  },
  toolBtn: {
    paddingHorizontal: 14, paddingVertical: 12,
    borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.07)',
    justifyContent: 'center', alignItems: 'center',
  },
  toolBtnActive: { backgroundColor: 'rgba(0,168,107,0.25)' },
  toolBtnText: { color: '#00A86B', fontSize: 13 },

  trimPanel: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#0f2033', paddingHorizontal: 10, paddingVertical: 8,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.07)',
    gap: 6,
  },
  trimLabel: { color: '#E8F4F8', fontSize: 13, fontWeight: '600' },
  trimInput: {
    flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 6, color: '#E8F4F8', fontSize: 13,
  },
  trimSep: { color: '#4a7fa5', fontSize: 14 },
  trimBtn: {
    backgroundColor: '#00A86B', borderRadius: 8,
    paddingHorizontal: 14, paddingVertical: 8,
  },
  trimBtnText: { color: '#fff', fontWeight: '600' },

  actionBar: {
    flexDirection: 'row', backgroundColor: '#0d1b2a',
    borderTopWidth: 1, borderTopColor: 'rgba(0,168,107,0.3)',
    padding: 10, gap: 8,
  },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, backgroundColor: '#0f2033', borderRadius: 10,
    paddingVertical: 12,
    borderWidth: 1, borderColor: 'rgba(0,168,107,0.3)',
  },
  actionBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
