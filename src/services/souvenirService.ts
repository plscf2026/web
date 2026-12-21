import { supabase } from './supabase';
import { validateAndCompressImage } from '../utils/souvenirMedia';
import {
  SouvenirAttachment,
  SouvenirAuditLog,
  SouvenirBookPresentationConfig,
  SouvenirCategory,
  SouvenirChapterModel,
  SouvenirContributorType,
  SouvenirCoverSnapshot,
  SouvenirDashboardStats,
  SouvenirEdition,
  SouvenirEligibleRegistrationMatch,
  SouvenirFeatureFlags,
  SouvenirLayoutRevision,
  SouvenirMediaPolicy,
  SouvenirNotificationItem,
  SouvenirPageAssignmentMeta,
  SouvenirPageModel,
  SouvenirPageTemplate,
  SouvenirPermissionDef,
  SouvenirPublicationVersion,
  SouvenirReaderSettings,
  SouvenirRevision,
  SouvenirRolePreset,
  SouvenirStaffActivityItem,
  SouvenirStaffClassification,
  SouvenirStaffDashboardStats,
  SouvenirStaffMember,
  SouvenirStaffStatus,
  SouvenirStorageAudit,
  SouvenirSubmission,
  SouvenirTocEntry,
  SouvenirVerificationChallenge,
  SouvenirVisualTheme,
  SouvenirWaitingQueueItem,
  DEFAULT_SOUVENIR_FEATURE_FLAGS,
  DEFAULT_SOUVENIR_MEDIA_POLICY,
  DEFAULT_SOUVENIR_READER_SETTINGS,
} from '../types/souvenir';

async function invokeSouvenirEdge(action: string, payload: Record<string, any> = {}): Promise<any> {
  const { data, error } = await supabase.functions.invoke('souvenir-api', {
    body: { action, ...payload },
  });
  if (error) {
    let msg = error.message || 'Souvenir service error';
    try {
      const ctx = (error as any).context;
      if (ctx && typeof ctx.json === 'function') {
        const body = await ctx.json();
        if (body?.error) msg = body.error;
      }
    } catch {
      // ignore parse fallback
    }
    throw new Error(msg);
  }
  if (data && data.error) {
    throw new Error(data.error);
  }
  return data;
}

export interface PublicSouvenirConfig {
  featureFlags: SouvenirFeatureFlags;
  mediaPolicy: SouvenirMediaPolicy;
  bookConfig?: SouvenirBookPresentationConfig | null;
  readerSettings?: SouvenirReaderSettings;
  categories: SouvenirCategory[];
  captcha: SouvenirVerificationChallenge | null;
}

export interface RegistrationLookupResult {
  found: boolean;
  normalizedMobile: string;
  count: number;
  matches: SouvenirEligibleRegistrationMatch[];
}

export interface PublicSouvenirCatalogResponse {
  enabled: boolean;
  edition: SouvenirEdition | null;
  bookConfig: SouvenirBookPresentationConfig | null;
  chapters: SouvenirChapterModel[];
  pages: SouvenirPageModel[];
  pageAssignments: SouvenirPageAssignmentMeta[];
  items: SouvenirSubmission[];
  total: number;
}

export interface SubmitContributionInput {
  contributorName: string;
  contributorType: SouvenirContributorType;
  sscBatch: string;
  mobileNumber: string;
  email?: string;
  title: string;
  categoryId: string;
  contentHtml: string;
  contentPlain: string;
  language: 'bn' | 'en';
  publicationConsent: boolean;
  attachments: Array<Omit<SouvenirAttachment, 'id' | 'signedUrl' | 'signedThumbnailUrl'>>;
  captchaAnswer: string;
  captchaToken: string;
  registrationId?: string | null;
  clientSubmissionId?: string | null;
}

export interface AdminListFilters {
  page?: number;
  pageSize?: number;
  search?: string;
  moderationStatus?: string;
  publicationStatus?: string;
  contributorType?: string;
  batch?: string;
  categoryId?: string;
  pageId?: string;
  unassignedOnly?: boolean;
  featuredOnly?: boolean;
  hasAudio?: boolean | null;
  attachmentRole?: string;
  dateFrom?: string;
  dateTo?: string;
  approvalFrom?: string;
  approvalTo?: string;
  includeDeleted?: boolean;
  sortBy?: 'created_desc' | 'created_asc' | 'batch_desc' | 'batch_asc' | 'title_asc' | 'position_asc';
}

function sanitizeFileSegment(name: string): string {
  return (name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
}

function randomPathId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function resolvePublicSignedAttachments(
  items: SouvenirSubmission[]
): Promise<SouvenirSubmission[]> {
  const tasks: Promise<void>[] = [];
  for (const sub of items) {
    for (const att of sub.attachments || []) {
      if (att.storagePath && att.bucketName) {
        tasks.push(
          supabase.storage
            .from(att.bucketName)
            .createSignedUrl(att.storagePath, 600)
            .then(({ data }) => {
              att.signedUrl = data?.signedUrl || null;
            })
            .catch(() => undefined)
        );
      }
      if (att.thumbnailPath) {
        tasks.push(
          supabase.storage
            .from('souvenir-thumbnails')
            .createSignedUrl(att.thumbnailPath, 600)
            .then(({ data }) => {
              att.signedThumbnailUrl = data?.signedUrl || null;
            })
            .catch(() => undefined)
        );
      }
    }
  }
  await Promise.all(tasks);
  return items;
}

function mapCategoryRow(row: any): SouvenirCategory {
  return {
    id: String(row.id),
    nameBn: String(row.name_bn ?? row.nameBn ?? ''),
    nameEn: String(row.name_en ?? row.nameEn ?? ''),
    descriptionBn: String(row.description_bn ?? row.descriptionBn ?? ''),
    descriptionEn: String(row.description_en ?? row.descriptionEn ?? ''),
    sealNumber: Number(row.seal_number ?? row.sealNumber ?? 1),
    iconGlyph: String(row.icon_glyph ?? row.iconGlyph ?? '✦'),
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0),
    isEnabled: row.is_enabled ?? row.isEnabled ?? true,
  };
}

function mapChapterRow(row: any): SouvenirChapterModel {
  return {
    id: String(row.id),
    editionId: String(row.edition_id ?? row.editionId ?? ''),
    slug: String(row.slug ?? ''),
    titleBn: String(row.title_bn ?? row.titleBn ?? ''),
    titleEn: String(row.title_en ?? row.titleEn ?? ''),
    subtitleBn: String(row.subtitle_bn ?? row.subtitleBn ?? ''),
    subtitleEn: String(row.subtitle_en ?? row.subtitleEn ?? ''),
    introTextBn: String(row.intro_text_bn ?? row.introTextBn ?? ''),
    introTextEn: String(row.intro_text_en ?? row.introTextEn ?? ''),
    coverImageUrl: String(row.cover_image_url ?? row.coverImageUrl ?? ''),
    visualTheme: (row.visual_theme ?? row.visualTheme ?? 'heritage_ivory') as SouvenirVisualTheme,
    displayOrder: Number(row.display_order ?? row.displayOrder ?? 1),
    isVisible: Boolean(row.is_visible ?? row.isVisible ?? true),
  };
}

function mapPageRow(row: any): SouvenirPageModel {
  return {
    id: String(row.id),
    editionId: String(row.edition_id ?? row.editionId ?? ''),
    pageNumber: Number(row.page_number ?? row.pageNumber ?? 1),
    titleBn: String(row.title_bn ?? row.titleBn ?? ''),
    titleEn: String(row.title_en ?? row.titleEn ?? ''),
    subtitleBn: String(row.subtitle_bn ?? row.subtitleBn ?? ''),
    subtitleEn: String(row.subtitle_en ?? row.subtitleEn ?? ''),
    layoutTemplate: (row.layout_template ?? row.layoutTemplate ?? 'classic_list') as SouvenirPageTemplate,
    chapterId: row.chapter_id ?? row.chapterId ?? null,
    spreadGroupId: row.spread_group_id ?? row.spreadGroupId ?? null,
    visualTheme: (row.visual_theme ?? row.visualTheme ?? 'heritage_ivory') as SouvenirVisualTheme,
    pageKind: (row.page_kind ?? row.pageKind ?? 'editorial') as any,
    layoutMetadata: row.layout_metadata ?? row.layoutMetadata ?? {},
    isAutoGenerated: Boolean(row.is_auto_generated ?? row.isAutoGenerated ?? false),
    isVisible: Boolean(row.is_visible ?? row.isVisible ?? true),
    isPublished: Boolean(row.is_published ?? row.isPublished ?? false),
    displayRank: Number(row.display_rank ?? row.displayRank ?? 1000),
  };
}

function mapSubmissionRow(row: any): SouvenirSubmission {
  return {
    id: String(row.id),
    trackingId: String(row.tracking_id ?? row.trackingId ?? ''),
    contributorName: String(row.contributor_name ?? row.contributorName ?? ''),
    contributorType: (row.contributor_type ?? row.contributorType ?? 'other') as SouvenirContributorType,
    sscBatch: String(row.ssc_batch ?? row.sscBatch ?? ''),
    mobileNumber: row.mobile_number ?? row.mobileNumber ?? '',
    email: row.email ?? '',
    title: String(row.title ?? ''),
    categoryId: String(row.category_id ?? row.categoryId ?? 'other'),
    contentHtml: String(row.content_html ?? row.contentHtml ?? ''),
    contentPlain: String(row.content_plain ?? row.contentPlain ?? ''),
    excerpt: String(row.excerpt ?? ''),
    language: row.language === 'en' ? 'en' : 'bn',
    publicationConsent: Boolean(row.publication_consent ?? row.publicationConsent ?? true),
    moderationStatus: (row.moderation_status ?? row.moderationStatus ?? 'pending') as SouvenirSubmission['moderationStatus'],
    publicationStatus: (row.publication_status ?? row.publicationStatus ?? 'unpublished') as SouvenirSubmission['publicationStatus'],
    currentRevisionNumber: Number(row.current_revision_number ?? row.currentRevisionNumber ?? 1),
    publishedRevisionNumber: row.published_revision_number ?? row.publishedRevisionNumber ?? null,
    approvedContentSnapshot: row.approved_content_snapshot ?? row.approvedContentSnapshot ?? null,
    assignedPageId: row.assigned_page_id ?? row.assignedPageId ?? null,
    displayPosition: Number(row.display_position ?? row.displayPosition ?? 0),
    isFeatured: Boolean(row.is_featured ?? row.isFeatured ?? false),
    isDeleted: Boolean(row.is_deleted ?? row.isDeleted ?? false),
    adminNotes: row.admin_notes ?? row.adminNotes ?? '',
    rejectionReason: row.rejection_reason ?? row.rejectionReason ?? '',
    correctionMessage: row.correction_message ?? row.correctionMessage ?? '',
    reviewedByName: row.reviewed_by_name ?? row.reviewedByName ?? null,
    approvedAt: row.approved_at ?? row.approvedAt ?? null,
    publishedAt: row.published_at ?? row.publishedAt ?? null,
    createdAt: String(row.created_at ?? row.createdAt ?? ''),
    updatedAt: String(row.updated_at ?? row.updatedAt ?? ''),
    attachmentStats: row.attachmentStats ?? undefined,
    attachments: Array.isArray(row.attachments) ? row.attachments : undefined,
    revisions: Array.isArray(row.revisions) ? row.revisions : undefined,
  };
}

let activeVerifiedVisitorKey: string | null = null;

export const SouvenirService = {
  // ── 1. PUBLIC ENDPOINTS (NO PII, APPROVAL-GATED) ────────────────────────────
  async getPublicConfig(): Promise<PublicSouvenirConfig> {
    const { data, error } = await supabase.rpc('rpc_souvenir_get_public_config');
    if (error) throw new Error(error.message);
    return {
      featureFlags: {
        ...DEFAULT_SOUVENIR_FEATURE_FLAGS,
        ...(data?.featureFlags || {}),
      },
      mediaPolicy: {
        ...DEFAULT_SOUVENIR_MEDIA_POLICY,
        ...(data?.mediaPolicy || {}),
      },
      bookConfig: data?.bookConfig && Object.keys(data.bookConfig).length
        ? (data.bookConfig as SouvenirBookPresentationConfig)
        : null,
      readerSettings: {
        ...DEFAULT_SOUVENIR_READER_SETTINGS,
        ...(data?.readerSettings || {}),
      },
      categories: Array.isArray(data?.categories)
        ? data.categories.map(mapCategoryRow)
        : [],
      captcha: data?.captcha?.token ? (data.captcha as SouvenirVerificationChallenge) : null,
    };
  },

  async refreshCaptchaChallenge(): Promise<SouvenirVerificationChallenge> {
    const { data, error } = await supabase.rpc('rpc_souvenir_refresh_captcha');
    if (error) throw new Error(error.message);
    if (!data?.token || !data?.question) {
      throw new Error('Could not generate verification question.');
    }
    return data as SouvenirVerificationChallenge;
  },

  async lookupEligibleRegistration(
    mobileNumber: string,
    clientKey = 'web'
  ): Promise<RegistrationLookupResult> {
    const { data, error } = await supabase.rpc('rpc_souvenir_lookup_eligible_registration', {
      p_mobile: mobileNumber,
      p_client_key: clientKey,
    });
    if (error) throw new Error(error.message);
    const found = Boolean(data?.found);
    const normalizedMobile = String(data?.normalizedMobile || '');
    if (found && normalizedMobile && typeof window !== 'undefined' && window.crypto?.subtle) {
      try {
        const encoded = new TextEncoder().encode(`plsc65-reader:${normalizedMobile}`);
        const hashBuf = await window.crypto.subtle.digest('SHA-256', encoded);
        const hex = Array.from(new Uint8Array(hashBuf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
          .slice(0, 48);
        activeVerifiedVisitorKey = `reg:${hex}`;
      } catch {
        // ignore WebCrypto availability edge cases
      }
    }
    return {
      found,
      normalizedMobile,
      count: Number(data?.count || 0),
      matches: Array.isArray(data?.matches) ? data.matches : [],
    };
  },

  async getPublicCatalog(params: {
    page?: number;
    pageSize?: number;
    categoryId?: string;
    batch?: string;
    search?: string;
    pageId?: string;
  } = {}): Promise<PublicSouvenirCatalogResponse> {
    const { data, error } = await supabase.rpc('rpc_souvenir_public_catalog', {
      p_page: params.page || 1,
      p_page_size: params.pageSize || 100,
      p_category_id: params.categoryId || null,
      p_batch: params.batch || null,
      p_search: params.search || null,
      p_page_id: params.pageId || null,
    });
    if (error) throw new Error(error.message);

    const rawItems = Array.isArray(data?.items)
      ? data.items.map(mapSubmissionRow)
      : [];
    const itemsWithSignedUrls = await resolvePublicSignedAttachments(rawItems);

    return {
      enabled: data?.enabled !== false,
      edition: data?.edition
        ? {
            id: String(data.edition.id),
            slug: String(data.edition.slug),
            titleBn: String(data.edition.titleBn),
            titleEn: String(data.edition.titleEn),
            subtitleBn: String(data.edition.subtitleBn || ''),
            subtitleEn: String(data.edition.subtitleEn || ''),
            editionStatus: 'published',
            versionNumber: Number(data.edition.versionNumber || 1),
            publishedAt: data.edition.publishedAt || null,
          }
        : null,
      bookConfig: data?.bookConfig && Object.keys(data.bookConfig).length
        ? (data.bookConfig as SouvenirBookPresentationConfig)
        : null,
      chapters: Array.isArray(data?.chapters) ? data.chapters.map(mapChapterRow) : [],
      pages: Array.isArray(data?.pages) ? data.pages.map(mapPageRow) : [],
      pageAssignments: Array.isArray(data?.pageAssignments) ? data.pageAssignments : [],
      items: itemsWithSignedUrls,
      total: Number(data?.total || 0),
    };
  },

  async getPublicToc(search?: string): Promise<SouvenirTocEntry[]> {
    const { data, error } = await supabase.rpc('rpc_souvenir_public_toc', {
      p_search: search || null,
    });
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? (data as SouvenirTocEntry[]) : [];
  },

  async uploadFileToPrivateBucket(
    bucketName: 'souvenir-images' | 'souvenir-audio' | 'souvenir-documents' | 'souvenir-thumbnails',
    blob: Blob,
    fileName: string,
    mimeType: string
  ): Promise<string> {
    const now = new Date();
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const objectPath = `submissions/${ym}/${randomPathId()}-${sanitizeFileSegment(fileName)}`;

    const { error } = await supabase.storage.from(bucketName).upload(objectPath, blob, {
      contentType: mimeType,
      upsert: false,
      cacheControl: '31536000',
    });

    if (error) {
      throw new Error(`Upload to ${bucketName} failed: ${error.message}`);
    }
    return objectPath;
  },

  async submitContribution(input: SubmitContributionInput): Promise<{
    id: string;
    trackingId: string;
    editToken: string | null;
    recoveredDuplicate?: boolean;
    createdAt: string;
  }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_submit_contribution', {
      p_contributor_name: input.contributorName,
      p_contributor_type: input.contributorType,
      p_ssc_batch: input.sscBatch,
      p_mobile_number: input.mobileNumber,
      p_email: input.email || '',
      p_title: input.title,
      p_category_id: input.categoryId,
      p_content_html: input.contentHtml,
      p_content_plain: input.contentPlain,
      p_language: input.language,
      p_publication_consent: input.publicationConsent,
      p_attachments: input.attachments,
      p_captcha_answer: input.captchaAnswer,
      p_captcha_token: input.captchaToken,
      p_registration_id: input.registrationId || null,
      p_client_submission_id: input.clientSubmissionId || null,
    });

    if (error) {
      if (error.message?.includes('DUPLICATE_SUBMISSION:')) {
        const dupId = error.message.split('DUPLICATE_SUBMISSION:')[1]?.trim() || '';
        throw new Error(`DUPLICATE_SUBMISSION:${dupId}`);
      }
      throw new Error(error.message);
    }

    return {
      id: String(data.id),
      trackingId: String(data.trackingId),
      editToken: data?.editToken ? String(data.editToken) : null,
      recoveredDuplicate: Boolean(data?.recoveredDuplicate),
      createdAt: String(data.createdAt),
    };
  },

  async trackSubmissionStatus(trackingId: string) {
    const { data, error } = await supabase.rpc('rpc_souvenir_track_status', {
      p_tracking_id: trackingId.trim().toUpperCase(),
    });
    if (error) throw new Error(error.message);
    return data as {
      found: boolean;
      statusRecord?: {
        trackingId: string;
        title: string;
        categoryId: string;
        moderationStatus: string;
        publicationStatus: string;
        correctionMessage: string;
        rejectionReason: string;
        currentRevisionNumber: number;
        createdAt: string;
        updatedAt: string;
        approvedAt?: string | null;
        publishedAt?: string | null;
      };
    };
  },

  async verifyContributorEditAccess(trackingId: string, editToken?: string): Promise<SouvenirSubmission> {
    const { data, error } = await supabase.rpc('rpc_souvenir_verify_edit_access', {
      p_tracking_id: trackingId.trim().toUpperCase(),
      p_edit_token: editToken?.trim().toUpperCase() || null,
    });
    if (error) throw new Error(error.message);
    return mapSubmissionRow(data.submission);
  },

  async contributorUpdateSubmission(params: {
    trackingId: string;
    editToken: string;
    contributorName: string;
    contributorType: SouvenirContributorType;
    sscBatch: string;
    mobileNumber: string;
    email?: string;
    title: string;
    categoryId: string;
    contentHtml: string;
    contentPlain: string;
    newAttachments?: Array<Omit<SouvenirAttachment, 'id' | 'signedUrl' | 'signedThumbnailUrl'>>;
    removeAttachmentIds?: string[];
    changeSummary?: string;
  }): Promise<{ revisionNumber: number; keptLivePublished: boolean }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_contributor_update', {
      p_tracking_id: params.trackingId.trim().toUpperCase(),
      p_edit_token: params.editToken.trim().toUpperCase(),
      p_contributor_name: params.contributorName,
      p_contributor_type: params.contributorType,
      p_ssc_batch: params.sscBatch,
      p_mobile_number: params.mobileNumber,
      p_email: params.email || '',
      p_title: params.title,
      p_category_id: params.categoryId,
      p_content_html: params.contentHtml,
      p_content_plain: params.contentPlain,
      p_new_attachments: params.newAttachments || [],
      p_remove_attachment_ids: params.removeAttachmentIds || [],
      p_change_summary: params.changeSummary || 'Updated by contributor',
    });
    if (error) throw new Error(error.message);
    return {
      revisionNumber: Number(data.revisionNumber),
      keptLivePublished: Boolean(data.keptLivePublished),
    };
  },

  // ── 2. SUPER ADMIN OPERATIONS (JWT + is_super_admin_caller RLS GATED) ──────
  async adminGetDashboardStats(): Promise<SouvenirDashboardStats> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_dashboard_stats');
    if (error) throw new Error(error.message);
    return data as SouvenirDashboardStats;
  },

  async adminListSubmissions(filters: AdminListFilters = {}): Promise<{
    rows: SouvenirSubmission[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_list_submissions', {
      p_page: filters.page || 1,
      p_page_size: filters.pageSize || 25,
      p_search: filters.search || null,
      p_moderation_status: filters.moderationStatus || null,
      p_publication_status: filters.publicationStatus || null,
      p_contributor_type: filters.contributorType || null,
      p_batch: filters.batch || null,
      p_category_id: filters.categoryId || null,
      p_page_id: filters.pageId || null,
      p_unassigned_only: Boolean(filters.unassignedOnly),
      p_featured_only: Boolean(filters.featuredOnly),
      p_has_audio: filters.hasAudio ?? null,
      p_attachment_role: filters.attachmentRole || null,
      p_date_from: filters.dateFrom || null,
      p_date_to: filters.dateTo || null,
      p_approval_from: filters.approvalFrom || null,
      p_approval_to: filters.approvalTo || null,
      p_include_deleted: Boolean(filters.includeDeleted),
      p_sort_by: filters.sortBy || 'created_desc',
    });
    if (error) throw new Error(error.message);
    return {
      rows: Array.isArray(data?.rows) ? data.rows.map(mapSubmissionRow) : [],
      total: Number(data?.total || 0),
      page: Number(data?.page || 1),
      pageSize: Number(data?.pageSize || 25),
    };
  },

  async adminGetSubmissionDetail(submissionId: string): Promise<{
    submission: SouvenirSubmission;
    attachments: SouvenirAttachment[];
    revisions: SouvenirRevision[];
  }> {
    const [{ data: sub, error: subErr }, { data: attRows }, { data: revRows }] = await Promise.all([
      supabase.from('souvenir_submissions').select('*').eq('id', submissionId).single(),
      supabase
        .from('souvenir_attachments')
        .select('*')
        .eq('submission_id', submissionId)
        .eq('is_deleted', false)
        .order('display_order'),
      supabase
        .from('souvenir_revisions')
        .select('*')
        .eq('submission_id', submissionId)
        .order('revision_number', { ascending: false }),
    ]);

    if (subErr || !sub) throw new Error(subErr?.message || 'Submission not found');

    const attachments: SouvenirAttachment[] = await Promise.all(
      (attRows || []).map(async (a: any) => {
        let signedUrl: string | null = null;
        let signedThumbnailUrl: string | null = null;
        if (a.storage_path && a.bucket_name) {
          const { data } = await supabase.storage.from(a.bucket_name).createSignedUrl(a.storage_path, 600);
          signedUrl = data?.signedUrl || null;
        }
        if (a.thumbnail_path) {
          const { data } = await supabase.storage.from('souvenir-thumbnails').createSignedUrl(a.thumbnail_path, 600);
          signedThumbnailUrl = data?.signedUrl || null;
        }
        return {
          id: a.id,
          submissionId: a.submission_id,
          revisionNumber: a.revision_number,
          attachmentRole: a.attachment_role,
          bucketName: a.bucket_name,
          storagePath: a.storage_path,
          thumbnailPath: a.thumbnail_path,
          printOriginalPath: a.print_original_path,
          fileName: a.file_name,
          fileExt: a.file_ext,
          mimeType: a.mime_type,
          originalSizeBytes: Number(a.original_size_bytes || 0),
          compressedSizeBytes: Number(a.compressed_size_bytes || 0),
          compressionStatus: a.compression_status,
          width: a.width,
          height: a.height,
          audioDurationSeconds: a.audio_duration_seconds ? Number(a.audio_duration_seconds) : null,
          displayOrder: a.display_order,
          isApproved: a.is_approved,
          signedUrl,
          signedThumbnailUrl,
        };
      })
    );

    const revisions: SouvenirRevision[] = (revRows || []).map((r: any) => ({
      id: r.id,
      submissionId: r.submission_id,
      revisionNumber: r.revision_number,
      editorRole: r.editor_role,
      editorName: r.editor_name,
      title: r.title,
      categoryId: r.category_id,
      contributorName: r.contributor_name,
      contributorType: r.contributor_type,
      sscBatch: r.ssc_batch,
      contentHtml: r.content_html,
      contentPlain: r.content_plain,
      revisionStatus: r.revision_status,
      changeSummary: r.change_summary,
      createdAt: r.created_at,
    }));

    return {
      submission: mapSubmissionRow(sub),
      attachments,
      revisions,
    };
  },

  async adminUpdateSubmission(
    submissionId: string,
    updates: {
      contributorName: string;
      contributorType: SouvenirContributorType;
      sscBatch: string;
      mobileNumber: string;
      email: string;
      title: string;
      categoryId: string;
      contentHtml: string;
      contentPlain: string;
      isFeatured: boolean;
      adminNotes: string;
      changeSummary?: string;
    },
    adminName: string
  ): Promise<void> {
    const { data: current } = await supabase
      .from('souvenir_submissions')
      .select('current_revision_number, title, category_id')
      .eq('id', submissionId)
      .single();
    const nextRev = Number(current?.current_revision_number || 1) + 1;

    const { error } = await supabase
      .from('souvenir_submissions')
      .update({
        contributor_name: updates.contributorName,
        contributor_type: updates.contributorType,
        ssc_batch: updates.sscBatch,
        mobile_number: updates.mobileNumber,
        email: updates.email,
        title: updates.title,
        category_id: updates.categoryId,
        content_html: updates.contentHtml,
        content_plain: updates.contentPlain,
        excerpt: updates.contentPlain.slice(0, 220),
        is_featured: updates.isFeatured,
        admin_notes: updates.adminNotes,
        current_revision_number: nextRev,
      })
      .eq('id', submissionId);
    if (error) throw new Error(error.message);

    await Promise.all([
      supabase.from('souvenir_revisions').insert({
        submission_id: submissionId,
        revision_number: nextRev,
        editor_role: 'super_admin',
        editor_name: adminName,
        title: updates.title,
        category_id: updates.categoryId,
        contributor_name: updates.contributorName,
        contributor_type: updates.contributorType,
        ssc_batch: updates.sscBatch,
        content_html: updates.contentHtml,
        content_plain: updates.contentPlain,
        revision_status: 'pending',
        change_summary: updates.changeSummary || 'Edited in Super Admin portal',
      }),
      supabase.from('souvenir_audit_logs').insert({
        actor_type: 'super_admin',
        actor_name: adminName,
        action: 'ADMIN_EDITED_SUBMISSION',
        resource_type: 'souvenir_submission',
        resource_id: submissionId,
        previous_state: current || null,
        new_state: { title: updates.title, categoryId: updates.categoryId, revisionNumber: nextRev },
      }),
    ]);
  },

  async adminReplaceAttachment(params: {
    submissionId: string;
    replaceAttachmentId?: string;
    bucketName: 'souvenir-images' | 'souvenir-audio' | 'souvenir-documents';
    attachmentRole: SouvenirAttachment['attachmentRole'];
    blob: Blob;
    fileName: string;
    mimeType: string;
    originalSizeBytes: number;
    compressedSizeBytes: number;
    compressionStatus: SouvenirAttachment['compressionStatus'];
    thumbnailBlob?: Blob;
    width?: number;
    height?: number;
    audioDurationSeconds?: number;
    adminName: string;
  }): Promise<void> {
    const now = new Date();
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const storagePath = `submissions/${ym}/${randomPathId()}-${sanitizeFileSegment(params.fileName)}`;

    const { error: upErr } = await supabase.storage
      .from(params.bucketName)
      .upload(storagePath, params.blob, { contentType: params.mimeType, upsert: false });
    if (upErr) throw new Error(upErr.message);

    let thumbnailPath: string | null = null;
    if (params.thumbnailBlob) {
      thumbnailPath = `submissions/${ym}/${randomPathId()}-thumb.webp`;
      await supabase.storage
        .from('souvenir-thumbnails')
        .upload(thumbnailPath, params.thumbnailBlob, { contentType: 'image/webp', upsert: false });
    }

    if (params.replaceAttachmentId) {
      await supabase
        .from('souvenir_attachments')
        .update({ is_deleted: true })
        .eq('id', params.replaceAttachmentId);
    }

    await supabase.from('souvenir_attachments').insert({
      submission_id: params.submissionId,
      attachment_role: params.attachmentRole,
      bucket_name: params.bucketName,
      storage_path: storagePath,
      thumbnail_path: thumbnailPath,
      file_name: params.fileName,
      file_ext: params.fileName.split('.').pop() || '',
      mime_type: params.mimeType,
      original_size_bytes: params.originalSizeBytes,
      compressed_size_bytes: params.compressedSizeBytes,
      compression_status: params.compressionStatus,
      width: params.width || null,
      height: params.height || null,
      audio_duration_seconds: params.audioDurationSeconds || null,
      is_approved: true,
    });

    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: params.adminName,
      action: 'ADMIN_REPLACED_ATTACHMENT',
      resource_type: 'souvenir_attachment',
      resource_id: params.submissionId,
      new_state: { fileName: params.fileName, role: params.attachmentRole },
    });
  },

  async adminModeratePublish(
    submissionId: string,
    action:
      | 'approve_publish'
      | 'approve_draft'
      | 'reject'
      | 'request_correction'
      | 'unpublish'
      | 'archive'
      | 'restore'
      | 'soft_delete',
    options: { pageId?: string | null; reason?: string; adminNotes?: string; adminName?: string } = {}
  ): Promise<void> {
    const { error } = await supabase.rpc('rpc_souvenir_admin_moderate_publish', {
      p_submission_id: submissionId,
      p_action: action,
      p_page_id: options.pageId || null,
      p_reason: options.reason || '',
      p_admin_notes: options.adminNotes ?? null,
      p_admin_name: options.adminName || 'Super Admin',
    });
    if (error) throw new Error(error.message);
  },

  async adminBulkAction(
    submissionIds: string[],
    action:
      | 'approve_publish'
      | 'approve_draft'
      | 'reject'
      | 'archive'
      | 'soft_delete'
      | 'restore'
      | 'change_category'
      | 'assign_page',
    options: { pageId?: string; categoryId?: string; reason?: string; adminName?: string } = {}
  ): Promise<{ processed: number; errors: string[] }> {
    const batchSize = 15;
    let processed = 0;
    const errors: string[] = [];

    if (action === 'change_category' && options.categoryId) {
      for (let i = 0; i < submissionIds.length; i += batchSize) {
        const chunk = submissionIds.slice(i, i + batchSize);
        const { error } = await supabase
          .from('souvenir_submissions')
          .update({ category_id: options.categoryId })
          .in('id', chunk);
        if (error) errors.push(error.message);
        else processed += chunk.length;
      }
      await supabase.from('souvenir_audit_logs').insert({
        actor_type: 'super_admin',
        actor_name: options.adminName || 'Super Admin',
        action: 'BULK_CATEGORY_CHANGE',
        resource_type: 'souvenir_submission',
        resource_id: `${submissionIds.length}_items`,
        new_state: { categoryId: options.categoryId },
      });
      return { processed, errors };
    }

    if (action === 'assign_page' && options.pageId) {
      const { data: ed } = await supabase
        .from('souvenir_editions')
        .select('id')
        .order('version_number', { ascending: false })
        .limit(1)
        .single();
      let rank = Date.now();
      for (const id of submissionIds) {
        rank += 1000;
        const { error } = await supabase.rpc('rpc_souvenir_admin_move_item', {
          p_edition_id: ed?.id,
          p_submission_id: id,
          p_target_page_id: options.pageId,
          p_new_position_rank: rank,
          p_admin_name: options.adminName || 'Super Admin',
        });
        if (error) errors.push(error.message);
        else processed++;
      }
      return { processed, errors };
    }

    for (let i = 0; i < submissionIds.length; i += batchSize) {
      const chunk = submissionIds.slice(i, i + batchSize);
      const resList = await Promise.all(
        chunk.map((id) =>
          supabase.rpc('rpc_souvenir_admin_moderate_publish', {
            p_submission_id: id,
            p_action: action,
            p_page_id: options.pageId || null,
            p_reason: options.reason || '',
            p_admin_notes: null,
            p_admin_name: options.adminName || 'Super Admin',
          })
        )
      );
      resList.forEach((r, idx) => {
        if (r.error) errors.push(`${chunk[idx]}: ${r.error.message}`);
        else processed++;
      });
    }

    return { processed, errors };
  },

  // ── 3. CATEGORIES MANAGEMENT ────────────────────────────────────────────────
  async adminFetchCategories(): Promise<SouvenirCategory[]> {
    const { data, error } = await supabase
      .from('souvenir_categories')
      .select('*')
      .order('sort_order', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map(mapCategoryRow);
  },

  async adminUpsertCategory(cat: Partial<SouvenirCategory> & { id: string }, adminName: string): Promise<void> {
    const { error } = await supabase.from('souvenir_categories').upsert({
      id: cat.id,
      name_bn: cat.nameBn,
      name_en: cat.nameEn,
      description_bn: cat.descriptionBn || '',
      description_en: cat.descriptionEn || '',
      seal_number: cat.sealNumber ?? 1,
      icon_glyph: cat.iconGlyph || '✦',
      sort_order: cat.sortOrder ?? 10,
      is_enabled: cat.isEnabled ?? true,
    });
    if (error) throw new Error(error.message);
    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: 'UPSERT_CATEGORY',
      resource_type: 'souvenir_category',
      resource_id: cat.id,
      new_state: cat as any,
    });
  },

  // ── 4. EDITIONS, CHAPTERS, PAGES & EDITORIAL DESIGN STUDIO ──────────────────
  async adminFetchLayoutWorkspace(): Promise<{
    edition: SouvenirEdition | null;
    chapters: SouvenirChapterModel[];
    pages: SouvenirPageModel[];
    items: Array<{
      id: string;
      pageId: string;
      submissionId: string;
      positionRank: number;
      partIndex: number;
      partTotal: number;
      charOffsetStart: number;
      charOffsetEnd?: number | null;
      isFeaturedOnPage: boolean;
      submission: SouvenirSubmission;
    }>;
    unassignedApproved: SouvenirSubmission[];
    allApprovedPool: SouvenirSubmission[];
    versions: SouvenirPublicationVersion[];
    layoutRevisions: SouvenirLayoutRevision[];
    bookConfig: SouvenirBookPresentationConfig | null;
  }> {
    const { data: editionRows } = await supabase
      .from('souvenir_editions')
      .select('*')
      .order('version_number', { ascending: false })
      .limit(1);

    const editionRow = editionRows?.[0];
    if (!editionRow) {
      return {
        edition: null,
        chapters: [],
        pages: [],
        items: [],
        unassignedApproved: [],
        allApprovedPool: [],
        versions: [],
        layoutRevisions: [],
        bookConfig: null,
      };
    }

    const [
      { data: chapterRows },
      { data: pageRows },
      { data: pageItems },
      { data: approvedSubs },
      { data: verRows },
      { data: revRows },
      { data: bookCfgRow },
    ] = await Promise.all([
      supabase
        .from('souvenir_chapters')
        .select('*')
        .eq('edition_id', editionRow.id)
        .order('display_order', { ascending: true }),
      supabase
        .from('souvenir_pages')
        .select('*')
        .eq('edition_id', editionRow.id)
        .order('display_rank', { ascending: true })
        .order('page_number', { ascending: true }),
      supabase
        .from('souvenir_page_items')
        .select('*, souvenir_submissions(*)')
        .eq('edition_id', editionRow.id)
        .order('position_rank', { ascending: true }),
      supabase
        .from('souvenir_submissions')
        .select('*')
        .eq('moderation_status', 'approved')
        .eq('is_deleted', false)
        .order('is_featured', { ascending: false })
        .order('approved_at', { ascending: false })
        .limit(2000),
      supabase
        .from('souvenir_publication_versions')
        .select('*')
        .eq('edition_id', editionRow.id)
        .order('version_number', { ascending: false })
        .limit(25),
      supabase
        .from('souvenir_layout_revisions')
        .select('id, edition_id, revision_number, mode, note, created_by_name, created_at')
        .eq('edition_id', editionRow.id)
        .order('revision_number', { ascending: false })
        .limit(30),
      supabase
        .from('souvenir_settings')
        .select('value')
        .eq('key', 'souvenir_book_presentation')
        .maybeSingle(),
    ]);

    const items = (pageItems || [])
      .filter((pi: any) => pi.souvenir_submissions && !pi.souvenir_submissions.is_deleted)
      .map((pi: any) => ({
        id: pi.id,
        pageId: pi.page_id,
        submissionId: pi.submission_id,
        positionRank: Number(pi.position_rank),
        partIndex: Number(pi.part_index ?? 1),
        partTotal: Number(pi.part_total ?? 1),
        charOffsetStart: Number(pi.char_offset_start ?? 0),
        charOffsetEnd: pi.char_offset_end ?? null,
        isFeaturedOnPage: Boolean(pi.is_featured_on_page ?? false),
        submission: mapSubmissionRow(pi.souvenir_submissions),
      }));

    const assignedSubIds = new Set(items.map((it) => it.submissionId));
    const allApproved = (approvedSubs || []).map(mapSubmissionRow);

    return {
      edition: {
        id: editionRow.id,
        slug: editionRow.slug,
        titleBn: editionRow.title_bn,
        titleEn: editionRow.title_en,
        subtitleBn: editionRow.subtitle_bn,
        subtitleEn: editionRow.subtitle_en,
        editionStatus: editionRow.edition_status,
        versionNumber: editionRow.version_number,
        publishedAt: editionRow.published_at,
      },
      chapters: (chapterRows || []).map(mapChapterRow),
      pages: (pageRows || []).map(mapPageRow),
      items,
      unassignedApproved: allApproved.filter((s) => !assignedSubIds.has(s.id)),
      allApprovedPool: allApproved,
      versions: (verRows || []).map((v: any) => ({
        id: v.id,
        editionId: v.edition_id,
        versionNumber: v.version_number,
        versionLabel: v.version_label || `v${v.version_number}`,
        isActivePublic: v.is_active_public,
        publishedByName: v.published_by_name || 'Super Admin',
        createdAt: v.created_at,
      })),
      layoutRevisions: (revRows || []).map((r: any) => ({
        id: r.id,
        editionId: r.edition_id,
        revisionNumber: r.revision_number,
        mode: r.mode,
        note: r.note || '',
        createdByName: r.created_by_name || 'Super Admin',
        createdAt: r.created_at,
      })),
      bookConfig: (bookCfgRow?.value as SouvenirBookPresentationConfig) || null,
    };
  },

  async adminUpsertChapter(
    editionId: string,
    chapter: Partial<SouvenirChapterModel> & { titleBn: string; titleEn: string },
    adminName: string
  ): Promise<string> {
    const slug =
      chapter.slug?.trim() ||
      chapter.titleEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) ||
      `chapter-${Date.now().toString(36)}`;

    const payload = {
      edition_id: editionId,
      slug,
      title_bn: chapter.titleBn,
      title_en: chapter.titleEn,
      subtitle_bn: chapter.subtitleBn || '',
      subtitle_en: chapter.subtitleEn || '',
      intro_text_bn: chapter.introTextBn || '',
      intro_text_en: chapter.introTextEn || '',
      cover_image_url: chapter.coverImageUrl || '',
      visual_theme: chapter.visualTheme || 'heritage_ivory',
      display_order: chapter.displayOrder ?? 1,
      is_visible: chapter.isVisible ?? true,
    };

    if (chapter.id) {
      const { error } = await supabase.from('souvenir_chapters').update(payload).eq('id', chapter.id);
      if (error) throw new Error(error.message);
      await supabase.from('souvenir_audit_logs').insert({
        actor_type: 'super_admin',
        actor_name: adminName,
        action: 'UPDATE_CHAPTER',
        resource_type: 'souvenir_chapter',
        resource_id: chapter.id,
        new_state: payload,
      });
      return chapter.id;
    }

    const { data, error } = await supabase
      .from('souvenir_chapters')
      .insert(payload)
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: 'CREATE_CHAPTER',
      resource_type: 'souvenir_chapter',
      resource_id: String(data.id),
      new_state: payload,
    });
    return String(data.id);
  },

  async adminDeleteChapterSafely(chapterId: string, adminName: string): Promise<void> {
    const { error } = await supabase.from('souvenir_chapters').delete().eq('id', chapterId);
    if (error) throw new Error(error.message);
    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: 'DELETE_CHAPTER',
      resource_type: 'souvenir_chapter',
      resource_id: chapterId,
    });
  },

  async adminApplyEditorialPlan(
    editionId: string,
    pages: Array<Record<string, any>>,
    assignments: Array<Record<string, any>>,
    mode: 'auto' | 'manual' | 'hybrid',
    note: string,
    adminName: string
  ): Promise<{ revisionNumber: number; pageIds: string[] }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_apply_editorial_plan', {
      p_edition_id: editionId,
      p_pages: pages,
      p_assignments: assignments,
      p_mode: mode,
      p_note: note,
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);
    return {
      revisionNumber: Number(data?.revisionNumber || 1),
      pageIds: Array.isArray(data?.pageIds) ? data.pageIds : [],
    };
  },

  async adminRestoreLayoutRevision(revisionId: string, adminName: string): Promise<number> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_restore_layout_revision', {
      p_revision_id: revisionId,
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);
    return Number(data?.revisionNumber || 1);
  },

  async adminSaveBookPresentation(
    config: SouvenirBookPresentationConfig,
    adminName: string
  ): Promise<void> {
    await this.adminSaveSettings('souvenir_book_presentation', config, adminName);
  },

  async adminCreatePage(
    editionId: string,
    page: {
      pageNumber: number;
      titleBn: string;
      titleEn: string;
      subtitleBn?: string;
      subtitleEn?: string;
      layoutTemplate: SouvenirPageTemplate;
      chapterId?: string | null;
      visualTheme?: SouvenirVisualTheme;
      pageKind?: 'opening' | 'divider' | 'editorial' | 'closing';
      layoutMetadata?: Record<string, any>;
      isVisible?: boolean;
    },
    adminName: string
  ): Promise<string> {
    const { data, error } = await supabase
      .from('souvenir_pages')
      .insert({
        edition_id: editionId,
        page_number: page.pageNumber,
        title_bn: page.titleBn,
        title_en: page.titleEn,
        subtitle_bn: page.subtitleBn || '',
        subtitle_en: page.subtitleEn || '',
        layout_template: page.layoutTemplate,
        chapter_id: page.chapterId || null,
        visual_theme: page.visualTheme || 'heritage_ivory',
        page_kind: page.pageKind || 'editorial',
        layout_metadata: page.layoutMetadata || {},
        is_visible: page.isVisible ?? true,
        is_published: false,
        display_rank: page.pageNumber * 1000,
      })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: 'CREATE_PAGE',
      resource_type: 'souvenir_page',
      resource_id: `${page.pageNumber}`,
      new_state: page,
    });
    return String(data.id);
  },

  async adminUpdatePage(
    pageId: string,
    patch: Partial<{
      pageNumber: number;
      titleBn: string;
      titleEn: string;
      subtitleBn: string;
      subtitleEn: string;
      layoutTemplate: SouvenirPageTemplate;
      chapterId: string | null;
      visualTheme: SouvenirVisualTheme;
      pageKind: 'opening' | 'divider' | 'editorial' | 'closing';
      layoutMetadata: Record<string, any>;
      isVisible: boolean;
      isPublished: boolean;
      displayRank: number;
    }>
  ): Promise<void> {
    const payload: Record<string, any> = {};
    if (patch.pageNumber !== undefined) payload.page_number = patch.pageNumber;
    if (patch.titleBn !== undefined) payload.title_bn = patch.titleBn;
    if (patch.titleEn !== undefined) payload.title_en = patch.titleEn;
    if (patch.subtitleBn !== undefined) payload.subtitle_bn = patch.subtitleBn;
    if (patch.subtitleEn !== undefined) payload.subtitle_en = patch.subtitleEn;
    if (patch.layoutTemplate !== undefined) payload.layout_template = patch.layoutTemplate;
    if (patch.chapterId !== undefined) payload.chapter_id = patch.chapterId;
    if (patch.visualTheme !== undefined) payload.visual_theme = patch.visualTheme;
    if (patch.pageKind !== undefined) payload.page_kind = patch.pageKind;
    if (patch.layoutMetadata !== undefined) payload.layout_metadata = patch.layoutMetadata;
    if (patch.isVisible !== undefined) payload.is_visible = patch.isVisible;
    if (patch.isPublished !== undefined) payload.is_published = patch.isPublished;
    if (patch.displayRank !== undefined) payload.display_rank = patch.displayRank;

    const { error } = await supabase.from('souvenir_pages').update(payload).eq('id', pageId);
    if (error) throw new Error(error.message);
  },

  async adminDeletePageSafely(pageId: string, adminName: string): Promise<void> {
    // Submissions stay intact in unassigned pool cleanly (ON DELETE SET NULL on assigned_page_id)
    await supabase
      .from('souvenir_submissions')
      .update({ assigned_page_id: null })
      .eq('assigned_page_id', pageId);

    const { error } = await supabase.from('souvenir_pages').delete().eq('id', pageId);
    if (error) throw new Error(error.message);

    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: 'DELETE_PAGE_SAFELY',
      resource_type: 'souvenir_page',
      resource_id: pageId,
    });
  },

  async adminMoveItem(
    editionId: string,
    submissionId: string,
    targetPageId: string,
    newPositionRank: number,
    adminName: string
  ): Promise<void> {
    const { error } = await supabase.rpc('rpc_souvenir_admin_move_item', {
      p_edition_id: editionId,
      p_submission_id: submissionId,
      p_target_page_id: targetPageId,
      p_new_position_rank: Math.round(newPositionRank),
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);
  },

  async adminPublishEdition(
    editionId: string,
    versionLabel: string,
    pageIds: string[] | null,
    adminName: string
  ): Promise<number> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_publish_edition', {
      p_edition_id: editionId,
      p_version_label: versionLabel,
      p_page_ids: pageIds,
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);
    return Number(data?.versionNumber || 1);
  },

  async adminRestoreVersion(versionId: string, adminName: string): Promise<number> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_restore_version', {
      p_version_id: versionId,
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);
    return Number(data?.restoredVersion || 1);
  },

  // ── 5. SETTINGS, STORAGE AUDIT & AUDIT LOGS ─────────────────────────────────
  async getReadingProgress(
    visitorKey: string
  ): Promise<{ found: boolean; lastFolio: number; totalFolios: number } | null> {
    if (!visitorKey || visitorKey.length < 12) return null;
    const { data, error } = await supabase.rpc('rpc_souvenir_get_reading_progress', {
      p_visitor_key: visitorKey,
    });
    if (error || !data?.found) return null;
    return {
      found: true,
      lastFolio: Number(data.lastFolio || 1),
      totalFolios: Number(data.totalFolios || 1),
    };
  },

  async saveReadingProgress(
    visitorKey: string,
    lastFolio: number,
    totalFolios: number
  ): Promise<void> {
    if (!visitorKey || visitorKey.length < 12) return;
    await supabase.rpc('rpc_souvenir_save_reading_progress', {
      p_visitor_key: visitorKey,
      p_last_folio: Math.max(1, Math.round(lastFolio)),
      p_total_folios: Math.max(1, Math.round(totalFolios)),
    });
  },

  async computeReaderVisitorKey(): Promise<string | null> {
    try {
      const { data } = await supabase.auth.getUser();
      if (data?.user?.id) {
        return `staff:${data.user.id}`;
      }
      if (activeVerifiedVisitorKey && activeVerifiedVisitorKey.startsWith('reg:')) {
        return activeVerifiedVisitorKey;
      }
    } catch {
      // ignore fallback cleanly
    }
    return null;
  },

  async adminFetchSettings(): Promise<{
    featureFlags: SouvenirFeatureFlags;
    mediaPolicy: SouvenirMediaPolicy;
    readerSettings: SouvenirReaderSettings;
  }> {
    const { data, error } = await supabase
      .from('souvenir_settings')
      .select('key, value')
      .in('key', ['souvenir_feature_flags', 'souvenir_media_policy', 'souvenir_reader_settings']);
    if (error) throw new Error(error.message);
    const map = Object.fromEntries((data || []).map((r: any) => [r.key, r.value]));
    return {
      featureFlags: { ...DEFAULT_SOUVENIR_FEATURE_FLAGS, ...(map.souvenir_feature_flags || {}) },
      mediaPolicy: { ...DEFAULT_SOUVENIR_MEDIA_POLICY, ...(map.souvenir_media_policy || {}) },
      readerSettings: {
        ...DEFAULT_SOUVENIR_READER_SETTINGS,
        ...(map.souvenir_reader_settings || {}),
      },
    };
  },

  async adminSaveSettings(
    key:
      | 'souvenir_feature_flags'
      | 'souvenir_media_policy'
      | 'souvenir_admin_preferences'
      | 'souvenir_book_presentation'
      | 'souvenir_book_presentation_draft'
      | 'souvenir_book_presentation_history'
      | 'souvenir_reader_settings',
    value: Record<string, any>,
    adminName: string
  ): Promise<void> {
    const { error } = await supabase.from('souvenir_settings').upsert({
      key,
      value,
      updated_by_name: adminName,
    });
    if (error) throw new Error(error.message);
    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: `UPDATE_SETTINGS_${key.toUpperCase()}`,
      resource_type: 'souvenir_settings',
      resource_id: key,
      new_state: value,
    });
  },

  async adminFetchCoverManager(): Promise<{
    published: SouvenirBookPresentationConfig | null;
    draft: SouvenirBookPresentationConfig | null;
    history: SouvenirCoverSnapshot[];
  }> {
    const { data, error } = await supabase
      .from('souvenir_settings')
      .select('key, value')
      .in('key', [
        'souvenir_book_presentation',
        'souvenir_book_presentation_draft',
        'souvenir_book_presentation_history',
      ]);
    if (error) throw new Error(error.message);
    const map = Object.fromEntries((data || []).map((r: any) => [r.key, r.value]));
    const published = (map.souvenir_book_presentation as SouvenirBookPresentationConfig) || null;
    const draft = (map.souvenir_book_presentation_draft as SouvenirBookPresentationConfig) || published;
    const history = Array.isArray(map.souvenir_book_presentation_history?.snapshots)
      ? (map.souvenir_book_presentation_history.snapshots as SouvenirCoverSnapshot[])
      : [];
    return { published, draft, history };
  },

  async adminSaveCoverDraft(
    config: SouvenirBookPresentationConfig,
    adminName: string
  ): Promise<void> {
    await this.adminSaveSettings('souvenir_book_presentation_draft', config, adminName);
  },

  async adminPublishCover(
    config: SouvenirBookPresentationConfig,
    label: string,
    adminName: string
  ): Promise<SouvenirCoverSnapshot[]> {
    const { published, history } = await this.adminFetchCoverManager();
    const nextHistory = [...history];
    if (published) {
      nextHistory.unshift({
        id: randomPathId(),
        label: label.trim() || `Published before ${new Date().toISOString().slice(0, 10)}`,
        savedAt: new Date().toISOString(),
        savedByName: adminName,
        config: published,
      });
    }
    const trimmedHistory = nextHistory.slice(0, 15);
    await Promise.all([
      this.adminSaveSettings('souvenir_book_presentation', config, adminName),
      this.adminSaveSettings('souvenir_book_presentation_draft', config, adminName),
      this.adminSaveSettings(
        'souvenir_book_presentation_history',
        { snapshots: trimmedHistory },
        adminName
      ),
    ]);
    return trimmedHistory;
  },

  async adminUploadCoverAsset(
    kind: 'desktop' | 'mobile' | 'logo' | 'photo',
    file: File
  ): Promise<string> {
    if (kind === 'logo' && file.type === 'image/png') {
      if (file.size > 8 * 1024 * 1024) {
        throw new Error('Logo PNG file must be under 8 MB.');
      }
      const path = `${kind}/${Date.now()}-${sanitizeFileSegment(file.name)}`;
      const { error } = await supabase.storage
        .from('souvenir-cover-assets')
        .upload(path, file, { upsert: true, contentType: 'image/png' });
      if (error) throw new Error(error.message);
      const { data } = supabase.storage.from('souvenir-cover-assets').getPublicUrl(path);
      return data.publicUrl;
    }

    const compressed = await validateAndCompressImage(file, {
      ...DEFAULT_SOUVENIR_MEDIA_POLICY,
      image_max_dimension: kind === 'desktop' ? 1920 : kind === 'mobile' ? 1400 : 1200,
      image_webp_quality: 86,
      retain_print_quality_originals: false,
    });
    const path = `${kind}/${Date.now()}-${randomPathId()}.webp`;
    const { error } = await supabase.storage
      .from('souvenir-cover-assets')
      .upload(path, compressed.primaryBlob, {
        upsert: true,
        contentType: compressed.mimeType,
      });
    if (error) throw new Error(error.message);
    const { data } = supabase.storage.from('souvenir-cover-assets').getPublicUrl(path);
    return data.publicUrl;
  },

  async adminFetchAuditLogs(limit = 100): Promise<SouvenirAuditLog[]> {
    const { data, error } = await supabase
      .from('souvenir_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data || []).map((r: any) => ({
      id: r.id,
      actorType: r.actor_type,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      previousState: r.previous_state,
      newState: r.new_state,
      reason: r.reason,
      createdAt: r.created_at,
    }));
  },

  async adminComputeStorageAudit(): Promise<SouvenirStorageAudit> {
    const buckets = [
      'souvenir-images',
      'souvenir-audio',
      'souvenir-documents',
      'souvenir-thumbnails',
      'souvenir-exports',
    ];
    const [{ data: activeAtts }, { data: jobs }] = await Promise.all([
      supabase
        .from('souvenir_attachments')
        .select('id, file_name, bucket_name, storage_path, thumbnail_path, print_original_path, original_size_bytes, compressed_size_bytes, compression_status')
        .eq('is_deleted', false),
      supabase
        .from('souvenir_processing_jobs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    const referencedSet = new Set<string>();
    for (const a of activeAtts || []) {
      if (a.bucket_name && a.storage_path) referencedSet.add(`${a.bucket_name}:${a.storage_path}`);
      if (a.thumbnail_path) referencedSet.add(`souvenir-thumbnails:${a.thumbnail_path}`);
      if (a.print_original_path) referencedSet.add(`souvenir-images:${a.print_original_path}`);
    }

    const bucketBreakdown: Record<string, { files: number; bytes: number }> = {};
    const orphans: Array<{ bucket: string; path: string; sizeBytes: number; createdAt: string }> = [];
    let totalFiles = 0;
    let totalBytes = 0;
    const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;

    const listDir = async (bucket: string, prefix = '') => {
      const { data: items } = await supabase.storage.from(bucket).list(prefix, { limit: 500 });
      for (const item of items || []) {
        const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
        if (!item.id) {
          await listDir(bucket, fullPath);
        } else {
          const sz = Number(item.metadata?.size || 0);
          bucketBreakdown[bucket].files += 1;
          bucketBreakdown[bucket].bytes += sz;
          totalFiles += 1;
          totalBytes += sz;
          const ts = item.created_at ? new Date(item.created_at).getTime() : Date.now();
          if (bucket !== 'souvenir-exports' && !referencedSet.has(`${bucket}:${fullPath}`) && ts < cutoffMs) {
            orphans.push({ bucket, path: fullPath, sizeBytes: sz, createdAt: item.created_at || '' });
          }
        }
      }
    };

    for (const b of buckets) {
      bucketBreakdown[b] = { files: 0, bytes: 0 };
      await listDir(b);
    }

    const originalBytes = (activeAtts || []).reduce((acc, a: any) => acc + Number(a.original_size_bytes || 0), 0);
    const compressedBytes = (activeAtts || []).reduce((acc, a: any) => acc + Number(a.compressed_size_bytes || 0), 0);
    const largestFiles = [...(activeAtts || [])]
      .sort((a: any, b: any) => Number(b.compressed_size_bytes || 0) - Number(a.compressed_size_bytes || 0))
      .slice(0, 12);

    return {
      totalFiles,
      totalBytes,
      originalBytes,
      compressedBytes,
      savedBytes: Math.max(0, originalBytes - compressedBytes),
      bucketBreakdown,
      largestFiles,
      orphans,
      failedJobs: (jobs || []).filter((j: any) => j.status === 'failed'),
      recentJobs: jobs || [],
    };
  },

  async adminCleanupOrphans(
    orphans: Array<{ bucket: string; path: string }>,
    adminName: string
  ): Promise<number> {
    const { data: activeAtts } = await supabase
      .from('souvenir_attachments')
      .select('bucket_name, storage_path, thumbnail_path, print_original_path')
      .eq('is_deleted', false);
    const referenced = new Set<string>();
    for (const a of activeAtts || []) {
      if (a.bucket_name && a.storage_path) referenced.add(`${a.bucket_name}:${a.storage_path}`);
      if (a.thumbnail_path) referenced.add(`souvenir-thumbnails:${a.thumbnail_path}`);
      if (a.print_original_path) referenced.add(`souvenir-images:${a.print_original_path}`);
    }

    let removed = 0;
    const byBucket: Record<string, string[]> = {};
    for (const o of orphans) {
      if (!o.bucket.startsWith('souvenir-')) continue;
      if (referenced.has(`${o.bucket}:${o.path}`)) continue; // Safety guard
      byBucket[o.bucket] ??= [];
      byBucket[o.bucket].push(o.path);
    }
    for (const [b, paths] of Object.entries(byBucket)) {
      if (paths.length) {
        const { error } = await supabase.storage.from(b).remove(paths);
        if (!error) removed += paths.length;
      }
    }

    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: adminName,
      action: 'STORAGE_ORPHAN_CLEANUP',
      resource_type: 'souvenir_storage',
      resource_id: 'souvenir-buckets',
      new_state: { removed },
    });
    return removed;
  },

  async adminRecordExportArtifact(params: {
    blob: Blob;
    fileName: string;
    mimeType: string;
    jobType: 'export_csv' | 'export_xlsx' | 'export_pdf';
    metadata?: Record<string, any>;
    adminName: string;
  }): Promise<void> {
    const path = `exports/${Date.now()}-${sanitizeFileSegment(params.fileName)}`;
    const { error } = await supabase.storage
      .from('souvenir-exports')
      .upload(path, params.blob, { contentType: params.mimeType, upsert: false });

    await supabase.from('souvenir_processing_jobs').insert({
      job_type: params.jobType,
      status: error ? 'failed' : 'completed',
      result_path: error ? null : path,
      error_message: error?.message || null,
      metadata: params.metadata || {},
      completed_at: new Date().toISOString(),
    });

    await supabase.from('souvenir_audit_logs').insert({
      actor_type: 'super_admin',
      actor_name: params.adminName,
      action: `EXPORT_${params.jobType.toUpperCase()}`,
      resource_type: 'souvenir_export',
      resource_id: path,
    });
  },

  // ── GLOBAL REALTIME SYNCHRONIZATION ────────────────────────────────────────
  subscribeToSouvenirRealtime(channelName: string, onEvent: () => void): () => void {
    const channel = supabase
      .channel(`souvenir-sync-${channelName}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'souvenir_submissions' },
        () => onEvent()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'souvenir_notifications' },
        () => onEvent()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'souvenir_staff_permissions' },
        () => onEvent()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'souvenir_staff' },
        () => onEvent()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'souvenir_page_items' },
        () => onEvent()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  // ── STAFF LOGIN, PROFILE & FIRST-LOGIN PASSWORD CHANGE ─────────────────────
  async staffLogin(
    loginId: string,
    password: string
  ): Promise<{ mustChangePassword: boolean }> {
    const res = await invokeSouvenirEdge('staff_login', {
      loginId: loginId.trim(),
      password,
    });
    if (!res?.session?.access_token || !res?.session?.refresh_token) {
      throw new Error('Could not establish staff authentication session.');
    }
    const { error: sessErr } = await supabase.auth.setSession({
      access_token: res.session.access_token,
      refresh_token: res.session.refresh_token,
    });
    if (sessErr) throw new Error(sessErr.message);
    return { mustChangePassword: Boolean(res.mustChangePassword) };
  },

  async staffLogout(): Promise<void> {
    await supabase.auth.signOut().catch(() => undefined);
  },

  async staffChangeOwnPassword(newPassword: string): Promise<void> {
    await invokeSouvenirEdge('staff_change_own_password', { newPassword });
  },

  async staffGetMyProfile(): Promise<SouvenirStaffMember> {
    const { data, error } = await supabase.rpc('rpc_souvenir_staff_my_profile');
    if (error) throw new Error(error.message);
    return data as SouvenirStaffMember;
  },

  async staffGetDashboardStats(): Promise<SouvenirStaffDashboardStats> {
    const { data, error } = await supabase.rpc('rpc_souvenir_staff_dashboard_stats');
    if (error) throw new Error(error.message);
    return data as SouvenirStaffDashboardStats;
  },

  async staffListSubmissions(params: {
    page?: number;
    pageSize?: number;
    search?: string;
    moderationStatus?: string;
    categoryId?: string;
    assignedOnly?: boolean;
  }): Promise<{ total: number; items: SouvenirSubmission[] }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_staff_list_submissions', {
      p_page: params.page || 1,
      p_page_size: params.pageSize || 25,
      p_search: params.search || null,
      p_moderation_status: params.moderationStatus || null,
      p_category_id: params.categoryId || null,
      p_assigned_only: Boolean(params.assignedOnly),
    });
    if (error) throw new Error(error.message);
    return { total: Number(data?.total || 0), items: data?.items || [] };
  },

  async staffGetSubmissionDetail(submissionId: string): Promise<SouvenirSubmission> {
    const { data, error } = await supabase.rpc('rpc_souvenir_staff_get_submission', {
      p_submission_id: submissionId,
    });
    if (error) throw new Error(error.message);
    const raw = data as SouvenirSubmission;
    const atts = await Promise.all(
      (raw.attachments || []).map(async (a) => {
        let signedUrl: string | null = null;
        let signedThumbnailUrl: string | null = null;
        if (a.storagePath && a.bucketName) {
          const { data: s } = await supabase.storage.from(a.bucketName).createSignedUrl(a.storagePath, 600);
          signedUrl = s?.signedUrl || null;
        }
        if (a.thumbnailPath) {
          const { data: t } = await supabase.storage.from('souvenir-thumbnails').createSignedUrl(a.thumbnailPath, 600);
          signedThumbnailUrl = t?.signedUrl || null;
        }
        return { ...a, signedUrl, signedThumbnailUrl };
      })
    );
    return { ...raw, attachments: atts };
  },

  async staffReviewAction(params: {
    submissionId: string;
    action: 'save_edit' | 'approve' | 'reject' | 'request_correction' | 'add_note' | 'start_review';
    expectedVersion: number;
    title?: string;
    categoryId?: string;
    contentHtml?: string;
    contentPlain?: string;
    reasonOrNote?: string;
    newAttachments?: Array<Omit<SouvenirAttachment, 'id' | 'signedUrl' | 'signedThumbnailUrl'>>;
  }): Promise<{ success: boolean; revisionNumber: number; versionStamp: number; keptLivePublished: boolean }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_staff_review_action', {
      p_submission_id: params.submissionId,
      p_action: params.action,
      p_expected_version: params.expectedVersion,
      p_title: params.title ?? null,
      p_category_id: params.categoryId ?? null,
      p_content_html: params.contentHtml ?? null,
      p_content_plain: params.contentPlain ?? null,
      p_reason_or_note: params.reasonOrNote || '',
      p_new_attachments: params.newAttachments || [],
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async staffListOwnActivity(): Promise<SouvenirStaffActivityItem[]> {
    const { data, error } = await supabase
      .from('souvenir_staff_activity')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data || []).map((r: any) => ({
      id: r.id,
      staffId: r.staff_id,
      staffName: r.staff_name,
      classification: r.classification,
      designation: r.designation,
      action: r.action,
      submissionId: r.submission_id,
      trackingId: r.tracking_id || '',
      revisionId: r.revision_id,
      previousState: r.previous_state,
      newState: r.new_state,
      notes: r.notes || '',
      createdAt: r.created_at,
    }));
  },

  // ── SUPER ADMIN STAFF DIRECTORY, PERMISSIONS & WORKFLOW RPCs ────────────────
  async adminListRolesAndPermissions(): Promise<{
    roles: SouvenirRolePreset[];
    permissions: SouvenirPermissionDef[];
    rolePermissions: Array<{ roleId: string; permissionKey: string }>;
    staffList: Array<{
      id: string;
      staffCode: string;
      fullName: string;
      classification: SouvenirStaffClassification;
      designation: string;
      roleId: string;
      status: SouvenirStaffStatus;
    }>;
  }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_list_roles_and_permissions');
    if (error) throw new Error(error.message);
    return data;
  },

  async adminListStaffDirectory(params: {
    search?: string;
    classification?: string;
    roleId?: string;
    status?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{ total: number; items: SouvenirStaffMember[] }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_staff_directory', {
      p_search: params.search || null,
      p_classification: params.classification || null,
      p_role_id: params.roleId || null,
      p_status: params.status || null,
      p_page: params.page || 1,
      p_page_size: params.pageSize || 25,
    });
    if (error) throw new Error(error.message);
    return { total: Number(data?.total || 0), items: data?.items || [] };
  },

  async adminCreateStaff(payload: {
    fullName: string;
    loginId: string;
    email?: string;
    mobileNumber?: string;
    designation: string;
    classification: SouvenirStaffClassification;
    initialPassword: string;
    roleId: string;
    permissions?: string[];
    status?: SouvenirStaffStatus;
    expiresAt?: string | null;
  }): Promise<{ staff: any }> {
    return await invokeSouvenirEdge('admin_create_staff', payload);
  },

  async adminUpdateStaff(payload: {
    staffId: string;
    fullName: string;
    email?: string;
    mobileNumber?: string;
    designation: string;
    classification: SouvenirStaffClassification;
    expiresAt?: string | null;
  }): Promise<void> {
    await invokeSouvenirEdge('admin_update_staff', payload);
  },

  async adminResetStaffPassword(staffId: string, newPassword: string): Promise<void> {
    await invokeSouvenirEdge('admin_reset_staff_password', { staffId, newPassword });
  },

  async adminSetStaffStatus(staffId: string, status: SouvenirStaffStatus): Promise<void> {
    await invokeSouvenirEdge('admin_set_staff_status', { staffId, status });
  },

  async adminRevokeStaffSessions(staffId: string): Promise<void> {
    await invokeSouvenirEdge('admin_revoke_staff_sessions', { staffId });
  },

  async adminUpdateStaffPermissions(params: {
    staffId: string;
    roleId: string;
    permissionKeys: string[];
    adminName: string;
  }): Promise<void> {
    const { error } = await supabase.rpc('rpc_souvenir_admin_update_staff_permissions', {
      p_staff_id: params.staffId,
      p_role_id: params.roleId,
      p_permission_keys: params.permissionKeys,
      p_admin_name: params.adminName,
    });
    if (error) throw new Error(error.message);
  },

  async adminListWaitingQueue(page = 1, pageSize = 50): Promise<{ total: number; items: SouvenirWaitingQueueItem[] }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_waiting_queue', {
      p_page: page,
      p_page_size: pageSize,
    });
    if (error) throw new Error(error.message);
    return { total: Number(data?.total || 0), items: data?.items || [] };
  },

  async adminBulkPublishWaiting(submissionIds: string[], pageId: string | null, adminName: string): Promise<number> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_bulk_publish_waiting', {
      p_submission_ids: submissionIds,
      p_page_id: pageId,
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);
    return Number(data?.publishedCount || 0);
  },

  async adminAssignStaff(params: {
    staffId: string;
    submissionIds?: string[];
    categoryId?: string | null;
    deadline?: string | null;
    notes?: string;
    adminName: string;
  }): Promise<number> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_assign_staff', {
      p_staff_id: params.staffId,
      p_submission_ids: params.submissionIds || null,
      p_category_id: params.categoryId || null,
      p_deadline: params.deadline || null,
      p_notes: params.notes || '',
      p_admin_name: params.adminName,
    });
    if (error) throw new Error(error.message);
    return Number(data?.assignedCount || 0);
  },

  async adminListStaffActivity(params: {
    staffId?: string | null;
    classification?: string | null;
    action?: string | null;
    search?: string | null;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{ total: number; items: SouvenirStaffActivityItem[] }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_admin_staff_activity', {
      p_staff_id: params.staffId || null,
      p_classification: params.classification || null,
      p_action: params.action || null,
      p_search: params.search || null,
      p_date_from: null,
      p_date_to: null,
      p_page: params.page || 1,
      p_page_size: params.pageSize || 40,
    });
    if (error) throw new Error(error.message);
    return { total: Number(data?.total || 0), items: data?.items || [] };
  },

  async adminPermanentDeleteSubmission(submissionId: string, reason: string, adminName: string): Promise<void> {
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new Error('Permanent deletion reason is required.');
    }

    const [{ data: subRow }, { data: attRows }] = await Promise.all([
      supabase
        .from('souvenir_submissions')
        .select('is_deleted')
        .eq('id', submissionId)
        .maybeSingle(),
      supabase
        .from('souvenir_attachments')
        .select('bucket_name, storage_path, thumbnail_path, print_original_path')
        .eq('submission_id', submissionId),
    ]);

    if (!subRow) {
      throw new Error('Submission not found.');
    }

    // Ensure two-step audit integrity if purging directly from Rejected/Active views
    if (!subRow.is_deleted) {
      await this.adminModeratePublish(submissionId, 'soft_delete', {
        reason: cleanReason,
        adminName,
      });
    }

    const { error } = await supabase.rpc('rpc_souvenir_admin_permanent_delete', {
      p_submission_id: submissionId,
      p_reason: cleanReason,
      p_admin_name: adminName,
    });
    if (error) throw new Error(error.message);

    // Best-effort cleanup of stored media files for this submission
    const byBucket: Record<string, string[]> = {};
    for (const a of attRows || []) {
      if (a.bucket_name?.startsWith('souvenir-') && a.storage_path) {
        (byBucket[a.bucket_name] ??= []).push(a.storage_path);
      }
      if (a.thumbnail_path) {
        (byBucket['souvenir-thumbnails'] ??= []).push(a.thumbnail_path);
      }
      if (a.print_original_path) {
        (byBucket['souvenir-images'] ??= []).push(a.print_original_path);
      }
    }
    await Promise.allSettled(
      Object.entries(byBucket).map(([bucket, paths]) =>
        paths.length ? supabase.storage.from(bucket).remove(Array.from(new Set(paths))) : Promise.resolve()
      )
    );
  },

  async adminBulkPermanentDelete(
    submissionIds: string[],
    reason: string,
    adminName: string
  ): Promise<{ deleted: number; errors: string[] }> {
    let deleted = 0;
    const errors: string[] = [];
    for (const id of submissionIds) {
      try {
        await this.adminPermanentDeleteSubmission(id, reason, adminName);
        deleted++;
      } catch (err: any) {
        errors.push(`${id}: ${err?.message || 'Permanent delete failed'}`);
      }
    }
    return { deleted, errors };
  },

  async listNotifications(limit = 40): Promise<{ unreadCount: number; items: SouvenirNotificationItem[] }> {
    const { data, error } = await supabase.rpc('rpc_souvenir_list_notifications', { p_limit: limit });
    if (error) throw new Error(error.message);
    return { unreadCount: Number(data?.unreadCount || 0), items: data?.items || [] };
  },

  async markNotificationsRead(notificationId?: string | null): Promise<void> {
    const { error } = await supabase.rpc('rpc_souvenir_mark_notifications_read', {
      p_notification_id: notificationId || null,
    });
    if (error) throw new Error(error.message);
  },
};
