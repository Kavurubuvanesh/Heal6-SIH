import React, { useState } from 'react';
import { View, Text, StyleSheet, Image, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Colors } from '../constants/colors';
import { AmbientCanvas, FluidPressable, FluidTabs } from '../components/fluid';
import { FluidColors, FluidRadii, FluidShadows, FluidTypography, MIN_TOUCH_TARGET } from '../theme/fluidTokens';
import { Heal6Button } from '../components/common/Heal6Button';
import { ScanStackParamList, ROUTES } from '../navigation/routes';
import { useApp } from '../context/AppContext';
import { getDictionary } from '../constants/i18n';

type Props = NativeStackScreenProps<ScanStackParamList, 'ImageReview'>;

export const ImageReviewScreen = ({ route, navigation }: Props) => {
  const insets = useSafeAreaInsets();
  const { imageUri, originalUri, cropData } = route.params;
  const { language } = useApp();
  const t = getDictionary(language);

  const [activeMode, setActiveMode] = useState<'proper' | 'full'>('proper');
  const activeUri = activeMode === 'proper' ? imageUri : (originalUri || imageUri);

  // Explicit blur check required before proceeding; ArUco marker is optional and detected on the full frame
  const [blurConfirmed, setBlurConfirmed] = useState(false);

  const canProceed = blurConfirmed;

  return (
    <AmbientCanvas>
      <View style={styles.container}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: Math.max(insets.top + 8, 20),
            paddingBottom: 36 + insets.bottom,
          },
        ]}
      >
        <View style={styles.headerRow}>
          {navigation.canGoBack() && (
            <FluidPressable
              haptic
              style={styles.backHeaderBtn}
              onPress={() => navigation.goBack()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Go back"
            >
              <Ionicons name="chevron-back" size={20} color={Colors.primaryDark} />
            </FluidPressable>
          )}
          <Text style={styles.title}>{t.reviewFootPhoto || 'Review Foot Photograph'}</Text>
        </View>
        <Text style={styles.subtitle}>
          {t.confirmQualitySubtitle || 'Confirm image quality and proper framing before proceeding to clinical intake.'}
        </Text>

        {/* View Mode Toggle (Proper Photo Part vs Full Capture) */}
        {originalUri && originalUri !== imageUri && (
          <FluidTabs
            tone="teal"
            activeId={activeMode}
            onChange={(next) => setActiveMode(next)}
            style={{ marginBottom: 14 }}
            tabs={[
              { id: 'proper', label: 'Framed Region', icon: 'crop-outline' },
              { id: 'full', label: 'Full Capture', icon: 'scan-outline' },
            ]}
          />
        )}

        {/* Image Preview with Calibration Badge (zero blur over medical image) */}
        <View style={styles.imageContainer}>
          {activeUri && activeUri.trim().length > 0 ? (
            <Image source={{ uri: activeUri }} style={styles.previewImage} resizeMode="contain" />
          ) : (
            <View style={[styles.previewImage, { alignItems: 'center', justifyContent: 'center' }]}>
              <Ionicons name="image-outline" size={48} color={Colors.textSecondary} />
            </View>
          )}
          <View style={styles.aspectBadge}>
            <Ionicons name="checkmark-circle" size={14} color={Colors.primaryTeal} />
            <Text style={styles.aspectBadgeText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
              {activeMode === 'proper'
                ? (t.calibratedBadge || 'Ready for Calibration Check')
                : 'Full Sensor Frame'}
            </Text>
          </View>
        </View>

        {/* Quality Checks */}
        <View style={styles.qualityCard}>
          <View style={styles.qualityHeaderRow}>
            <Ionicons name="shield-checkmark" size={18} color={Colors.primaryTeal} />
            <Text style={styles.cardHeader}>{t.qualityChecks || 'Quality Checks'}</Text>
          </View>

          <FluidPressable
            haptic
            style={[styles.checkRow, blurConfirmed && styles.checkRowActive]}
            onPress={() => setBlurConfirmed((v: boolean) => !v)}
          >
            <Ionicons
              name={blurConfirmed ? 'checkmark-circle' : 'ellipse-outline'}
              size={22}
              color={blurConfirmed ? Colors.primaryTeal : Colors.textMuted}
            />
            <Text style={[styles.checkLabel, blurConfirmed && styles.checkLabelActive]}>
              {t.checkBlur || 'Image is clear and in focus'}
            </Text>
          </FluidPressable>

          <View style={styles.infoNoteRow}>
            <Ionicons
              name="sunny-outline"
              size={20}
              color={Colors.primaryTeal}
            />
            <Text style={styles.infoNoteText}>
              Make sure your foot is well-lit, sharply focused, and fully visible before continuing.
            </Text>
          </View>
        </View>

        {/* Buttons */}
        <View style={styles.buttonRow}>
          <Heal6Button
            title={t.retake || 'Retake'}
            variant="outline"
            onPress={() => navigation.goBack()}
            style={{ flex: 1, marginRight: 8 }}
          />
          <Heal6Button
            title={t.usePhoto || 'Use Photo'}
            variant="primary"
            disabled={!canProceed}
            onPress={() =>
              navigation.navigate(ROUTES.CLINICAL_INTAKE, {
                imageUri: originalUri || imageUri,
                originalUri,
                cropData: activeMode === 'proper' ? cropData : undefined,
              })
            }
            style={{ flex: 1, marginLeft: 8 }}
          />
        </View>
      </ScrollView>
      </View>
    </AmbientCanvas>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 20 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 },
  backHeaderBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...FluidTypography.screenTitle, color: Colors.primaryDark, flex: 1, minWidth: 0 },
  subtitle: { fontSize: 13, color: Colors.textSecondary, marginBottom: 16, marginTop: 2 },
  imageContainer: {
    width: '100%',
    height: 340,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    marginBottom: 16,
    position: 'relative',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  previewImage: { width: '100%', height: '100%' },
  aspectBadge: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: FluidRadii.pill,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    elevation: 0,
  },
  aspectBadgeText: {
    color: Colors.primaryDark,
    fontSize: 11,
    fontWeight: '800',
    flexShrink: 1,
    ...FluidTypography.base,
  },
  qualityCard: {
    backgroundColor: FluidColors.cardSurfaceStrong,
    padding: 18,
    borderRadius: 24,
    borderWidth: 1.25,
    borderColor: 'rgba(255, 255, 255, 0.94)',
    marginBottom: 20,
    ...FluidShadows.card,
  },
  qualityHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  cardHeader: { fontSize: 15, fontWeight: '800', color: Colors.primaryDark },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.12)',
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    marginVertical: 4,
  },
  checkRowActive: {
    backgroundColor: '#EDF7F6',
    borderColor: Colors.primaryTeal,
  },
  checkLabel: { fontSize: 13.5, color: Colors.textSecondary, marginLeft: 10, flex: 1, fontWeight: '600' },
  checkLabelActive: { color: Colors.primaryDark, fontWeight: '800' },
  infoNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    gap: 10,
  },
  infoNoteText: { flex: 1, fontSize: 12, color: Colors.textSecondary, lineHeight: 17 },
  buttonRow: { flexDirection: 'row', marginTop: 4 },
});

export default ImageReviewScreen;
