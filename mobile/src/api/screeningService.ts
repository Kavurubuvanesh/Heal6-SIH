import { Image, Platform } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import { apiClient, rewriteMediaUrlToApiOrigin } from './client';
import { ClinicalRequest, SinbadResponse } from '../types/sinbad.types';

const MAX_UPLOAD_DIMENSION = 1280;
const UPLOAD_JPEG_QUALITY = 0.78;

function normalizeReportUrls(report: SinbadResponse): SinbadResponse {
  if (!report || typeof report !== 'object') return report;
  const copy: any = { ...report };
  if (typeof copy.pdfUrl === 'string' && copy.pdfUrl) {
    copy.pdfUrl = rewriteMediaUrlToApiOrigin(copy.pdfUrl);
  }
  if (typeof copy.originalImage === 'string' && copy.originalImage) {
    copy.originalImage = rewriteMediaUrlToApiOrigin(copy.originalImage);
  }
  if (typeof copy.croppedImage === 'string' && copy.croppedImage) {
    copy.croppedImage = rewriteMediaUrlToApiOrigin(copy.croppedImage);
  }
  if (typeof copy.imageUri === 'string' && copy.imageUri) {
    copy.imageUri = rewriteMediaUrlToApiOrigin(copy.imageUri);
  }
  return copy as SinbadResponse;
}

async function compressPhotoForUpload(uri: string): Promise<string> {
  if (
    Platform.OS === 'web' ||
    !uri ||
    uri.startsWith('http://') ||
    uri.startsWith('https://') ||
    uri.startsWith('data:')
  ) {
    return uri;
  }
  try {
    const dims = await new Promise<{ width: number; height: number } | null>((resolve) => {
      Image.getSize(
        uri,
        (width, height) => resolve({ width, height }),
        () => resolve(null)
      );
    });
    const actions: ImageManipulator.Action[] = [];
    if (dims) {
      if (dims.width >= dims.height && dims.width > MAX_UPLOAD_DIMENSION) {
        actions.push({ resize: { width: MAX_UPLOAD_DIMENSION } });
      } else if (dims.height > dims.width && dims.height > MAX_UPLOAD_DIMENSION) {
        actions.push({ resize: { height: MAX_UPLOAD_DIMENSION } });
      }
    } else {
      // Fallback downscale when native content:// dimensions cannot be probed
      actions.push({ resize: { width: MAX_UPLOAD_DIMENSION } });
    }
    const manipulated = await ImageManipulator.manipulateAsync(uri, actions, {
      compress: UPLOAD_JPEG_QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    return manipulated.uri || uri;
  } catch (err) {
    console.warn('[Heal6 Upload] Image compression skipped, uploading original frame:', err);
    return uri;
  }
}

export interface PatientReferral {
  id: number;
  referralCode: string;
  patientId: string;
  patientName: string;
  department: string;
  departmentLabel: string;
  priority: 'stat' | 'expedited' | 'routine' | string;
  clinicalNotes: string;
  physicianName: string;
  sinbadScore: number;
  woundAreaCm2: number;
  infectionRiskPercent: number;
  locationLabel: string;
  status: string;
  createdAt: string;
}

export const ScreeningService = {
  async submit(request: ClinicalRequest): Promise<SinbadResponse> {
    const formData = new FormData();

    // Cross-platform image payload construction
    if (Platform.OS === 'web') {
      try {
        const fetchRes = await fetch(request.image.uri);
        const blob = await fetchRes.blob();
        formData.append('image', blob, request.image.name || 'foot_scan.jpg');
      } catch {
        // Fallback for standard web uri
        formData.append('image', {
          uri: request.image.uri,
          type: request.image.type || 'image/jpeg',
          name: request.image.name || 'foot_scan.jpg',
        } as any);
      }
    } else {
      // Compress/downscale 12-48MP mobile camera frames for fast, reliable 4G/5G upload
      const uploadUri = await compressPhotoForUpload(request.image.uri);
      formData.append('image', {
        uri: uploadUri,
        type: 'image/jpeg',
        name: request.image.name || 'foot_scan.jpg',
      } as any);
    }

    formData.append('patient_identifier', request.patientIdentifier);
    formData.append('clinical_data', JSON.stringify(request.clinicalData));
    if (request.cropData) formData.append('crop_data', JSON.stringify(request.cropData));
    if (request.latitude !== undefined) formData.append('latitude', String(request.latitude));
    if (request.longitude !== undefined) formData.append('longitude', String(request.longitude));

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (request.idempotencyKey) {
      headers['Idempotency-Key'] = request.idempotencyKey;
    }

    // CRITICAL: Do NOT set 'Content-Type': 'multipart/form-data' explicitly in headers!
    // Doing so overrides and strips the boundary string in React Native / Axios.
    const { data } = await apiClient.post<SinbadResponse>('/api/v1/screenings', formData, {
      headers,
      transformRequest: [(data) => data],
      timeout: 60000,
      onUploadProgress: (progressEvt) => {
        if (request.onUploadProgress && progressEvt.total && progressEvt.total > 0) {
          const pct = Math.min(100, Math.max(0, Math.round((progressEvt.loaded / progressEvt.total) * 100)));
          request.onUploadProgress(pct);
        }
      },
    });
    return normalizeReportUrls(data);
  },
  async listReports(): Promise<SinbadResponse[]> {
    const { data } = await apiClient.get<SinbadResponse[]>('/api/v1/reports');
    return Array.isArray(data) ? data.map(normalizeReportUrls) : [];
  },
  async listReportsSummary(options?: {
    limit?: number;
    offset?: number;
    etag?: string | null;
  }): Promise<{ reports: SinbadResponse[] | null; etag: string | null; notModified: boolean }> {
    const headers: Record<string, string> = {};
    if (options?.etag) {
      headers['If-None-Match'] = options.etag;
    }
    const resp = await apiClient.get<SinbadResponse[]>('/api/v1/reports', {
      params: {
        summary: true,
        limit: options?.limit ?? 30,
        offset: options?.offset ?? 0,
      },
      headers,
      validateStatus: (s) => (s >= 200 && s < 300) || s === 304,
    });
    const nextEtag = (resp.headers?.etag as string | undefined) || options?.etag || null;
    if (resp.status === 304) {
      return { reports: null, etag: nextEtag, notModified: true };
    }
    const rows = Array.isArray(resp.data) ? resp.data.map(normalizeReportUrls) : [];
    return { reports: rows, etag: nextEtag, notModified: false };
  },
  async getReportDetail(reportNumber: string): Promise<SinbadResponse | null> {
    if (!reportNumber) return null;
    const { data } = await apiClient.get<SinbadResponse>(
      `/api/v1/reports/${encodeURIComponent(reportNumber)}`
    );
    return data ? normalizeReportUrls(data) : null;
  },
  async fetchFhirBundle(identifier: string): Promise<Record<string, any>> {
    const { data } = await apiClient.get<Record<string, any>>(
      `/api/v1/fhir/Bundle/${encodeURIComponent(identifier)}`,
      { timeout: 25000 }
    );
    return data;
  },
  getPdfUrl(reportNumber: string, token?: string) {
    return `${apiClient.defaults.baseURL}/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },
  async getPdfLink(reportNumber: string): Promise<string> {
    const { data } = await apiClient.get<{ url: string }>(`/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf-link`);
    return rewriteMediaUrlToApiOrigin(data?.url || '');
  },
  async getLatestDoctorReview(reportNumber?: string): Promise<{
    ok?: boolean;
    hasReview: boolean;
    reverificationRequested?: boolean;
    patientIdentifier?: string;
    reportNumber?: string;
    finalScore?: number;
    triageLevel?: string;
    triageCategory?: string;
    triageColor?: string;
    healingEstimateWeeks?: string;
    sinbadBreakdown?: {
      totalScore?: number;
      siteScore?: number;
      ischemiaScore?: number;
      neuropathyScore?: number;
      infectionScore?: number;
      areaScore?: number;
      depthScore?: number;
      category?: string;
    };
    clinicalProtocol?: {
      recommendation?: string;
      actionDeadline?: string;
      doctorFeedback?: string;
    };
    physicianName?: string;
    doctorNotes?: string;
    reviewStatus?: string;
    prescriptions?: string[];
    precautions?: string[];
    followUpDate?: string;
    callBackDays?: number;
    verifiedAt?: string;
  }> {
    try {
      const params = reportNumber ? { report_number: reportNumber } : undefined;
      const { data } = await apiClient.get<any>('/api/v1/screenings/latest-review', { params });
      return { ok: true, ...(data || { hasReview: false }) };
    } catch {
      return { ok: false, hasReview: false };
    }
  },
  async requestReverification(
    patientIdentifier: string,
    patientNotes: string,
    reportNumber?: string,
    extraPhotos?: string[],
    assessmentId?: string
  ): Promise<{ status: string; message?: string }> {
    const { data } = await apiClient.post<any>(
      `/api/v1/patients/${encodeURIComponent(patientIdentifier)}/reverify`,
      {
        patientNotes,
        ...(reportNumber ? { reportNumber } : {}),
        ...(assessmentId ? { assessmentId } : {}),
        ...(extraPhotos && extraPhotos.length > 0 ? { extraPhotos } : {}),
      }
    );
    return data;
  },
  async getMyReferralsResult(): Promise<{ ok: boolean; referrals: PatientReferral[] }> {
    try {
      const { data } = await apiClient.get<{ success?: boolean; referrals?: PatientReferral[] }>('/api/v1/screenings/referrals');
      return { ok: true, referrals: Array.isArray(data?.referrals) ? data.referrals : [] };
    } catch {
      return { ok: false, referrals: [] };
    }
  },
  async getMyReferrals(): Promise<PatientReferral[]> {
    const res = await this.getMyReferralsResult();
    return res.referrals;
  },
  async acknowledgeReferral(referralCode: string): Promise<{ success: boolean; referralCode: string; status: string }> {
    const { data } = await apiClient.post<{ success: boolean; referralCode: string; status: string }>(
      `/api/v1/screenings/referrals/${encodeURIComponent(referralCode)}/acknowledge`
    );
    return data;
  },
};
