import React, { useState, useRef } from 'react';
import { Platform, View, Text, StyleSheet, Alert, useWindowDimensions, ActivityIndicator, Image, Linking } from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, FlashMode } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { ArUcoGuideBox, ReticleLayout } from '../components/camera/ArUcoGuideBox';
import { FlashControl } from '../components/camera/FlashControl';
import { AmbientCanvas, FluidPressable } from '../components/fluid';
import { FLUID_BLUR_INTENSITY, FluidColors, FluidRadii, FluidShadows, MIN_TOUCH_TARGET } from '../theme/fluidTokens';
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
  const isFocused = useIsFocused();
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
      <AmbientCanvas>
        <View style={[styles.permissionContainer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.permissionCard}>
            <View style={styles.permissionIcon}>
              <Ionicons name="camera-outline" size={44} color={Colors.primaryTeal} />
            </View>
            <Text style={styles.permissionTitle}>{t.cameraPermissionTitle || 'Camera Access Required'}</Text>
            <Text style={styles.permissionText}>
              Foot screening photographs require camera permission. You can grant permission below or enable it in your device Settings.
            </Text>
            <FluidPressable haptic style={styles.permissionBtn} onPress={requestPermission}>
              <Ionicons name="camera" size={18} color={Colors.accentMint} />
              <Text style={styles.permissionBtnText}>{t.grantCameraPermission || 'Grant Camera Permission'}</Text>
            </FluidPressable>
            {permission.canAskAgain === false && (
              <FluidPressable haptic style={styles.settingsBtn} onPress={() => Linking.openSettings()}>
                <Ionicons name="settings-outline" size={16} color={Colors.primaryDark} />
                <Text style={styles.settingsBtnText}>{t.openDeviceSettings || 'Open Device Settings'}</Text>
              </FluidPressable>
            )}
            <FluidPressable style={styles.cancelPermBtn} onPress={() => navigation.goBack()}>
              <Text style={styles.cancelPermText}>{t.goBack || 'Go Back'}</Text>
            </FluidPressable>
          </View>
        </View>
      </AmbientCanvas>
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
      {isFocused && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={isFocused && flash === 'on'}
          ref={cameraRef}
        />
      )}

      {/* Viewfinder Framing Guide (honest visual framing guide — no fake sensor locks) */}
      <ArUcoGuideBox
        isAligned={false}
        markerLocked={false}
        topInset={insets.top}
        bottomInset={insets.bottom}
        onBoxLayout={handleReticleLayout}
      />

      {/* Top Controls — Frosted glass chrome keeping center CameraView 100% unobstructed */}
      <View style={[styles.topBar, { paddingTop: Math.max(insets.top + 10, 20) }]}>
        <FluidPressable
          haptic
          onPress={() => navigation.goBack()}
          style={{ borderRadius: MIN_TOUCH_TARGET / 2, overflow: 'hidden' }}
          accessibilityRole="button"
          accessibilityLabel="Close camera"
        >
          {Platform.OS === 'ios' ? (
            <BlurView intensity={FLUID_BLUR_INTENSITY.darkCamera} tint="dark" style={[styles.iconBtn, { backgroundColor: 'transparent', borderWidth: 1, borderColor: FluidColors.specularBorderDark }]}>
              <Ionicons name="close" size={24} color={Colors.white} />
            </BlurView>
          ) : (
            <View style={[styles.iconBtn, { backgroundColor: FluidColors.glassDarkAndroid, borderWidth: 1, borderColor: FluidColors.specularBorderDark }]}>
              <Ionicons name="close" size={24} color={Colors.white} />
            </View>
          )}
        </FluidPressable>
        <View style={styles.topCenter}>
          <Text style={styles.topTitle} numberOfLines={1}>Foot Scan</Text>
        </View>
        <FlashControl flash={flash} onToggle={toggleFlash} />
      </View>

      {/* Processing Toast */}
      {croppingStatus && (
        <View style={styles.processingBadge}>
          <ActivityIndicator size="small" color={Colors.accentMint} />
          <Text style={styles.processingText}>{croppingStatus}</Text>
        </View>
      )}

      {/* Bottom Shutter & Gallery Section */}
      <View style={[styles.bottomBar, { bottom: Math.max(insets.bottom + 20, 36) }]}>
        <View style={styles.guidancePill}>
          <Text style={styles.guidanceText} numberOfLines={1}>
            Center your foot in bright, even light
          </Text>
        </View>

        <View style={styles.shutterRow}>
          <FluidPressable
            haptic
            style={styles.gallerySideBtn}
            onPress={pickFromGallery}
            disabled={capturing}
            accessibilityLabel={t.chooseFromGallery || 'Choose photo from gallery'}
          >
            <Ionicons name="images-outline" size={22} color={Colors.white} />
            <Text style={styles.gallerySideText}>{t.gallery || 'Gallery'}</Text>
          </FluidPressable>

          <FluidPressable
            haptic
            style={[styles.shutterButton, capturing && styles.shutterButtonCapturing]}
            onPress={takePicture}
            disabled={capturing}
            accessibilityLabel="Capture foot photograph"
          >
            <View style={styles.shutterInner}>
              {capturing ? (
                <ActivityIndicator size="small" color={Colors.accentMint} />
              ) : (
                <Ionicons name="camera" size={26} color={Colors.accentMint} />
              )}
            </View>
          </FluidPressable>

          <View style={styles.gallerySideSpacer} />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  permissionContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  permissionCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: Platform.OS === 'ios' ? 'rgba(255, 255, 255, 0.90)' : '#FFFFFF',
    borderRadius: 28,
    borderWidth: 1.25,
    borderColor: Platform.OS === 'ios' ? 'rgba(255, 255, 255, 0.95)' : 'rgba(18, 70, 78, 0.10)',
    padding: 28,
    alignItems: 'center',
    ...FluidShadows.floating,
  },
  permissionIcon: {
    width: 84,
    height: 84,
    borderRadius: 26,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    marginBottom: 18,
  },
  permissionTitle: { fontSize: 21, fontWeight: '800', color: Colors.primaryDark, marginBottom: 8, textAlign: 'center', letterSpacing: -0.3 },
  permissionText: { fontSize: 13.5, color: Colors.textSecondary, textAlign: 'center', lineHeight: 20, marginBottom: 24 },
  permissionBtn: {
    width: '100%',
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primaryTeal,
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: FluidRadii.buttonLg,
    ...FluidShadows.buttonPrimary,
  },
  permissionBtnText: { color: Colors.white, fontWeight: '800', fontSize: 15, flexShrink: 1, textAlign: 'center' },
  settingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    minHeight: 44,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.24)',
    backgroundColor: '#EDF7F6',
  },
  settingsBtnText: { color: Colors.primaryDark, fontWeight: '800', fontSize: 13 },
  cancelPermBtn: {
    marginTop: 14,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: FluidRadii.pill,
  },
  cancelPermText: { color: Colors.textSecondary, fontWeight: '700', fontSize: 14 },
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
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: MIN_TOUCH_TARGET / 2,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    overflow: 'hidden',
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
    marginHorizontal: 14,
    maxWidth: '92%',
    backgroundColor: 'rgba(2, 6, 23, 0.82)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  guidanceText: { fontSize: 11, fontWeight: '700', color: '#E2E8F0', flexShrink: 1, textAlign: 'center' },
  shutterButton: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3.5,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    elevation: 0,
  },
  shutterInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  shutterButtonCapturing: { opacity: 0.65, borderColor: '#F59E0B' },
  processingBadge: {
    position: 'absolute',
    top: '48%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(15, 61, 68, 0.95)',
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: FluidRadii.pill,
    borderWidth: 1.5,
    borderColor: Colors.accentMint,
    zIndex: 20,
    shadowColor: '#0F3D44',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 10,
  },
  processingText: { color: '#E2E8F0', fontSize: 13, fontWeight: '700' },
});
