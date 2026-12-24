/**
 * PLSCF-2027 — Smart Year-wise ID Card Management & Unified PDF Export Types
 */

import { StudentIdCardStatus } from './idcard';

export type UnifiedCardCategory = 'alumni' | 'current' | 'guardian';

export type MeasurementUnit = 'mm' | 'in';

export type CardFormatPresetKey = 'CR80' | 'OFFICIAL_60X90' | 'A5' | 'A4' | 'CUSTOM';

export type PaperSizeKey = 'A4' | 'A5' | 'LETTER' | 'CUSTOM';

export type PdfLayoutMode = 'individual_page' | 'print_sheet';

export type CardSideLayout = 'front_only' | 'front_and_back';

export type PdfQualityPreset = 'high' | 'standard' | 'compact';

export type PageOrientation = 'portrait' | 'landscape';

export interface UnifiedExportSettings {
  cardFormat: CardFormatPresetKey;
  cardWidth: number;
  cardHeight: number;
  unit: MeasurementUnit;
  cardOrientation: PageOrientation;
  layoutMode: PdfLayoutMode;
  sideLayout: CardSideLayout;
  paperSize: PaperSizeKey;
  paperWidth: number; // used when paperSize === 'CUSTOM' (in active unit or mm)
  paperHeight: number;
  paperOrientation: PageOrientation;
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  gapXMm: number;
  gapYMm: number;
  cardsPerPage: number; // 0 = auto-fit max grid for paper size
  showCropMarks: boolean;
  showSheetHeader: boolean;
  quality: PdfQualityPreset;
}

export interface UnifiedExportPreset {
  id: string;
  name: string;
  description: string;
  isDefault?: boolean;
  isBuiltIn?: boolean;
  settings: UnifiedExportSettings;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UnifiedExportPersistedConfig {
  activePresetId: string;
  lastUsedSettings: UnifiedExportSettings;
  presets: UnifiedExportPreset[];
  updatedBy?: string;
  updatedAt?: string;
}

export interface UnifiedExportCardItem {
  uniqueKey: string; // e.g. "student:PLSCF-2027-F1001" or "guardian:G-1"
  cardCategory: UnifiedCardCategory;
  eventYear: number;
  registrationId: string; // Canonical ID printed on card (Student/Alumni ID or Guardian ID)
  linkedStudentId?: string; // For guardians: parent student's registrationId
  participantName: string;
  batchLabel: string;
  passingYear?: string;
  lastClassAttended?: string;
  currentClass?: string;
  contactNumber: string;
  gender?: 'male' | 'female';
  photoUrl: string;
  hasPhoto: boolean;
  qrToken: string;
  verificationUrl: string;
  cardSerialRaw: number | string | null | undefined;
  cardSerialNumeric: number | null;
  cardSerialFormatted: string; // Zero-padded 5 digits (e.g. "00450") or ""
  cardStatus: StudentIdCardStatus;
  reviewReason?: string;
  isPaidAndApproved: boolean;
}

export type ValidationIssueSeverity = 'error' | 'warning';

export type ValidationIssueCode =
  | 'MISSING_SERIAL'
  | 'DUPLICATE_SERIAL'
  | 'MISSING_PHOTO'
  | 'INVALID_QR'
  | 'MISSING_PARTICIPANT_DATA'
  | 'INVALID_GUARDIAN_LINK'
  | 'FLAGGED_CARD';

export interface UnifiedCardValidationIssue {
  cardKey: string;
  registrationId: string;
  participantName: string;
  cardCategory: UnifiedCardCategory;
  eventYear: number;
  cardSerialFormatted: string;
  code: ValidationIssueCode;
  severity: ValidationIssueSeverity;
  message: string;
}

export interface UnifiedExportValidationSummary {
  totalSelected: number;
  readyToExport: number;
  missingInfoCount: number;
  duplicateSerialCount: number;
  missingSerialCount: number;
  failedOrFlaggedCount: number;
  duplicateSerials: Array<{ serialFormatted: string; cardKeys: string[]; registrationIds: string[] }>;
  issues: UnifiedCardValidationIssue[];
  problematicCardKeys: Set<string>;
  canExportCleanly: boolean;
}

export interface YearWiseSummary {
  year: number;
  totalEligibleRegistrants: number;
  totalCards: number;
  alumniCards: number;
  currentStudentCards: number;
  guardianCards: number;
  generatedCards: number;
  pendingCards: number;
  failedOrIncompleteCards: number;
  minSerial: string | null;
  maxSerial: string | null;
}

export interface GlobalIdCardDashboardMetrics {
  totalEligibleRegistrants: number;
  totalIdCards: number;
  generatedCards: number;
  pendingCards: number;
  failedOrIncompleteCards: number;
  availableYears: number[];
}

export type UnifiedExportProgressPhase =
  | 'preparing'
  | 'validating'
  | 'generating'
  | 'merging'
  | 'verifying'
  | 'ready'
  | 'error'
  | 'cancelled';

export interface UnifiedExportProgress {
  phase: UnifiedExportProgressPhase;
  message: string;
  processed: number;
  total: number;
  percent: number;
  currentPage?: number;
  expectedPages?: number;
}

export interface UnifiedPdfExportResult {
  success: boolean;
  cancelled?: boolean;
  blob?: Blob;
  filename: string;
  totalCardsExported: number;
  totalPages: number;
  expectedPages: number;
  serialRange: string;
  durationMs: number;
  error?: string;
}

export interface UnifiedExportHistoryEntry {
  id: string;
  exportedBy: string;
  userRole: string;
  timestamp: string;
  selectedYears: string;
  selectedCategories: string;
  cardCount: number;
  serialRange: string;
  cardSizeLabel: string;
  pdfLayout: string;
  presetName?: string;
  status: 'SUCCESS' | 'FAILED';
  failureDetails?: string;
}
