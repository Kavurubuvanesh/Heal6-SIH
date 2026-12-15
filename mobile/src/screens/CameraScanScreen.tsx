import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  useWindowDimensions,
  ActivityIndicator,
  Image,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, FlashMode } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { ArUcoGuideBox, ReticleLayout } from '../components/camera/ArUcoGuideBox';
import { FlashControl } from '../components/camera/FlashControl';
import { ScanStackParamList, ROUTES } from '../navigation/routes';
import { buildCropDataPayload, cropPhotoToReticle, ScreenBox } from '../utils/imageHelpers';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';

type Props = NativeStackScreenProps<ScanStackParamList, 'CameraScan'>;

const CAPTURE_TIPS = [
  { icon: 'sunny-outline' as const, text: 'Bright, even lighting' },
  { icon: 'hand-left-outline' as const, text: 'Hold phone steady' },
  { icon: 'scan-outline' as const, text: '25mm ArUco marker (optional)' },
];

export const CameraScanScreen = ({ navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { language } = useApp();
  const t = getDictionary(language);
  const windowDims = useWindowDimensions();
  const [viewport, setViewport] = useState({ width: windowDims.width, height: windowDims.height });
  const [permission, requestPermission] = useCameraPermissions();
  const [flash, setFlash] = useState<FlashMode>('off');
  const [capturing, setCapturing] = useState(false);
  const [croppingStatus, setCroppingStatus] = useState<string | null>(null);
  const cameraRef = useRef<CameraView>(null);

  // ── Reticle Box ───────────────────────────────────────────────
  const defaultBoxWidth = Math.round(windowDims.width * 0.8);
  const defaultBoxHeight = Math.round(defaultBoxWidth * (4 / 3));
  const [reticleBox, setReticleBox] = useState<ScreenBox>({
    width: defaultBoxWidth,
    height: defaultBoxHeight,
    x: Math.round((windowDims.width - defaultBoxWidth) / 2),
    y: Math.round((windowDims.height - defaultBoxHeight) / 2),
  });

  if (!permission) return <View style={styles.container} />;

  if (!permission.granted) {
    return (
      <View style={[styles.permissionContainer, { paddingTop: insets.top }]}>
        <View style={styles.permissionIcon}>
          <Ionicons name="camera-outline" size={48} color={Colors.primaryTeal} />
        </View>
        <Text style={styles.permissionTitle}>{t.cameraPermissionTitle || 'Camera Access Required'}</Text>
        <Text style={styles.permissionText}>
          Foot screening photographs require camera permission. You can grant permission below or enable it in your device Settings.
        </Text>
        <TouchableOpacity style={styles.permissionBtn} onPress={requestPermission}>
          <Ionicons name="camera" size={18} color={Colors.white} />
          <Text style={styles.permissionBtnText}>{t.grantCameraPermission || 'Grant Camera Permission'}</Text>
        </TouchableOpacity>
        {permission.canAskAgain === false && (
          <TouchableOpacity style={styles.settingsBtn} onPress={() => Linking.openSettings()}>
            <Ionicons name="settings-outline" size={16} color={Colors.primaryTeal} />
            <Text style={styles.settingsBtnText}>{t.openDeviceSettings || 'Open Device Settings'}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.cancelPermBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.cancelPermText}>{t.goBack || 'Go Back'}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const toggleFlash = () => setFlash((c) => (c === 'off' ? 'on' : 'off'));

  const pickFromGallery = async () => {
    if (capturing) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          t.galleryPermissionTitle || 'Photo Library Access Required',
          t.galleryPermissionMsg || 'Please allow photo library access in Settings to choose an existing foot photograph.'
        );
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.92,
      });
      if (res.canceled || !res.assets?.length || !res.assets[0].uri) return;
      const uri = res.assets[0].uri;
      try { await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); } catch {}
      navigation.navigate(ROUTES.IMAGE_REVIEW, {
        imageUri: uri,
        originalUri: uri,
      });
    } catch {
      Alert.alert('Gallery Error', 'Could not open your photo library. Please try again.');
    }
  };

  const handleReticleLayout = (layout: ReticleLayout) => {
    if (layout.width > 20 && layout.height > 20) {
      setReticleBox({
        x: Math.round(layout.x),
        y: Math.round(layout.y),
        width: Math.round(layout.width),
        height: Math.round(layout.height),
      });
    }
  };

  const takePicture = async () => {
    if (!cameraRef.current || capturing) return;
    setCapturing(true);
    setCroppingStatus('Capturing high-resolution frame...');
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.92 });
      if (!photo || !photo.uri) throw new Error('No photo returned');

      setCroppingStatus('Cropping target region...');

      let imgWidth = photo.width;
      let imgHeight = photo.height;

      if (!imgWidth || !imgHeight) {
        await new Promise<void>((resolve) => {
          Image.getSize(
            photo.uri,
            (w, h) => { imgWidth = w; imgHeight = h; resolve(); },
            () => resolve()
          );
        });
      }

      const nativeSize = { width: imgWidth || 1080, height: imgHeight || 1440 };
      if (__DEV__) console.log('📸 [SCAN] Full frame:', nativeSize, '| Reticle:', reticleBox, '| Viewport:', viewport);

      const croppedUri = await cropPhotoToReticle(photo.uri, nativeSize, reticleBox, viewport);
      const cropData = buildCropDataPayload(reticleBox, viewport, nativeSize);
      if (__DEV__) console.log('✂️ [SCAN] Cropped ROI created:', croppedUri, '| cropData:', cropData);

      try { await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); } catch { }

      navigation.navigate(ROUTES.IMAGE_REVIEW, {
        imageUri: croppedUri,
        originalUri: photo.uri,
        cropData,
      });
    } catch {
      Alert.alert('Capture Error', 'Failed to capture image. Please ensure the camera has a clear view and try again.');
    } finally {
      setCapturing(false);
      setCroppingStatus(null);
    }
  };

  return (
    <View
      style={styles.container}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) setViewport({ width, height });
      }}
    >
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={flash === 'on'}
        ref={cameraRef}
      />

      {/* Viewfinder Framing Guide (honest visual framing guide — no fake sensor locks) */}
      <ArUcoGuideBox
        isAligned={false}
        markerLocked={false}
        onBoxLayout={handleReticleLayout}
      />

      {/* Top Controls */}
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top + 10, 20) }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Ionicons name="close" size={26} color={Colors.white} />
        </TouchableOpacity>
        <View style={styles.topCenter}>
          <Text style={styles.topTitle}>Foot Screening Capture</Text>
          <Text style={styles.topSubtitle}>Center foot in bright light · Include 25mm ArUco if available</Text>
        </View>
        <FlashControl flash={flash} onToggle={toggleFlash} />
      </View>

      {/* Compact Horizontal Capture Guide Strip positioned below topBar — never overlaps ArUco box */}
      <View style={[styles.tipsStrip, { top: Math.max(insets.top + 68, 78) }]} pointerEvents="none">
        {CAPTURE_TIPS.map((tip) => (
          <View key={tip.text} style={styles.tipChip}>
            <Ionicons name={tip.icon} size={11} color="#5EEAD4" />
            <Text style={styles.tipLabel} numberOfLines={1}>{tip.text}</Text>
          </View>
        ))}
      </View>

      {/* Processing Toast */}
      {croppingStatus && (
        <View style={styles.processingBadge}>
          <ActivityIndicator size="small" color="#10B981" />
          <Text style={styles.processingText}>{croppingStatus}</Text>
        </View>
      )}

      {/* Bottom Shutter & Gallery Section */}
      <View style={[styles.bottomBar, { bottom: Math.max(insets.bottom + 20, 36) }]}>
        <View style={styles.guidancePill}>
          <Ionicons name="information-circle-outline" size={14} color="#CBD5E1" />
          <Text style={styles.guidanceText}>
            Focus clearly before tapping capture · Verified on server
          </Text>
        </View>

        <View style={styles.shutterRow}>
          <TouchableOpacity
            style={styles.gallerySideBtn}
            onPress={pickFromGallery}
            disabled={capturing}
            activeOpacity={0.8}
            accessibilityLabel={t.chooseFromGallery || 'Choose photo from gallery'}
          >
            <Ionicons name="images-outline" size={22} color={Colors.white} />
            <Text style={styles.gallerySideText}>{t.gallery || 'Gallery'}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.shutterButton, capturing && styles.shutterButtonCapturing]}
            onPress={takePicture}
            disabled={capturing}
            activeOpacity={0.8}
            accessibilityLabel="Capture foot photograph"
          >
            <View style={styles.shutterInner}>
              {capturing ? (
                <ActivityIndicator size="small" color={Colors.white} />
              ) : (
                <Ionicons name="camera" size={24} color={Colors.white} />
              )}
            </View>
          </TouchableOpacity>

          <View style={styles.gallerySideSpacer} />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  permissionContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28, backgroundColor: '#F8FAFC' },
  permissionIcon: {
    width: 90,
    height: 90,
    borderRadius: 26,
    backgroundColor: '#F0FDFA',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#CCFBF1',
    marginBottom: 20,
  },
  permissionTitle: { fontSize: 22, fontWeight: '900', color: '#0F172A', marginBottom: 8, textAlign: 'center' },
  permissionText: { fontSize: 14, color: '#64748B', textAlign: 'center', lineHeight: 20, marginBottom: 24 },
  permissionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryTeal,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 14,
    shadowColor: Colors.primaryTeal,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  permissionBtnText: { color: Colors.white, fontWeight: '800', fontSize: 15 },
  settingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: Colors.primaryTeal,
  },
  settingsBtnText: { color: Colors.primaryTeal, fontWeight: '800', fontSize: 13 },
  cancelPermBtn: {
    marginTop: 16,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  cancelPermText: { color: '#64748B', fontWeight: '700', fontSize: 14 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    zIndex: 10,
  },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  topCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 8 },
  topTitle: { color: Colors.white, fontSize: 14, fontWeight: '800' },
  topSubtitle: { color: 'rgba(255,255,255,0.85)', fontSize: 11.5, fontWeight: '600', marginTop: 2, textAlign: 'center' },
  tipsStrip: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
    zIndex: 10,
  },
  tipChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  tipLabel: { color: '#E2E8F0', fontSize: 11, fontWeight: '700' },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
  },
  gallerySideBtn: {
    width: 60,
    height: 54,
    borderRadius: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  gallerySideText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  gallerySideSpacer: {
    width: 60,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 12,
    zIndex: 10,
  },
  guidancePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(2, 6, 23, 0.8)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  guidanceText: { fontSize: 11, fontWeight: '700', color: '#E2E8F0' },
  shutterButton: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3,
    borderColor: Colors.primaryTeal,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
  },
  shutterInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: Colors.primaryTeal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterButtonCapturing: { opacity: 0.6, borderColor: '#F59E0B' },
  processingBadge: {
    position: 'absolute',
    top: '48%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.95)',
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: '#10B981',
    zIndex: 20,
    shadowColor: '#10B981',
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 10,
  },
  processingText: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
});
