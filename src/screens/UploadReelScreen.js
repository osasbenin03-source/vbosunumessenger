import React, { useState, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ScrollView, Alert, ActivityIndicator, StatusBar,
} from 'react-native';
import { Video } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import {
  collection, addDoc, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { uploadMedia } from '../services/mediaService';
import { useAuth } from '../hooks/useAuth';

const C = {
  bg:        '#060d14',
  surface:   '#0f2033',
  header:    '#0d1b2a',
  primary:   '#E8F4F8',
  secondary: '#4a7fa5',
  accent:    '#00A86B',
  border:    'rgba(255,255,255,0.07)',
  inputBg:   'rgba(255,255,255,0.07)',
};

export default function UploadReelScreen({ navigation }) {
  const { user } = useAuth();
  const [videoUri, setVideoUri] = useState(null);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);

  async function pickVideo() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission needed', 'Media library access is required to pick a video.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Videos,
      videoMaxDuration: 60,
      quality: 1,
    });
    if (result.canceled) return;
    setVideoUri(result.assets[0].uri);
  }

  function extractHashtags(text) {
    const matches = text.match(/#\w+/g);
    return matches || [];
  }

  // Render caption with colored hashtags as JSX (for preview only)
  function renderCaptionPreview(text) {
    if (!text) return null;
    const parts = text.split(/(#\w+)/g);
    return (
      <Text style={styles.captionPreview}>
        {parts.map((part, i) =>
          part.startsWith('#')
            ? <Text key={i} style={styles.hashtagColor}>{part}</Text>
            : <Text key={i} style={styles.captionPlain}>{part}</Text>
        )}
      </Text>
    );
  }

  async function postReel() {
    if (!videoUri) {
      Alert.alert('No video', 'Please pick a video first.');
      return;
    }
    setUploading(true);
    try {
      const videoUrl = await uploadMedia(videoUri, 'video', 'reels');
      const hashtags = extractHashtags(caption);
      await addDoc(collection(db, 'reels'), {
        uid: user.uid,
        displayName: user.displayName || user.phoneNumber || 'User',
        caption: caption.trim(),
        hashtags,
        videoUrl,
        thumbnailUrl: '',
        likes: 0,
        views: 0,
        shares: 0,
        createdAt: serverTimestamp(),
        region: '',
      });
      setUploading(false);
      navigation.navigate('Reels');
    } catch (err) {
      setUploading(false);
      Alert.alert('Upload failed', err.message || 'Could not upload reel. Please try again.');
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={C.header} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>New Reel</Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Video picker / preview */}
        {videoUri ? (
          <View style={styles.previewContainer}>
            <Video
              source={{ uri: videoUri }}
              style={styles.preview}
              resizeMode="cover"
              isLooping
              shouldPlay
              isMuted
            />
            <TouchableOpacity style={styles.changeVideoBtn} onPress={pickVideo}>
              <Text style={styles.changeVideoText}>Change Video</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={styles.pickBtn} onPress={pickVideo}>
            <Text style={styles.pickIcon}>🎬</Text>
            <Text style={styles.pickLabel}>Pick Video from Gallery</Text>
            <Text style={styles.pickHint}>Max 60 seconds</Text>
          </TouchableOpacity>
        )}

        {/* Caption input */}
        <View style={styles.captionSection}>
          <Text style={styles.captionLabel}>Caption</Text>
          <TextInput
            style={styles.captionInput}
            placeholder="Write a caption… use #hashtags"
            placeholderTextColor={C.secondary}
            value={caption}
            onChangeText={setCaption}
            multiline
            maxLength={500}
          />
          {/* Live hashtag preview */}
          {caption.length > 0 && renderCaptionPreview(caption)}
        </View>

        {/* Post button */}
        <TouchableOpacity
          style={[styles.postBtn, uploading && styles.postBtnDisabled]}
          onPress={postReel}
          disabled={uploading}
        >
          {uploading
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.postBtnText}>▶ Post Reel</Text>
          }
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    paddingTop: StatusBar.currentHeight ? StatusBar.currentHeight + 8 : 44,
    paddingBottom: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.header,
  },
  backBtn: { width: 36, alignItems: 'flex-start' },
  backArrow: { color: C.primary, fontSize: 22 },
  headerTitle: { color: C.primary, fontSize: 18, fontWeight: 'bold' },

  scroll: { flex: 1 },
  scrollContent: { padding: 16, gap: 20 },

  pickBtn: {
    height: 220,
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: C.border,
    borderStyle: 'dashed',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  pickIcon: { fontSize: 48 },
  pickLabel: { color: C.primary, fontSize: 16, fontWeight: '600' },
  pickHint: { color: C.secondary, fontSize: 13 },

  previewContainer: { borderRadius: 14, overflow: 'hidden', backgroundColor: '#000' },
  preview: { width: '100%', height: 320 },
  changeVideoBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  changeVideoText: { color: '#fff', fontSize: 13, fontWeight: '600' },

  captionSection: { gap: 8 },
  captionLabel: { color: C.secondary, fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  captionInput: {
    backgroundColor: C.inputBg,
    borderRadius: 10,
    padding: 12,
    color: C.primary,
    fontSize: 15,
    minHeight: 80,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: C.border,
  },
  captionPreview: { fontSize: 14, lineHeight: 20 },
  captionPlain: { color: C.primary },
  hashtagColor: { color: '#00A86B', fontWeight: '600' },

  postBtn: {
    backgroundColor: '#00A86B',
    borderRadius: 24,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  postBtnDisabled: { opacity: 0.6 },
  postBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
