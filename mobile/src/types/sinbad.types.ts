export type SiteValue = 'forefoot' | 'midfoot' | 'none';
export type IschemiaValue = 'normal_pulse' | 'reduced_or_absent';
export type NeuropathyValue = 'protective_sensation_intact' | 'loss_of_sensation';
export type InfectionValue = 'none' | 'present';
export type AreaValue = 'less_than_1cm' | 'greater_or_equal_1cm';
export type DepthValue = 'superficial' | 'deep_ulcer_or_bone';

export interface SinbadClinicalData {
  site: SiteValue;
  ischemia: IschemiaValue;
  neuropathy: NeuropathyValue;
  bacterialInfection: InfectionValue;
  area: AreaValue;
  depth: DepthValue;
  has_infection?: boolean;
  has_neuropathy?: boolean;
  locationLabel?: string;
  symptomFlags?: Record<string, boolean>;
  consentAccepted?: boolean;
  consentVersion?: string;
}

export type TriageCategory = 'LOW_CONCERN' | 'ATTENTION_RECOMMENDED' | 'URGENT_ATTENTION';

export interface CropData {
  x: number;
  y: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface ClinicalRequest {
  patientIdentifier: string;
  image: { uri: string; type: string; name: string };
  clinicalData: SinbadClinicalData;
  cropData?: CropData;
  latitude?: number;
  longitude?: number;
  idempotencyKey?: string;
  onUploadProgress?: (pct: number) => void;
}

export interface UserProfileContract {
  name: string;
  age: string;
  gender: string;
  dateOfBirth: string;
  heightCm: string;
  weightKg: string;
  bloodGroup: string;
  diabetesType: string;
  diabetesDurationYears: string;
  hba1c?: string;
  previousUlcer: boolean;
  symptoms: string;
  allergies: string;
  phone: string;
  emergencyContact: string;
}

export interface ScreeningBreakdown {
  totalScore: number;
  maxPossibleScore: number;
  category: TriageCategory;
  siteScore: number;
  ischemiaScore: number;
  neuropathyScore: number;
  infectionScore: number;
  areaScore: number;
  depthScore: number;
}

export interface ScreeningDiagnostics {
  task1Classification: string;
  convnextConfidence: number;
  ulcerProbabilityPercent?: number;
  infectionRiskPercent: number;
  biofilmSignalPercent?: number;
  clinicalInfectionReported?: boolean;
  calculatedAreaCm2: number;
  majorAxisCm?: number;
  minorAxisCm?: number;
  arucoDetected: boolean;
  areaIsUncalibrated?: boolean;
  depthIsHeuristic?: boolean;
  depthVisualAlert?: boolean;
  doctorClearedUlcer?: boolean;
  doctorConfirmedUlcerOverride?: boolean;
  doctorOverrideSummary?: string;
  pixelsPerCm: number;
  coveragePercentage: number;
  woundDetected: boolean;
  tissueBreakdown: { granulation: number; slough: number; necrotic: number };
  maskImageBase64: string;
  croppedImageBase64?: string;
  croppedMaskBase64?: string;
  woundRoi?: {
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    has_focused_roi?: boolean;
  };
  volumetric?: {
    max_depth_mm?: number;
    mean_depth_mm?: number;
    wound_volume_cm3?: number;
    depth_classification?: string;
    depth_map_base64?: string;
    mesh_3d?: Record<string, any>;
  };
  modelWarnings?: string[];
}

export interface ScreeningProtocol {
  recommendation: string;
  actionDeadline: string;
  doctorFeedback: string;
  medications: string[];
}

export interface SinbadResponse {
  assessmentId: string;
  reportNumber?: string;
  triageCategory: TriageCategory;
  riskLevel?: 'Low Risk' | 'Moderate Risk' | 'High Risk';
  severityTier?: string;
  sinbadBreakdown: ScreeningBreakdown;
  findings: string[];
  recommendedActions: string[];
  requiresSpecialistEscalation: boolean;
  generatedAt: string;
  profile?: UserProfileContract;
  aiDiagnostics?: ScreeningDiagnostics;
  clinicalProtocol?: ScreeningProtocol;
  pdfUrl?: string;
}
