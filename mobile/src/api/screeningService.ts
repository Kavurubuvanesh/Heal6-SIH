import { Image, Platform } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import { apiClient } from './client';
import { ClinicalRequest, SinbadResponse } from '../types/sinbad.types';

const MAX_UPLOAD_DIMENSION = 1280;
const UPLOAD_JPEG_QUALITY = 0.78;

async function compressPhotoForUpload(uri: string): Promise<string> {
  if (Platform.OS === 'web' || !uri || uri.startsWith('http://') || uri.startsWith('https://')) {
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
    if (request.latitude !== undefined) formData.append('latitude', String(request.latitude));
    if (request.longitude !== undefined) formData.append('longitude', String(request.longitude));

    // CRITICAL: Do NOT set 'Content-Type': 'multipart/form-data' explicitly in headers!
    // Doing so overrides and strips the boundary string in React Native / Axios.
    const { data } = await apiClient.post<SinbadResponse>('/api/v1/screenings', formData, {
      headers: {
        'Accept': 'application/json',
      },
      transformRequest: [(data) => data],
      timeout: 45000,
    });
    return data;
  },
  async listReports(): Promise<SinbadResponse[]> {
    const { data } = await apiClient.get<SinbadResponse[]>('/api/v1/reports');
    return data;
  },
  getPdfUrl(reportNumber: string, token?: string) {
    return `${apiClient.defaults.baseURL}/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },
  async getPdfLink(reportNumber: string): Promise<string> {
    const { data } = await apiClient.get<{ url: string }>(`/api/v1/reports/${encodeURIComponent(reportNumber)}/pdf-link`);
    const base = apiClient.defaults.baseURL || '';
    if (data.url && base && (data.url.includes('127.0.0.1') || data.url.includes('localhost'))) {
      return data.url.replace(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/, base);
    }
    return data.url;
  },
  async getLatestDoctorReview(reportNumber?: string): Promise<{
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
      return data;
    } catch {
      return { hasReview: false };
    }
  },
  async requestReverification(
    patientIdentifier: string,
    patientNotes: string,
    reportNumber?: string
  ): Promise<{ status: string; message?: string }> {
    const { data } = await apiClient.post<any>(
      `/api/v1/patients/${encodeURIComponent(patientIdentifier)}/reverify`,
      {
        patientNotes,
        ...(reportNumber ? { reportNumber } : {}),
      }
    );
    return data;
  },
  async getMyReferrals(): Promise<PatientReferral[]> {
    try {
      const { data } = await apiClient.get<{ success?: boolean; referrals?: PatientReferral[] }>('/api/v1/screenings/referrals');
      return Array.isArray(data?.referrals) ? data.referrals : [];
    } catch {
      return [];
    }
  },
};
