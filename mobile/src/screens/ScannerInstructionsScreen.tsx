import React, { useState } from 'react';
import { Alert, Platform, View, Text, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidPressable } from '../components/fluid';
import { FLUID_TAB_BAR_CLEARANCE, FluidColors, FluidRadii, FluidShadows, FluidTypography, MIN_TOUCH_TARGET } from '../theme/fluidTokens';
import { ScanStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';

type Props = NativeStackScreenProps<ScanStackParamList, 'ScannerInstructions'>;

export const ScannerInstructionsScreen = ({ navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { language } = useApp();
  const t = getDictionary(language);

  const [checklist, setChecklist] = useState({
    distance: false,
    lighting: false,
    marker: false,
    focus: false,
  });

  const toggleCheck = (key: keyof typeof checklist) => {
    setChecklist((prev: typeof checklist) => ({ ...prev, [key]: !prev[key] }));
  };

  const confirmAllAndProceed = () => {
    setChecklist({
      distance: true,
      lighting: true,
      marker: true,
      focus: true,
    });
    navigation.navigate(ROUTES.CAMERA_SCAN);
  };

  const pickFromGallery = async () => {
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
      navigation.navigate(ROUTES.IMAGE_REVIEW, { imageUri: uri, originalUri: uri });
    } catch {
      Alert.alert('Gallery Error', 'Could not open your photo library. Please try again.');
    }
  };

  const requiredCheckedCount = [checklist.distance, checklist.lighting, checklist.focus].filter(Boolean).length;
  const allRequiredChecked = requiredCheckedCount === 3;

  return (
    <AmbientCanvas>
      <View style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 8, 18),
            paddingBottom: FLUID_TAB_BAR_CLEARANCE + insets.bottom,
          },
        ]}
      >
        {/* Header */}
        <Text style={styles.title}>{t.cameraSetupGuidelines || 'Camera Setup Guidelines'}</Text>
        <Text style={styles.subtitle}>
          {t.followTheseSteps || 'Follow these steps to ensure reliable image capture.'}
        </Text>

        {/* Quick Start Action Bar */}
        <FluidPressable
          haptic
          style={styles.quickStartBanner}
          onPress={confirmAllAndProceed}
        >
          <View style={styles.quickStartIcon}>
            <Ionicons name="flash" size={22} color={Colors.primaryTeal} />
          </View>
          <View style={{ flex: 1, minWidth: 0, marginLeft: 12, marginRight: 8 }}>
            <Text style={styles.quickStartTitle}>
              {t.confirmAllAndScan || 'Confirm All & Start Scan'}
            </Text>
            <Text style={styles.quickStartSubtitle}>
              {t.skipManualChecklist || 'Quick-start camera for repeat home screenings'}
            </Text>
          </View>
          <Ionicons name="arrow-forward-circle" size={28} color={Colors.primaryTeal} />
        </FluidPressable>

        {/* Choose Photo from Gallery Option */}
        <FluidPressable
          haptic
          style={styles.galleryBanner}
          onPress={pickFromGallery}
        >
          <View style={styles.galleryBannerIcon}>
            <Ionicons name="images-outline" size={20} color={Colors.primaryTeal} />
          </View>
          <View style={{ flex: 1, minWidth: 0, marginLeft: 12, marginRight: 8 }}>
            <Text style={styles.galleryBannerTitle}>
              {t.chooseFromGallery || 'Choose Photo from Gallery'}
            </Text>
            <Text style={styles.galleryBannerSubtitle}>
              {t.chooseFromGallerySub || 'Select an existing clear foot photo from your phone'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={Colors.primaryTeal} />
        </FluidPressable>

        {/* Step 1 */}
        <View style={styles.guideStep}>
          <View style={styles.stepIconWrap}>
            <Ionicons name="expand-outline" size={24} color={Colors.primaryTeal} />
          </View>
          <View style={styles.stepTextContent}>
            <Text style={styles.stepTitle}>{t.distanceTitle || '1. Distance (~30 cm)'}</Text>
            <Text style={styles.stepDescription}>
              {t.distanceDesc || 'Position camera 30 cm away perpendicular to the plantar foot surface.'}
            </Text>
          </View>
        </View>

        {/* Step 2 */}
        <View style={styles.guideStep}>
          <View style={styles.stepIconWrap}>
            <Ionicons name="sunny-outline" size={24} color={Colors.primaryTeal} />
          </View>
          <View style={styles.stepTextContent}>
            <Text style={styles.stepTitle}>{t.lightingTitle || '2. Uniform Lighting'}</Text>
            <Text style={styles.stepDescription}>
              {t.lightingDesc || 'Avoid direct shadows over lesion sites. Use the flash toggle if in dim rooms.'}
            </Text>
          </View>
        </View>

        {/* Step 3 */}
        <View style={styles.guideStep}>
          <View style={styles.stepIconWrap}>
            <Ionicons name="qr-code-outline" size={24} color={Colors.primaryTeal} />
          </View>
          <View style={styles.stepTextContent}>
            <Text style={styles.stepTitle}>{t.markerTitle || '3. ArUco Marker Placement'}</Text>
            <Text style={styles.stepDescription}>
              {t.markerDesc || 'Place printable ArUco marker adjacent to foot within target indicator box for spatial scale reference.'}
            </Text>
          </View>
        </View>

        {/* Checklist */}
        <Text style={styles.checklistHeader}>
          {t.preScanChecklist || 'Pre-Scan Verification Checklist'}
        </Text>

        <FluidPressable
          haptic
          style={[styles.checkItem, checklist.distance && styles.checkItemActive]}
          onPress={() => toggleCheck('distance')}
        >
          <Ionicons
            name={checklist.distance ? 'checkbox' : 'square-outline'}
            size={24}
            color={checklist.distance ? Colors.primaryTeal : Colors.textMuted}
          />
          <Text style={[styles.checkText, checklist.distance && styles.checkTextActive]}>
            {t.checkDistance || 'Foot fully framed at ~30 cm distance'}
          </Text>
        </FluidPressable>

        <FluidPressable
          haptic
          style={[styles.checkItem, checklist.lighting && styles.checkItemActive]}
          onPress={() => toggleCheck('lighting')}
        >
          <Ionicons
            name={checklist.lighting ? 'checkbox' : 'square-outline'}
            size={24}
            color={checklist.lighting ? Colors.primaryTeal : Colors.textMuted}
          />
          <Text style={[styles.checkText, checklist.lighting && styles.checkTextActive]}>
            {t.checkLighting || 'Adequate lighting without glare'}
          </Text>
        </FluidPressable>

        <FluidPressable
          haptic
          style={[styles.checkItem, checklist.marker && styles.checkItemActive]}
          onPress={() => toggleCheck('marker')}
        >
          <Ionicons
            name={checklist.marker ? 'checkbox' : 'square-outline'}
            size={24}
            color={checklist.marker ? Colors.primaryTeal : Colors.textMuted}
          />
          <Text style={[styles.checkText, checklist.marker && styles.checkTextActive]}>
            Plain, clutter-free background behind foot (Optional)
          </Text>
        </FluidPressable>

        <FluidPressable
          haptic
          style={[styles.checkItem, checklist.focus && styles.checkItemActive]}
          onPress={() => toggleCheck('focus')}
        >
          <Ionicons
            name={checklist.focus ? 'checkbox' : 'square-outline'}
            size={24}
            color={checklist.focus ? Colors.primaryTeal : Colors.textMuted}
          />
          <Text style={[styles.checkText, checklist.focus && styles.checkTextActive]}>
            {t.checkFocus || 'Camera lens clean and in clear focus'}
          </Text>
        </FluidPressable>

        {/* Guarded Clinical Action Button */}
        <FluidPressable
          haptic
          disabled={!allRequiredChecked}
          onPress={() => navigation.navigate(ROUTES.CAMERA_SCAN)}
          style={[
            styles.continueBtn,
            !allRequiredChecked && styles.continueBtnDisabled,
          ]}
        >
          <Ionicons
            name={allRequiredChecked ? 'camera' : 'lock-closed'}
            size={19}
            color={allRequiredChecked ? Colors.accentMint : Colors.white}
          />
          <Text style={styles.continueBtnText}>
            {allRequiredChecked
              ? (t.continueToCamera || 'Continue to Camera')
              : `Verify 3 Required Items (${requiredCheckedCount}/3)`}
          </Text>
        </FluidPressable>
      </ScrollView>
      </View>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 18, paddingBottom: 36 },
  title: { fontSize: 24, fontWeight: '800', color: Colors.primaryDark, letterSpacing: -0.4 },
  subtitle: { fontSize: 13, color: Colors.textSecondary, marginTop: 4, marginBottom: 16 },
  quickStartBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    ...FluidShadows.card,
  },
  quickStartIcon: {
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickStartTitle: {
    color: Colors.primaryDark,
    fontWeight: '800',
    fontSize: 15.5,
    letterSpacing: -0.2,
  },
  quickStartSubtitle: {
    color: Colors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  galleryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 22,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.18)',
    ...FluidShadows.card,
  },
  galleryBannerIcon: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryBannerTitle: {
    color: Colors.primaryDark,
    fontWeight: '800',
    fontSize: 14,
  },
  galleryBannerSubtitle: {
    color: Colors.textSecondary,
    fontSize: 11.5,
    marginTop: 1,
  },
  guideStep: {
    flexDirection: 'row',
    backgroundColor: FluidColors.cardSurface,
    padding: 15,
    borderRadius: 22,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    marginBottom: 10,
    alignItems: 'center',
    ...FluidShadows.card,
  },
  stepIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTextContent: { marginLeft: 14, flex: 1 },
  stepTitle: { fontSize: 14, fontWeight: '800', color: Colors.primaryDark },
  stepDescription: { fontSize: 12.5, color: Colors.textSecondary, marginTop: 2, lineHeight: 17 },
  checklistHeader: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginTop: 14,
    marginBottom: 10,
  },
  checkItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: Math.max(50, MIN_TOUCH_TARGET),
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1.25,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    backgroundColor: FluidColors.cardSurfaceStrong,
    borderRadius: 18,
    marginBottom: 8,
  },
  checkItemActive: {
    backgroundColor: '#EDF7F6',
    borderColor: Colors.primaryTeal,
  },
  checkText: { fontSize: 13.5, color: Colors.textSecondary, marginLeft: 12, flex: 1, fontWeight: '600' },
  checkTextActive: { color: Colors.primaryDark, fontWeight: '800' },
  continueBtn: {
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: FluidRadii.buttonLg,
    backgroundColor: Colors.primaryTeal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
    marginBottom: 8,
    ...FluidShadows.buttonPrimary,
  },
  continueBtnDisabled: {
    backgroundColor: '#94A3B8',
    opacity: 0.65,
    shadowOpacity: 0,
    elevation: 0,
  },
  continueBtnText: {
    color: Colors.white,
    fontSize: 14.5,
    fontWeight: '800',
    flexShrink: 1,
    textAlign: 'center',
    ...FluidTypography.tabularNums,
  },
});

export default ScannerInstructionsScreen;
