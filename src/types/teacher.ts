/**
 * Teacher ID Cards, Personal Passes, Attendance & Meal Management System Types
 * Event: Police Lines School & College, Faridpur – Grand Reunion 2027
 * Architecture: Cloud-Only (Supabase PostgreSQL + Private Storage), Real-Time
 */

export type TeacherPassStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'ACTIVE'
  | 'INACTIVE'
  | 'SUSPENDED'
  | 'REVOKED'
  | 'DELETED';

export type TeacherInventoryTxType =
  | 'OPENING'
  | 'ADDITIONAL'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'DISTRIBUTED'
  | 'WASTAGE'
  | 'OTHER_DISTRIBUTION'
  | 'ADJUSTMENT'
  | 'REVERSAL';

export interface TeacherPhotoTransform {
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
}

export interface TeacherRecord {
  id: string;
  teacherCode: string;
  fullName: string;
  normalizedName?: string;
  designation?: string | null;
  department?: string | null;
  category?: string | null;
  mobileNumber?: string | null;
  bloodGroup?: string | null;
  notes?: string | null;
  currentPhotoPath?: string | null;
  photoTransform: TeacherPhotoTransform;
  signedPhotoUrl?: string | null; // Short-lived cloud signed URL (in-memory only)
  isDeleted: boolean;
  deletedAt?: string | null;
  deletedBy?: string | null;
  deletionReason?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface TeacherPassRecord {
  id: string;
  teacherId: string;
  passId: string; // e.g. TCH-2027-0001
  token: string;
  qrPayload: string;
  status: TeacherPassStatus;
  isCurrent: boolean;
  templateId?: string | null;
  replacedPassId?: string | null;
  reissueReason?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  revokedBy?: string | null;
  revokedAt?: string | null;
  revocationReason?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface TeacherAttendanceRecord {
  id: string;
  teacherId: string;
  passId: string;
  gateId: string;
  operatorId: string;
  operatorName: string;
  verificationMethod: 'QR_SCAN' | 'MANUAL';
  status: 'CHECKED_IN' | 'REVERSED';
  reason?: string | null;
  reversedBy?: string | null;
  reversedAt?: string | null;
  reversalReason?: string | null;
  checkedInAt: string;
}

export interface TeacherMealSession {
  sessionKey: string;
  displayNameEn: string;
  displayNameBn: string;
  isEnabled: boolean;
  isCustom: boolean;
  startTime?: string | null;
  endTime?: string | null;
  requireEntryBeforeMeal: boolean;
  defaultEligible: boolean;
  openingStock: number;
  lowStockThreshold: number;
  sortOrder: number;
  updatedAt?: string;
}

export interface TeacherMealEntitlement {
  id: string;
  teacherId: string;
  sessionKey: string;
  isEligible: boolean;
  updatedBy?: string | null;
  updatedAt?: string;
}

export interface TeacherMealRedemption {
  id: string;
  teacherId: string;
  sessionKey: string;
  passId: string;
  counterId: string;
  operatorId: string;
  operatorName: string;
  verificationMethod: 'QR_SCAN' | 'MANUAL';
  status: 'COLLECTED' | 'REVERSED';
  reason?: string | null;
  reversedBy?: string | null;
  reversedAt?: string | null;
  reversalReason?: string | null;
  collectedAt: string;
}

export interface TeacherInventoryTx {
  id: string;
  sessionKey: string;
  txType: TeacherInventoryTxType;
  quantity: number;
  referenceId?: string | null;
  reason: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export interface TeacherCardTemplateConfig {
  theme?: 'gold' | 'navy' | 'emerald' | 'maroon' | 'custom';
  primaryColor?: string;
  accentColor?: string;
  badgeBg?: string;
  badgeText?: string;
  paperTop?: string;
  paperBottom?: string;
  showCategory?: boolean;
  showBloodGroup?: boolean;
  showMobile?: boolean;
  showDepartment?: boolean;
  showDesignation?: boolean;
  showVerticalLabel?: boolean;
  verticalLabel?: string;
  badgeLabel?: string;
  fontFamily?: string;
  nameFontSize?: number;
  qrSize?: number;
  qrOffsetX?: number;
  qrOffsetY?: number;
  photoWidth?: number;
  photoHeight?: number;
  photoRadius?: number;
  photoOffsetX?: number;
  photoOffsetY?: number;
  backgroundImageUrl?: string | null;
  borderWidth?: number;
  footerText?: string;
}

export interface TeacherCardBackConfig {
  title?: string;
  subtitle?: string;
  eventTitle?: string;
  instructions?: string[];
  footer?: string;
  showSignature?: boolean;
  signatureLabel?: string;
  emergencyPhone?: string;
}

export interface TeacherCardTemplate {
  id: string;
  name: string;
  description?: string | null;
  orientation: 'portrait' | 'landscape';
  widthMm: number;
  heightMm: number;
  configJson: TeacherCardTemplateConfig;
  backConfigJson: TeacherCardBackConfig;
  version: number;
  parentTemplateId?: string | null;
  isDefault: boolean;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface TeacherCardCustomization {
  id: string;
  teacherId: string;
  templateId?: string | null;
  overrideJson: Partial<TeacherCardTemplateConfig>;
  updatedBy?: string | null;
  updatedAt?: string;
}

export interface TeacherImportBatch {
  id: string;
  sourceType: 'CSV' | 'EXCEL' | 'WORD' | 'PASTE' | 'MANUAL';
  fileName?: string | null;
  totalRows: number;
  importedCount: number;
  duplicateCount: number;
  failedCount: number;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  createdBy?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface TeacherScanLog {
  id: string;
  teacherId?: string | null;
  passId?: string | null;
  activityType: string;
  resultCode: string;
  isSuccess: boolean;
  message?: string | null;
  gateOrCounter?: string | null;
  operatorId?: string | null;
  operatorName?: string | null;
  verificationMethod?: string | null;
  createdAt: string;
}

export interface TeacherAuditLog {
  id: string;
  actionType: string;
  actorId: string;
  actorName: string;
  teacherId?: string | null;
  passId?: string | null;
  previousValues?: Record<string, any> | null;
  updatedValues?: Record<string, any> | null;
  reason?: string | null;
  referenceId?: string | null;
  createdAt: string;
}

export interface TeacherEnrichedRow {
  teacher: TeacherRecord;
  pass: TeacherPassRecord | null;
  allPasses: TeacherPassRecord[];
  attendance: TeacherAttendanceRecord | null;
  mealEntitlements: Record<string, boolean>;
  mealRedemptions: Record<string, TeacherMealRedemption | null>;
  customization?: TeacherCardCustomization | null;
}

export interface TeacherImportCandidate {
  tempId: string;
  rowNumber: number;
  fullName: string;
  designation?: string;
  department?: string;
  category?: string;
  mobileNumber?: string;
  bloodGroup?: string;
  notes?: string;
  validationStatus: 'VALID' | 'DUPLICATE' | 'INVALID';
  duplicateMatch?: {
    teacherId: string;
    fullName: string;
    passId?: string;
    reason: string;
  };
  duplicateAction?: 'SKIP' | 'UPDATE' | 'CREATE_SEPARATE';
  errorMessage?: string;
}

export interface TeacherInventorySummary {
  sessionKey: string;
  displayNameEn: string;
  displayNameBn: string;
  isEnabled: boolean;
  openingStock: number;
  additionalStock: number;
  transfersIn: number;
  transfersOut: number;
  distributed: number;
  wastage: number;
  otherDistribution: number;
  adjustments: number;
  reversals: number;
  remainingInventory: number;
  eligibleTotal: number;
  eligibleRemaining: number;
  presentNotServed: number;
  shortageOrSurplus: number;
  lowStockThreshold: number;
  isLowStock: boolean;
}

export interface TeacherSettingsMap {
  approval_mode_enabled: boolean;
  inventory_mode: 'independent' | 'shared';
  timezone: string;
  serial_prefix: string;
  event_title: string;
  authorized_signature_label: string;
  categories: string[];
  designations: string[];
  table_columns: string[];
}

export type TeacherModuleSection =
  | 'overview'
  | 'add'
  | 'manage'
  | 'designer'
  | 'attendance'
  | 'meals'
  | 'inventory'
  | 'activity'
  | 'reports'
  | 'download'
  | 'deleted'
  | 'audit'
  | 'settings';
