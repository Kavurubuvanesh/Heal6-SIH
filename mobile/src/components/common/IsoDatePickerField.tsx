import React, { useEffect, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/colors';
import { useApp } from '../../context/AppContext';
import { getDictionary } from '../../constants/i18n';
import { FluidModal, FluidModalHeader, FluidPressable } from '../fluid';
import { FluidRadii, FluidShadows, FluidTypography, MIN_TOUCH_TARGET } from '../../theme/fluidTokens';

interface Props {
  label: string;
  value: string; // strict ISO-8601: YYYY-MM-DD
  onChange: (isoDate: string) => void;
  placeholder?: string;
  style?: any;
  allowFuture?: boolean;
  showAgeHint?: boolean;
  maximumDate?: Date;
  minimumDate?: Date;
  inlineModal?: boolean;
}

const toStartOfDay = (d: Date): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);

const toEndOfDay = (d: Date): Date =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

export const IsoDatePickerField: React.FC<Props> = ({
  label,
  value,
  onChange,
  placeholder = 'YYYY-MM-DD',
  style,
  allowFuture = false,
  showAgeHint,
  maximumDate,
  minimumDate,
  inlineModal = false,
}) => {
  const shouldShowAgeHint = showAgeHint !== undefined ? showAgeHint : !allowFuture;
  const { language } = useApp();
  const t = getDictionary(language);

  const [showCustomModal, setShowCustomModal] = useState(false);
  const [dateError, setDateError] = useState<string | null>(null);

  // Normalize bounds to local midnight / end-of-day so Android native picker never rejects same-day picks
  const normalizedMinDate = minimumDate ? toStartOfDay(minimumDate) : undefined;
  const rawMaxDate = maximumDate !== undefined ? maximumDate : (allowFuture ? undefined : new Date());
  const normalizedMaxDate = rawMaxDate ? toEndOfDay(rawMaxDate) : undefined;

  const parseDate = (str: string): Date => {
    const fallback = allowFuture ? toStartOfDay(new Date()) : new Date(1985, 5, 15);
    let candidate = fallback;
    if (str) {
      const parts = str.split('-');
      if (parts.length === 3) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10) - 1;
        const d = parseInt(parts[2], 10);
        if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
          candidate = new Date(y, m, d);
        }
      } else {
        const parsed = new Date(str);
        if (!isNaN(parsed.getTime())) {
          candidate = toStartOfDay(parsed);
        }
      }
    }
    if (normalizedMinDate && candidate < normalizedMinDate) {
      candidate = new Date(normalizedMinDate.getTime());
    }
    if (normalizedMaxDate && candidate > normalizedMaxDate) {
      candidate = toStartOfDay(normalizedMaxDate);
    }
    return candidate;
  };

  const currentDate = parseDate(value);

  const formatIso = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const handleOpen = () => {
    setDateError(null);
    setShowCustomModal((prev) => (inlineModal ? !prev : true));
  };

  // Calculate age only when this picker represents a Date of Birth (never for appointment dates)
  let calculatedAge: number | null = null;
  if (shouldShowAgeHint && value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    const today = new Date();
    let age = today.getFullYear() - y;
    const mDiff = today.getMonth() - (m - 1);
    if (mDiff < 0 || (mDiff === 0 && today.getDate() < d)) {
      age--;
    }
    if (age >= 0 && age <= 120) {
      calculatedAge = age;
    }
  }

  // State for custom stepper modal / inline panel
  const [modalYear, setModalYear] = useState(currentDate.getFullYear());
  const [modalMonth, setModalMonth] = useState(currentDate.getMonth() + 1);
  const [modalDay, setModalDay] = useState(currentDate.getDate());

  useEffect(() => {
    const d = parseDate(value);
    setModalYear(d.getFullYear());
    setModalMonth(d.getMonth() + 1);
    setModalDay(d.getDate());
  }, [value]);

  const maxYearAllowed = allowFuture ? new Date().getFullYear() + 5 : new Date().getFullYear();
  const maxDaysInMonth = new Date(modalYear, modalMonth, 0).getDate();
  const safePreviewDay = Math.min(modalDay, maxDaysInMonth);

  useEffect(() => {
    if (modalDay > maxDaysInMonth) {
      setModalDay(maxDaysInMonth);
    }
  }, [modalYear, modalMonth, maxDaysInMonth, modalDay]);

  const commitCustomModal = () => {
    const safeDay = Math.min(modalDay, maxDaysInMonth);
    const chosen = new Date(modalYear, modalMonth - 1, safeDay);
    if (normalizedMinDate && chosen < normalizedMinDate) {
      setDateError('Please choose today or a future date.');
      return;
    }
    if (normalizedMaxDate && chosen > normalizedMaxDate) {
      setDateError('Selected date cannot be in the future.');
      return;
    }
    setDateError(null);
    const mStr = String(modalMonth).padStart(2, '0');
    const dStr = String(safeDay).padStart(2, '0');
    onChange(`${modalYear}-${mStr}-${dStr}`);
    setShowCustomModal(false);
  };

  const minYearAllowed = normalizedMinDate ? normalizedMinDate.getFullYear() : 1920;
  const renderStepperBody = (compact = false) => (
    <View style={[styles.modalBody, compact && styles.inlineBody]}>
      {/* Year row on its own line so 360px phones NEVER overflow horizontally */}
      <View style={styles.yearSection}>
        <Text style={styles.pickerLabel}>{t.yearLabel || 'Year'}</Text>
        <View style={styles.stepperRowWide}>
          <FluidPressable
            style={styles.stepBtn}
            onPress={() => setModalYear((y) => Math.max(minYearAllowed, y - 1))}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Ionicons name="remove" size={16} color={Colors.primaryDark} />
          </FluidPressable>
          <Text style={styles.stepValueYear}>{modalYear}</Text>
          <FluidPressable
            style={styles.stepBtn}
            onPress={() => setModalYear((y) => Math.min(maxYearAllowed, y + 1))}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            <Ionicons name="add" size={16} color={Colors.primaryDark} />
          </FluidPressable>
        </View>
      </View>

      {/* Quick decade jump */}
      <View style={styles.decadeRow}>
        {(allowFuture && normalizedMinDate
          ? [
              { label: '+1 Yr', delta: 1 },
              { label: '+2 Yrs', delta: 2 },
            ]
          : [
              { label: '-10 Yrs', delta: -10 },
              { label: '-1 Yr', delta: -1 },
              { label: '+1 Yr', delta: 1 },
              { label: '+10 Yrs', delta: 10 },
            ]
        ).map((item) => (
          <FluidPressable
            key={item.label}
            containerStyle={{ flex: 1 }}
            style={styles.decadeBtn}
            onPress={() =>
              setModalYear((y) =>
                item.delta < 0
                  ? Math.max(minYearAllowed, y + item.delta)
                  : Math.min(maxYearAllowed, y + item.delta)
              )
            }
          >
            <Text style={styles.decadeBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {item.label}
            </Text>
          </FluidPressable>
        ))}
      </View>

      {/* Month & Day 2-column row */}
      <View style={styles.monthDayRow}>
        <View style={styles.pickerCol}>
          <Text style={styles.pickerLabel}>{t.monthLabel || 'Month'}</Text>
          <View style={styles.stepperRow}>
            <FluidPressable
              style={styles.stepBtn}
              onPress={() => setModalMonth((m) => (m > 1 ? m - 1 : 12))}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="remove" size={15} color={Colors.primaryDark} />
            </FluidPressable>
            <Text style={styles.stepValue}>
              {String(modalMonth).padStart(2, '0')}
            </Text>
            <FluidPressable
              style={styles.stepBtn}
              onPress={() => setModalMonth((m) => (m < 12 ? m + 1 : 1))}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="add" size={15} color={Colors.primaryDark} />
            </FluidPressable>
          </View>
        </View>

        <View style={styles.pickerCol}>
          <Text style={styles.pickerLabel}>{t.dayLabel || 'Day'}</Text>
          <View style={styles.stepperRow}>
            <FluidPressable
              style={styles.stepBtn}
              onPress={() => setModalDay((d) => (d > 1 ? d - 1 : maxDaysInMonth))}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="remove" size={15} color={Colors.primaryDark} />
            </FluidPressable>
            <Text style={styles.stepValue}>
              {String(safePreviewDay).padStart(2, '0')}
            </Text>
            <FluidPressable
              style={styles.stepBtn}
              onPress={() => setModalDay((d) => (d < maxDaysInMonth ? d + 1 : 1))}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="add" size={15} color={Colors.primaryDark} />
            </FluidPressable>
          </View>
        </View>
      </View>

      <View style={styles.modalPreview}>
        <Text style={styles.modalPreviewLabel}>Selected Date</Text>
        <Text style={styles.modalPreviewValue}>
          {new Date(modalYear, modalMonth - 1, safePreviewDay).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}{' '}
          ({`${modalYear}-${String(modalMonth).padStart(2, '0')}-${String(safePreviewDay).padStart(2, '0')}`})
        </Text>
      </View>

      {dateError ? (
        <Text style={{ fontSize: 12, fontWeight: '700', color: '#DC2626', textAlign: 'center', marginBottom: 10 }}>
          {dateError}
        </Text>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <FluidPressable
          haptic
          containerStyle={{ flex: 0.78 }}
          style={styles.inlineCloseBtn}
          onPress={() => {
            setDateError(null);
            setShowCustomModal(false);
          }}
        >
          <Text style={styles.inlineCloseBtnText}>{t.cancel || 'Cancel'}</Text>
        </FluidPressable>
        <FluidPressable
          haptic
          containerStyle={{ flex: 1.22 }}
          style={styles.confirmBtn}
          onPress={commitCustomModal}
        >
          <Ionicons name="checkmark-circle" size={18} color={Colors.accentMint} />
          <Text style={styles.confirmBtnText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
            {t.confirmDateAction || 'Confirm Date'}
          </Text>
        </FluidPressable>
      </View>
    </View>
  );

  return (
    <View style={[styles.container, style]}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        <View style={styles.fhirBadgeWrap}>
          <Text style={styles.fhirBadge}>YYYY-MM-DD</Text>
        </View>
      </View>

      <FluidPressable
        haptic
        scaleTo={0.985}
        style={[styles.inputBox, !value && styles.inputBoxEmpty]}
        onPress={handleOpen}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value || 'Not set'}. Tap to choose date.`}
      >
        <View style={styles.iconCircle}>
          <Ionicons name="calendar-outline" size={18} color={Colors.primaryTeal} />
        </View>

        <View style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
          <Text style={[styles.valueText, !value && styles.placeholderText]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}>
            {value || placeholder}
          </Text>
          {calculatedAge !== null && (
            <Text style={styles.ageHelper} numberOfLines={1}>
              {calculatedAge} {t.yearsOldLabel || 'years old'}
            </Text>
          )}
        </View>

        <View style={styles.selectAction}>
          <Text style={styles.selectActionText} numberOfLines={1}>{t.selectAction || 'Select'}</Text>
          <Ionicons name="chevron-forward" size={13} color={Colors.primaryTeal} />
        </View>
      </FluidPressable>

      {/* Inline Fluid stepper when rendered inside an existing FluidModal */}
      {inlineModal && showCustomModal ? (
        <View style={styles.inlineCard}>{renderStepperBody(true)}</View>
      ) : null}

      {/* Unified Apple Fluid Date Picker Modal */}
      {!inlineModal && (
        <FluidModal
          visible={showCustomModal}
          onClose={() => {
            setDateError(null);
            setShowCustomModal(false);
          }}
        >
          <FluidModalHeader
            title={allowFuture ? (t.selectDateTitle || 'Select Date') : (t.selectDobTitle || 'Select Date of Birth')}
            subtitle="Smooth date selector · YYYY-MM-DD"
            icon="calendar"
            onClose={() => {
              setDateError(null);
              setShowCustomModal(false);
            }}
          />
          {renderStepperBody(false)}
        </FluidModal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 12,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  label: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textPrimary,
    ...FluidTypography.base,
  },
  fhirBadgeWrap: {
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  fhirBadge: {
    fontSize: 9.5,
    fontWeight: '800',
    color: Colors.primaryTeal,
    letterSpacing: 0.3,
    ...FluidTypography.tabularNums,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: MIN_TOUCH_TARGET + 4,
  },
  inputBoxEmpty: {
    borderColor: 'rgba(18, 70, 78, 0.22)',
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  valueText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.primaryDark,
    ...FluidTypography.tabularNums,
  },
  placeholderText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.textMuted,
  },
  ageHelper: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
    ...FluidTypography.tabularNums,
  },
  actionCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectAction: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EDF7F6',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: FluidRadii.pill,
    gap: 2,
  },
  selectActionText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryTeal,
  },
  modalDirectBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#F8FCFB',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
  },
  inlineCard: {
    marginTop: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.16)',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  modalBody: {
    backgroundColor: '#FFFFFF',
    padding: 18,
  },
  inlineBody: {
    padding: 14,
  },
  yearSection: {
    alignItems: 'center',
    marginBottom: 12,
  },
  decadeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 14,
  },
  decadeBtn: {
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    paddingVertical: 8,
    borderRadius: FluidRadii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
  },
  decadeBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.primaryDark,
    ...FluidTypography.tabularNums,
  },
  monthDayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 16,
  },
  pickerCol: {
    flex: 1,
    alignItems: 'center',
  },
  pickerLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.textSecondary,
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  stepperRowWide: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FCFB',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: FluidRadii.pill,
    padding: 4,
    minWidth: 180,
    justifyContent: 'space-between',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    backgroundColor: '#F8FCFB',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: FluidRadii.pill,
    padding: 4,
  },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.10)',
  },
  stepValueYear: {
    fontSize: 17,
    fontWeight: '900',
    color: Colors.primaryDark,
    minWidth: 64,
    textAlign: 'center',
    ...FluidTypography.tabularNums,
  },
  stepValue: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.primaryDark,
    minWidth: 32,
    textAlign: 'center',
    ...FluidTypography.tabularNums,
  },
  modalPreview: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#EDF7F6',
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 16,
  },
  modalPreviewLabel: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '700',
  },
  modalPreviewValue: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.primaryDark,
    ...FluidTypography.tabularNums,
  },
  inlineCloseBtn: {
    minHeight: 46,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: FluidRadii.buttonMd,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.20)',
    backgroundColor: '#F8FCFB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineCloseBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  confirmBtn: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.primaryTeal,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: FluidRadii.buttonMd,
    gap: 8,
    ...FluidShadows.buttonPrimary,
  },
  confirmBtnText: {
    color: Colors.white,
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
    ...FluidTypography.base,
  },
  iosPickerCard: {
    marginTop: 8,
    backgroundColor: Colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(18, 70, 78, 0.14)',
    overflow: 'hidden',
  },
  iosPickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(18, 70, 78, 0.08)',
    backgroundColor: '#EDF7F6',
  },
  iosPickerTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  iosDoneBtn: {
    backgroundColor: Colors.primaryTeal,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: FluidRadii.pill,
  },
  iosDoneBtnText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '800',
  },
});
