import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { apiClient, checkBackendHealth } from '../api/client';
import { ScreeningService } from '../api/screeningService';
import { OfflineStorage } from './offlineStorage';
import { AppStorage } from './appStorage';
import { PatientRecord } from '../types/assessment.types';
import { CropData } from '../types/sinbad.types';
import { extractApiErrorMessage } from '../utils/errorFormat';

type QueuedClinicalData = PatientRecord['clinicalData'];

const PENDING_SCANS_PREFIX = '@heal6/pending_scans_';
const PENDING_APPTS_PREFIX = '@heal6/pending_appointments_';
const MAX_SYNC_ATTEMPTS = 5;
const MAX_QUEUED_SCANS = 5;

export interface PendingScanItem {
  id: string;
  userEmail: string;
  patientIdentifier: string;
  imageUri: string;
  fallbackBase64?: string;
  clinicalData: QueuedClinicalData;
  cropData?: CropData;
  latitude?: number;
  longitude?: number;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingAppointmentItem {
  id: string;
  userEmail: string;
  patientIdentifier?: string;
  patientName?: string;
  reason: string;
  preferredDate: string;
  preferredTime?: string;
  notes: string;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

async function materializeDataUriToTempFile(
  dataUri: string
): Promise<{ uri: string; cleanup: () => void }> {
  const base64Body = dataUri.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
  const tempFile = new File(
    Paths.cache,
    `heal6_retry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`
  );
  tempFile.create({ intermediates: true, overwrite: true });
  await tempFile.write(base64Body, { encoding: 'base64' });
  return {
    uri: tempFile.uri,
    cleanup: () => {
      try {
        tempFile.delete();
      } catch {
        // ignore cleanup failure
      }
    },
  };
}

export interface PendingSyncCounts {
  scans: number;
  appointments: number;
  total: number;
}

export interface SyncRunResult {
  syncedScans: number;
  syncedAppointments: number;
  droppedInvalidScans: number;
  remaining: PendingSyncCounts;
}

let syncInFlight: Promise<SyncRunResult> | null = null;

async function resolveScope(userEmail?: string | null): Promise<string> {
  if (userEmail && userEmail.trim().length > 0) {
    return userEmail.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  }
  try {
    const profile = await AppStorage.getProfile();
    if (profile?.email) {
      return profile.email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
    }
  } catch {
    // ignore
  }
  return 'guest';
}

async function readList<T>(key: string): Promise<T[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeList<T>(key: string, items: T[]): Promise<void> {
  try {
    if (items.length === 0) {
      await AsyncStorage.removeItem(key);
    } else {
      await AsyncStorage.setItem(key, JSON.stringify(items));
    }
  } catch (err) {
    console.warn('[OfflineSyncQueue] Storage write warning:', err);
  }
}

export const OfflineSyncQueue = {
  async enqueueScan(input: {
    userEmail?: string | null;
    patientIdentifier: string;
    imageUri: string;
    clinicalData: QueuedClinicalData;
    cropData?: CropData;
    latitude?: number | null;
    longitude?: number | null;
  }): Promise<PendingScanItem> {
    const scope = await resolveScope(input.userEmail);
    const key = `${PENDING_SCANS_PREFIX}${scope}`;
    const existing = await readList<PendingScanItem>(key);

    // Snapshot a compact compressed JPEG fallback so OS cache purging never loses a queued photo
    let fallbackBase64: string | undefined;
    if (Platform.OS !== 'web' && input.imageUri && !input.imageUri.startsWith('data:')) {
      try {
        const snap = await ImageManipulator.manipulateAsync(
          input.imageUri,
          [{ resize: { width: 1024 } }],
          { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );
        if (snap.base64 && snap.base64.length < 600000) {
          fallbackBase64 = `data:image/jpeg;base64,${snap.base64}`;
        }
      } catch {
        // non-fatal; keep original imageUri
      }
    }

    const item: PendingScanItem = {
      id: `scan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userEmail: input.userEmail || '',
      patientIdentifier: input.patientIdentifier,
      imageUri: input.imageUri,
      fallbackBase64,
      clinicalData: input.clinicalData,
      cropData: input.cropData,
      latitude: typeof input.latitude === 'number' ? input.latitude : undefined,
      longitude: typeof input.longitude === 'number' ? input.longitude : undefined,
      queuedAt: new Date().toISOString(),
      attempts: 0,
    };

    const next = [item, ...existing].slice(0, MAX_QUEUED_SCANS);
    await writeList(key, next);
    return item;
  },

  async enqueueAppointment(input: {
    userEmail?: string | null;
    patientIdentifier?: string;
    patientName?: string;
    reason: string;
    preferredDate: string;
    preferredTime?: string;
    notes: string;
  }): Promise<PendingAppointmentItem> {
    const scope = await resolveScope(input.userEmail);
    const key = `${PENDING_APPTS_PREFIX}${scope}`;
    const existing = await readList<PendingAppointmentItem>(key);

    const item: PendingAppointmentItem = {
      id: `appt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      userEmail: input.userEmail || '',
      patientIdentifier: input.patientIdentifier,
      patientName: input.patientName,
      reason: input.reason,
      preferredDate: input.preferredDate,
      preferredTime: input.preferredTime,
      notes: input.notes,
      queuedAt: new Date().toISOString(),
      attempts: 0,
    };

    const next = [item, ...existing].slice(0, 20);
    await writeList(key, next);
    return item;
  },

  async removePendingAppointment(id: string, userEmail?: string | null): Promise<void> {
    const scope = await resolveScope(userEmail);
    const key = `${PENDING_APPTS_PREFIX}${scope}`;
    const existing = await readList<PendingAppointmentItem>(key);
    await writeList(
      key,
      existing.filter((item) => item.id !== id)
    );
  },

  async getPendingScans(userEmail?: string | null): Promise<PendingScanItem[]> {
    const scope = await resolveScope(userEmail);
    return readList<PendingScanItem>(`${PENDING_SCANS_PREFIX}${scope}`);
  },

  async getPendingAppointments(userEmail?: string | null): Promise<PendingAppointmentItem[]> {
    const scope = await resolveScope(userEmail);
    return readList<PendingAppointmentItem>(`${PENDING_APPTS_PREFIX}${scope}`);
  },

  async getPendingCounts(userEmail?: string | null): Promise<PendingSyncCounts> {
    const [scans, appts] = await Promise.all([
      this.getPendingScans(userEmail),
      this.getPendingAppointments(userEmail),
    ]);
    return {
      scans: scans.length,
      appointments: appts.length,
      total: scans.length + appts.length,
    };
  },

  async clearAllForUser(userEmail?: string | null): Promise<void> {
    const scope = await resolveScope(userEmail);
    await Promise.all([
      AsyncStorage.removeItem(`${PENDING_SCANS_PREFIX}${scope}`).catch(() => {}),
      AsyncStorage.removeItem(`${PENDING_APPTS_PREFIX}${scope}`).catch(() => {}),
    ]);
  },

  async syncAllPending(userEmail?: string | null): Promise<SyncRunResult> {
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async (): Promise<SyncRunResult> => {
      const token = await AppStorage.getToken().catch(() => null);
      if (!token) {
        return {
          syncedScans: 0,
          syncedAppointments: 0,
          droppedInvalidScans: 0,
          remaining: { scans: 0, appointments: 0, total: 0 },
        };
      }
      const activeProfile = await AppStorage.getProfile().catch(() => null);
      const activeEmail = (activeProfile?.email || '').trim().toLowerCase();
      const effectiveEmail = activeEmail || userEmail || null;
      const scope = await resolveScope(effectiveEmail);
      const scansKey = `${PENDING_SCANS_PREFIX}${scope}`;
      const apptsKey = `${PENDING_APPTS_PREFIX}${scope}`;

      const [pendingScans, pendingAppts] = await Promise.all([
        readList<PendingScanItem>(scansKey),
        readList<PendingAppointmentItem>(apptsKey),
      ]);

      const currentCounts: PendingSyncCounts = {
        scans: pendingScans.length,
        appointments: pendingAppts.length,
        total: pendingScans.length + pendingAppts.length,
      };
      if (currentCounts.total === 0) {
        return {
          syncedScans: 0,
          syncedAppointments: 0,
          droppedInvalidScans: 0,
          remaining: currentCounts,
        };
      }

      // Check connectivity BEFORE draining so offline polls NEVER touch attempts or drop queued scans
      const isOnline = await checkBackendHealth();
      if (!isOnline) {
        return {
          syncedScans: 0,
          syncedAppointments: 0,
          droppedInvalidScans: 0,
          remaining: currentCounts,
        };
      }

      let syncedScans = 0;
      let droppedInvalidScans = 0;
      let syncedAppointments = 0;

      const remainingScans: PendingScanItem[] = [];
      for (const scan of pendingScans) {
        const itemOwner = (scan.userEmail || '').trim().toLowerCase();
        if (activeEmail && itemOwner && itemOwner !== activeEmail) {
          continue;
        }
        try {
          let result;
          try {
            result = await ScreeningService.submit({
              patientIdentifier: scan.patientIdentifier,
              image: { uri: scan.imageUri, type: 'image/jpeg', name: 'foot_scan.jpg' },
              clinicalData: scan.clinicalData,
              cropData: scan.cropData,
              latitude: scan.latitude,
              longitude: scan.longitude,
              idempotencyKey: scan.id,
            });
          } catch (primaryErr: any) {
            // If ephemeral camera cache URI was evicted by the OS and we saved a fallback snapshot, retry with a real temp file:// URI
            const primaryStatus = primaryErr?.response?.status;
            if (!primaryStatus && scan.fallbackBase64) {
              if (Platform.OS !== 'web' && scan.fallbackBase64.startsWith('data:')) {
                const materialized = await materializeDataUriToTempFile(scan.fallbackBase64);
                try {
                  result = await ScreeningService.submit({
                    patientIdentifier: scan.patientIdentifier,
                    image: { uri: materialized.uri, type: 'image/jpeg', name: 'foot_scan.jpg' },
                    clinicalData: scan.clinicalData,
                    cropData: scan.cropData,
                    latitude: scan.latitude,
                    longitude: scan.longitude,
                    idempotencyKey: scan.id,
                  });
                } finally {
                  materialized.cleanup();
                }
              } else {
                result = await ScreeningService.submit({
                  patientIdentifier: scan.patientIdentifier,
                  image: { uri: scan.fallbackBase64, type: 'image/jpeg', name: 'foot_scan.jpg' },
                  clinicalData: scan.clinicalData,
                  cropData: scan.cropData,
                  latitude: scan.latitude,
                  longitude: scan.longitude,
                  idempotencyKey: scan.id,
                });
              }
            } else {
              throw primaryErr;
            }
          }
          const record: PatientRecord = {
            id: result.assessmentId,
            reportNumber: result.reportNumber,
            patientIdentifier: (result as any)?.patientIdentifier || (result as any)?.patient_id || scan.patientIdentifier,
            timestamp: result.generatedAt,
            imageUri: (result as any)?.originalImage || scan.imageUri,
            clinicalData: scan.clinicalData,
            screeningResult: result,
            triageStatus: result.triageCategory,
            location: { latitude: scan.latitude ?? null, longitude: scan.longitude ?? null },
            syncStatus: 'synced',
          };
          await OfflineStorage.saveAssessment(record, userEmail || scan.userEmail || null);
          syncedScans += 1;
        } catch (err: any) {
          const status = err?.response?.status;
          // 400/403/413/422 means server permanently rejected this item (e.g. blurry photo) — drop cleanly
          if (status === 400 || status === 403 || status === 413 || status === 422) {
            droppedInvalidScans += 1;
            continue;
          }
          // Never drop or burn attempts on network outage, auth expiry, rate limit, or 5xx outage
          if (!status || status === 401 || status === 408 || status === 429 || status >= 500) {
            remainingScans.push({
              ...scan,
              lastError: extractApiErrorMessage(err, 'Network unavailable'),
            });
            continue;
          }
          const nextAttempts = (scan.attempts || 0) + 1;
          if (nextAttempts >= MAX_SYNC_ATTEMPTS) {
            droppedInvalidScans += 1;
            continue;
          }
          remainingScans.push({
            ...scan,
            attempts: nextAttempts,
            lastError: extractApiErrorMessage(err, 'Sync error'),
          });
        }
      }
      await writeList(scansKey, remainingScans);

      const remainingAppts: PendingAppointmentItem[] = [];
      for (const appt of pendingAppts) {
        const apptOwner = (appt.userEmail || '').trim().toLowerCase();
        if (activeEmail && apptOwner && apptOwner !== activeEmail) {
          continue;
        }
        try {
          await apiClient.post('/api/v1/appointments', {
            reason: appt.reason,
            preferred_date: appt.preferredDate,
            preferred_time: appt.preferredTime || undefined,
            notes: appt.notes,
            patient_identifier: appt.patientIdentifier || undefined,
            patient_name: appt.patientName || undefined,
          });
          syncedAppointments += 1;
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 400 || status === 403 || status === 422) {
            continue;
          }
          // Preserve offline/server-error appointments indefinitely without burning retries
          if (!status || status === 401 || status === 408 || status === 429 || status >= 500) {
            remainingAppts.push({
              ...appt,
              lastError: extractApiErrorMessage(err, 'Network unavailable'),
            });
            continue;
          }
          const nextAttempts = (appt.attempts || 0) + 1;
          if (nextAttempts >= MAX_SYNC_ATTEMPTS) {
            continue;
          }
          remainingAppts.push({
            ...appt,
            attempts: nextAttempts,
            lastError: extractApiErrorMessage(err, 'Sync error'),
          });
        }
      }
      await writeList(apptsKey, remainingAppts);

      return {
        syncedScans,
        syncedAppointments,
        droppedInvalidScans,
        remaining: {
          scans: remainingScans.length,
          appointments: remainingAppts.length,
          total: remainingScans.length + remainingAppts.length,
        },
      };
    })();

    try {
      return await syncInFlight;
    } finally {
      syncInFlight = null;
    }
  },
};
