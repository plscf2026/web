export type SouvenirContributorType =
  | 'current_student'
  | 'alumni'
  | 'current_teacher'
  | 'former_teacher'
  | 'guardian'
  | 'other';

export type SouvenirModerationStatus =
  | 'pending'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'correction_requested'
  | 'archived';

export type SouvenirPublicationStatus =
  | 'unpublished'
  | 'waiting_for_publication'
  | 'draft'
  | 'published'
  | 'withdrawn';

export type SouvenirAttachmentRole =
  | 'author_photo'
  | 'supporting_image'
  | 'inline_image'
  | 'audio'
  | 'document'
  | 'print_original';

export type SouvenirCompressionStatus =
  | 'pending'
  | 'compressed'
  | 'already_optimized'
  | 'original_retained'
  | 'failed';

export type SouvenirPageTemplate =
  | 'classic_list'
  | 'featured_spread'
  | 'photo_showcase'
  | 'poem_columns'
  | 'single_article'
  | 'featured_story'
  | 'classic_multi_story'
  | 'double_page_spread'
  | 'full_page_photography'
  | 'photo_collage'
  | 'quote_page'
  | 'chapter_divider'
  | 'historical_timeline'
  | 'poetry_layout'
  | 'then_and_now'
  | 'teachers_message'
  | 'alumni_memory'
  | 'batch_divider'
  | 'class_reunion_gallery'
  | 'school_heritage'
  | 'event_highlights'
  | 'editorial_interview'
  | 'minimalist_story'
  | 'mixed_editorial_grid'
  | 'closing_tribute';

export type SouvenirVisualTheme =
  | 'heritage_ivory'
  | 'warm_parchment'
  | 'walnut_classic'
  | 'burnished_gold'
  | 'archival_sepia'
  | 'sage_courtyard'
  | 'midnight_ink';

export interface SouvenirChapterModel {
  id: string;
  editionId: string;
  slug: string;
  titleBn: string;
  titleEn: string;
  subtitleBn: string;
  subtitleEn: string;
  introTextBn: string;
  introTextEn: string;
  coverImageUrl: string;
  visualTheme: SouvenirVisualTheme;
  displayOrder: number;
  isVisible: boolean;
}

export interface SouvenirBookPresentationConfig {
  coverTitleBn: string;
  coverTitleEn: string;
  coverSubtitleBn: string;
  coverSubtitleEn: string;
  reunionYear: string;
  emblemBadgeText: string;
  mottoBn: string;
  mottoEn: string;
  desktopArtworkUrl?: string;
  mobileArtworkUrl?: string;
  schoolLogoUrl?: string;
  schoolPhotoUrl?: string;
  anniversaryTitleBn?: string;
  anniversaryTitleEn?: string;
  anniversaryEstEn?: string;
  welcomeHeadingBn: string;
  welcomeHeadingEn: string;
  welcomeMessageBn: string;
  welcomeMessageEn: string;
  editorialNoteHeadingBn: string;
  editorialNoteHeadingEn: string;
  editorialNoteAuthorBn: string;
  editorialNoteAuthorEn: string;
  editorialNoteBodyBn: string;
  editorialNoteBodyEn: string;
}

export interface SouvenirCoverSnapshot {
  id: string;
  label: string;
  savedAt: string;
  savedByName: string;
  config: SouvenirBookPresentationConfig;
}

export interface SouvenirPageAssignmentMeta {
  pageId: string;
  submissionId: string;
  positionRank: number;
  partIndex: number;
  partTotal: number;
  charOffsetStart: number;
  charOffsetEnd?: number | null;
  isFeaturedOnPage: boolean;
}

export interface SouvenirLayoutRevision {
  id: string;
  editionId: string;
  revisionNumber: number;
  mode: 'auto' | 'manual' | 'hybrid' | 'publish' | 'restore';
  note: string;
  createdByName: string;
  createdAt: string;
}

export interface SouvenirTocEntry {
  id: string;
  trackingId: string;
  title: string;
  contributorName: string;
  contributorType: SouvenirContributorType;
  sscBatch: string;
  categoryId: string;
  assignedPageId?: string | null;
  isFeatured: boolean;
  hasAudio: boolean;
}

export interface SouvenirCategory {
  id: string;
  nameBn: string;
  nameEn: string;
  descriptionBn: string;
  descriptionEn: string;
  sealNumber: number;
  iconGlyph: string;
  sortOrder: number;
  isEnabled: boolean;
}

export interface SouvenirAttachment {
  id: string;
  submissionId?: string;
  revisionNumber?: number;
  attachmentRole: SouvenirAttachmentRole;
  bucketName: string;
  storagePath: string;
  thumbnailPath?: string | null;
  printOriginalPath?: string | null;
  fileName: string;
  fileExt?: string;
  mimeType: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  compressionStatus: SouvenirCompressionStatus;
  width?: number | null;
  height?: number | null;
  audioDurationSeconds?: number | null;
  displayOrder: number;
  isApproved?: boolean;
  caption?: string;
  signedUrl?: string | null;
  signedThumbnailUrl?: string | null;
}

export interface SouvenirRevision {
  id: string;
  submissionId: string;
  revisionNumber: number;
  editorRole: 'contributor' | 'super_admin' | 'system';
  editorName: string;
  title: string;
  categoryId: string;
  contributorName: string;
  contributorType: SouvenirContributorType;
  sscBatch: string;
  contentHtml: string;
  contentPlain: string;
  revisionStatus: 'pending' | 'approved' | 'rejected' | 'published' | 'superseded';
  changeSummary: string;
  createdAt: string;
}

export interface SouvenirSubmission {
  id: string;
  trackingId: string;
  contributorName: string;
  contributorType: SouvenirContributorType;
  sscBatch: string;
  mobileNumber?: string;
  email?: string;
  title: string;
  categoryId: string;
  contentHtml: string;
  contentPlain: string;
  excerpt: string;
  language: 'bn' | 'en';
  publicationConsent: boolean;
  moderationStatus: SouvenirModerationStatus;
  publicationStatus: SouvenirPublicationStatus;
  currentRevisionNumber: number;
  publishedRevisionNumber?: number | null;
  approvedContentSnapshot?: Record<string, any> | null;
  assignedPageId?: string | null;
  displayPosition: number;
  isFeatured: boolean;
  isDeleted?: boolean;
  adminNotes?: string;
  rejectionReason?: string;
  correctionMessage?: string;
  editorialNotes?: string;
  approvedByStaffId?: string | null;
  approvedByStaffName?: string;
  lastEditedByName?: string;
  assignedToStaffId?: string | null;
  reviewDeadline?: string | null;
  versionStamp?: number;
  deletedReason?: string;
  reviewedByName?: string | null;
  approvedAt?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  attachments?: SouvenirAttachment[];
  revisions?: SouvenirRevision[];
  attachmentStats?: {
    count?: number;
    hasAudio?: boolean;
    hasDocument?: boolean;
    hasImage?: boolean;
    totalCompressedBytes?: number;
    totalOriginalBytes?: number;
  };
}

export interface SouvenirEdition {
  id: string;
  slug: string;
  titleBn: string;
  titleEn: string;
  subtitleBn: string;
  subtitleEn: string;
  editionStatus: 'draft' | 'published' | 'archived';
  versionNumber: number;
  publishedAt?: string | null;
}

export type SouvenirImagePlacement =
  | 'auto'
  | 'left'
  | 'right'
  | 'top'
  | 'full_width'
  | 'essay_grid';

export type SouvenirImageSize = 'compact' | 'medium' | 'large';
export type SouvenirPageSpacing = 'compact' | 'balanced' | 'airy';
export type SouvenirTextAlignment = 'left' | 'justify' | 'center';

export interface SouvenirPageTypographyConfig {
  fontScale?: number; // 0.9 - 1.2 (comfortable reading bounds)
  lineHeight?: number; // 1.45 - 1.9
  alignment?: SouvenirTextAlignment;
  columns?: 1 | 2;
}

export interface SouvenirPageLayoutMetadata {
  isLocked?: boolean;
  manualPageBreakAfter?: boolean;
  isDedicatedPhotoPage?: boolean;
  imagePlacement?: SouvenirImagePlacement;
  imageSize?: SouvenirImageSize;
  showCaptions?: boolean;
  spacing?: SouvenirPageSpacing;
  typography?: SouvenirPageTypographyConfig;
  introTextBn?: string;
  introTextEn?: string;
  coverImageUrl?: string;
  continuationPart?: number;
  continuationTotal?: number;
  imageCaptions?: Record<string, string>;
  [key: string]: any;
}

export interface SouvenirPageModel {
  id: string;
  editionId: string;
  pageNumber: number;
  titleBn: string;
  titleEn: string;
  subtitleBn: string;
  subtitleEn: string;
  layoutTemplate: SouvenirPageTemplate;
  chapterId?: string | null;
  spreadGroupId?: string | null;
  visualTheme?: SouvenirVisualTheme;
  pageKind?: 'opening' | 'divider' | 'editorial' | 'closing';
  layoutMetadata?: SouvenirPageLayoutMetadata;
  isAutoGenerated?: boolean;
  isVisible: boolean;
  isPublished: boolean;
  displayRank: number;
}

export interface SouvenirPublicationVersion {
  id: string;
  editionId: string;
  versionNumber: number;
  versionLabel: string;
  isActivePublic: boolean;
  publishedByName: string;
  createdAt: string;
}

export interface SouvenirFeatureFlags {
  souvenir_enabled: boolean;
  public_submissions_enabled: boolean;
  public_reading_enabled: boolean;
  contributor_editing_enabled: boolean;
  show_sample_demo_when_empty: boolean;
  require_captcha_challenge: boolean;
  require_registered_mobile: boolean;
  default_page_number: number;
}

export interface SouvenirReaderSettings {
  immersive_mobile_reader: boolean;
  mobile_single_page_mode: boolean;
  adaptive_tablet_layout: boolean;
  desktop_double_page_mode: boolean;
  page_turn_animation: boolean;
  swipe_navigation: boolean;
  zoom_controls: boolean;
  minimal_reading_controls: boolean;
  continue_reading_enabled: boolean;
}

export interface SouvenirVerificationChallenge {
  question: string;
  token: string;
  issuedAtMs?: number;
  expiresAtMs?: number;
  ttlMs?: number;
}

export interface SouvenirEligibleRegistrationMatch {
  registrationId: string;
  fullName: string;
  mobileNumber: string;
  sscBatch: string;
  email: string;
  contributorType: SouvenirContributorType;
  distinctHint?: string;
}

export interface SouvenirMediaPolicy {
  image_max_dimension: number;
  image_webp_quality: number;
  thumbnail_dimension: number;
  retain_print_quality_originals: boolean;
  retain_raw_originals: boolean;
  max_image_size_mb: number;
  max_supporting_images: number;
  audio_speech_bitrate_kbps: number;
  audio_general_bitrate_kbps: number;
  max_audio_duration_seconds: number;
  max_audio_size_mb: number;
  max_document_size_mb: number;
  storage_budget_mb: number;
}

export interface SouvenirDashboardStats {
  totalSubmissions: number;
  newSubmissions: number;
  pendingSubmissions: number;
  underReviewSubmissions?: number;
  approvedSubmissions: number;
  waitingForPublication?: number;
  publishedSubmissions: number;
  rejectedSubmissions: number;
  correctionRequested: number;
  archivedSubmissions: number;
  deletedSubmissions: number;
  todaySubmissions: number;
  unassignedSubmissions: number;
  activeTeacherStaff?: number;
  activeStudentStaff?: number;
  totalStaffAccounts?: number;
  unreadNotifications?: number;
  totalPages: number;
  totalFiles: number;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  failedAttachments: number;
  failedJobs: number;
}

export type SouvenirStaffClassification = 'teacher' | 'student';
export type SouvenirStaffStatus = 'active' | 'inactive' | 'suspended';

export interface SouvenirRolePreset {
  id: string;
  titleBn: string;
  titleEn: string;
  descriptionBn: string;
  descriptionEn: string;
  classification: 'teacher' | 'student' | 'both';
  sortOrder: number;
}

export interface SouvenirPermissionDef {
  key: string;
  labelBn: string;
  labelEn: string;
  descriptionBn: string;
  descriptionEn: string;
  sortOrder: number;
}

export interface SouvenirStaffMember {
  id: string;
  staffCode: string;
  authUserId?: string;
  fullName: string;
  loginId: string;
  displayEmail: string;
  mobileNumber: string;
  designation: string;
  classification: SouvenirStaffClassification;
  roleId: string;
  roleTitleBn: string;
  roleTitleEn: string;
  status: SouvenirStaffStatus;
  mustChangePassword: boolean;
  expiresAt?: string | null;
  lastLoginAt?: string | null;
  lastActivityAt?: string | null;
  createdAt: string;
  permissions: string[];
  reviewedCount?: number;
  editedCount?: number;
  approvedCount?: number;
  rejectedCount?: number;
}

export interface SouvenirStaffDashboardStats {
  totalAccessible: number;
  pendingReview: number;
  approvedWaitingCount: number;
  rejectedCount: number;
  correctionRequested: number;
  todaySubmissions: number;
  assignedToMe: number;
  reviewedByMe: number;
  approvedByMe: number;
  rejectedByMe: number;
  unreadNotifications: number;
}

export interface SouvenirStaffActivityItem {
  id: string;
  staffId?: string | null;
  staffName: string;
  classification: string;
  designation: string;
  action: string;
  submissionId?: string | null;
  trackingId: string;
  revisionId?: string | null;
  previousState?: Record<string, any> | null;
  newState?: Record<string, any> | null;
  notes: string;
  createdAt: string;
}

export interface SouvenirNotificationItem {
  id: string;
  eventType: string;
  titleBn: string;
  titleEn: string;
  messageBn: string;
  messageEn: string;
  submissionId?: string | null;
  trackingId: string;
  isRead: boolean;
  createdByName: string;
  createdAt: string;
}

export interface SouvenirWaitingQueueItem {
  id: string;
  trackingId: string;
  contributorName: string;
  contributorType: SouvenirContributorType;
  sscBatch: string;
  title: string;
  categoryId: string;
  moderationStatus: SouvenirModerationStatus;
  publicationStatus: SouvenirPublicationStatus;
  approvedByStaffId?: string | null;
  approvedByStaffName: string;
  approvedAt?: string | null;
  lastEditedByName: string;
  assignedPageId?: string | null;
  displayPosition: number;
  currentRevisionNumber: number;
  publishedRevisionNumber?: number | null;
  createdAt: string;
}

export interface SouvenirAuditLog {
  id: string;
  actorType: 'super_admin' | 'contributor' | 'system';
  actorId?: string | null;
  actorName: string;
  action: string;
  resourceType: string;
  resourceId: string;
  previousState?: Record<string, any> | null;
  newState?: Record<string, any> | null;
  reason?: string;
  createdAt: string;
}

export interface SouvenirStorageAudit {
  totalFiles: number;
  totalBytes: number;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  bucketBreakdown: Record<string, { files: number; bytes: number }>;
  largestFiles: Array<{
    id: string;
    file_name: string;
    bucket_name: string;
    storage_path: string;
    original_size_bytes: number;
    compressed_size_bytes: number;
    compression_status: string;
  }>;
  orphans: Array<{ bucket: string; path: string; sizeBytes: number; createdAt: string }>;
  failedJobs: any[];
  recentJobs: any[];
}

export const DEFAULT_SOUVENIR_FEATURE_FLAGS: SouvenirFeatureFlags = {
  souvenir_enabled: true,
  public_submissions_enabled: true,
  public_reading_enabled: true,
  contributor_editing_enabled: true,
  show_sample_demo_when_empty: true,
  require_captcha_challenge: false,
  require_registered_mobile: false,
  default_page_number: 2,
};

export const DEFAULT_SOUVENIR_READER_SETTINGS: SouvenirReaderSettings = {
  immersive_mobile_reader: true,
  mobile_single_page_mode: true,
  adaptive_tablet_layout: true,
  desktop_double_page_mode: true,
  page_turn_animation: true,
  swipe_navigation: true,
  zoom_controls: true,
  minimal_reading_controls: true,
  continue_reading_enabled: true,
};

export const DEFAULT_SOUVENIR_MEDIA_POLICY: SouvenirMediaPolicy = {
  image_max_dimension: 1920,
  image_webp_quality: 82,
  thumbnail_dimension: 400,
  retain_print_quality_originals: false,
  retain_raw_originals: false,
  max_image_size_mb: 15,
  max_supporting_images: 5,
  audio_speech_bitrate_kbps: 64,
  audio_general_bitrate_kbps: 128,
  max_audio_duration_seconds: 180,
  max_audio_size_mb: 25,
  max_document_size_mb: 20,
  storage_budget_mb: 400,
};
