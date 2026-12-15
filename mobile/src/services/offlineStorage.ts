import AsyncStorage from '@react-native-async-storage/async-storage';
import { PatientRecord } from '../types/assessment.types';
import { AppStorage } from './appStorage';

const STORAGE_PREFIX = '@heal6/patient_records_';
const MAX_CACHED_RECORDS = 20;
const MAX_INLINE_STR_LEN = 12000; // Strip huge base64 images (>12KB) so Android AsyncStorage 6MB SQLite cap is never hit

const HEAVY_MEDIA_KEYS = new Set([
  'originalImage',
  'maskImage',
  'aiMaskImage',
  'maskImageBase64',
  'croppedImageBase64',
  'croppedMaskBase64',
  'croppedMaskImage',
  'gradcamOverlay',
  'gradcamHeatmap',
  'depthMapBase64',
  'mesh3d',
  'mesh_3d',
  'imageBase64',
  'annotatedImageBase64',
]);

function stripHeavyMedia(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') && value.length > MAX_INLINE_STR_LEN) {
      return '';
    }
    // Never truncate base64/media strings into corrupted fragments; drop oversize blobs cleanly
    if (value.length > MAX_INLINE_STR_LEN * 2) {
      return '';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 60).map((item) => stripHeavyMedia(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (HEAVY_MEDIA_KEYS.has(k)) continue;
      out[k] = stripHeavyMedia(v, depth + 1);
    }
    return out;
  }
  return value;
}

function compactRecord(record: PatientRecord): PatientRecord {
  return stripHeavyMedia(record) as PatientRecord;
}

function isStorageFullError(err: unknown): boolean {
  const msg = String(err || '').toLowerCase();
  return msg.includes('sqlite_full') || msg.includes('disk is full') || msg.includes('code 13') || msg.includes('quota');
}

async function resolveStorageKey(userIdentifier?: string | null): Promise<string> {
  if (userIdentifier && userIdentifier.trim().length > 0) {
    const sanitized = userIdentifier.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
    return `${STORAGE_PREFIX}${sanitized}`;
  }
  try {
    const profile = await AppStorage.getProfile();
    if (profile?.email) {
      const sanitized = profile.email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
      return `${STORAGE_PREFIX}${sanitized}`;
    }
  } catch {}
  return `${STORAGE_PREFIX}guest`;
}

async function readAll(key: string): Promise<PatientRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Auto-compact legacy bloated caches (>120KB) to reclaim Android SQLite space immediately
    if (raw.length > 120000) {
      const compacted = parsed.slice(0, MAX_CACHED_RECORDS).map(compactRecord);
      AsyncStorage.setItem(key, JSON.stringify(compacted)).catch(() => {});
      return compacted;
    }
    return parsed;
  } catch {
    return [];
  }
}

async function purgeAllRecordCaches() {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const recordKeys = allKeys.filter((k) => k.startsWith(STORAGE_PREFIX) || k === '@heal6/patient_records');
    if (recordKeys.length > 0) {
      await AsyncStorage.multiRemove(recordKeys);
    }
  } catch {}
}

async function writeAll(key: string, records: PatientRecord[]) {
  const trimmed = records
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, MAX_CACHED_RECORDS)
    .map(compactRecord);

  const serialized = JSON.stringify(trimmed);
  try {
    await AsyncStorage.setItem(key, serialized);
  } catch (err) {
    if (isStorageFullError(err)) {
      // Reclaim Android's 6MB AsyncStorage SQLite cap by clearing stale bloated caches, then retry latest records
      await purgeAllRecordCaches();
      try {
        await AsyncStorage.setItem(key, JSON.stringify(trimmed.slice(0, 5)));
      } catch {
        // Never crash the app with an unhandled SQLITE_FULL promise rejection
      }
      return;
    }
    console.warn('[OfflineStorage] Non-fatal cache write warning:', err);
  }
}

export const OfflineStorage = {
  async getAllAssessments(userIdentifier?: string | null): Promise<PatientRecord[]> {
    const key = await resolveStorageKey(userIdentifier);
    const records = await readAll(key);
    return records.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  },
  async saveAssessment(record: PatientRecord, userIdentifier?: string | null) {
    const key = await resolveStorageKey(userIdentifier);
    const records = await readAll(key);
    const compacted = compactRecord(record);
    const next = records.filter((r) => {
      if (r.id === compacted.id) return false;
      if (compacted.reportNumber && r.reportNumber && r.reportNumber === compacted.reportNumber) return false;
      return true;
    });
    next.unshift(compacted);
    await writeAll(key, next);
  },
  async saveAssessmentsBatch(incoming: PatientRecord[], userIdentifier?: string | null) {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const key = await resolveStorageKey(userIdentifier);
    const existing = await readAll(key);
    const compactedIncoming = incoming.map(compactRecord);
    const incomingIds = new Set(compactedIncoming.map((r) => r.id).filter(Boolean));
    const incomingReps = new Set(compactedIncoming.map((r) => r.reportNumber).filter(Boolean));
    const keptExisting = existing.filter((r) => {
      if (r.id && incomingIds.has(r.id)) return false;
      if (r.reportNumber && incomingReps.has(r.reportNumber)) return false;
      return true;
    });
    await writeAll(key, [...compactedIncoming, ...keptExisting]);
  },
  async clearUserAssessments(userIdentifier?: string | null) {
    const key = await resolveStorageKey(userIdentifier);
    await AsyncStorage.removeItem(key);
  },
  async clearAll() {
    await purgeAllRecordCaches();
  },
};
