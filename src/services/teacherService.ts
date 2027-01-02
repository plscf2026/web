/**
 * Teacher ID Cards, Personal Passes, Attendance & Meal Management Service
 * Event: Police Lines School & College, Faridpur – Grand Reunion 2027
 *
 * STRICT CLOUD-ONLY ARCHITECTURE:
 * - Zero localStorage, zero sessionStorage, zero IndexedDB, zero offline caches.
 * - Zero offline transaction queues or fallback databases.
 * - Every read/write goes directly to Supabase with `cache: 'no-store'`.
 * - Private `teacher-assets` bucket with short-lived signed URLs (in-memory only).
 * - Mandatory internet connectivity guard for all mutations & scans.
 */

import JSZip from 'jszip';
import { supabase, isNetworkException } from './supabase';
import {
  TeacherAttendanceRecord,
  TeacherAuditLog,
  TeacherCardBackConfig,
  TeacherCardCustomization,
  TeacherCardTemplate,
  TeacherCardTemplateConfig,
  TeacherEnrichedRow,
  TeacherImportBatch,
  TeacherImportCandidate,
  TeacherInventorySummary,
  TeacherInventoryTx,
  TeacherInventoryTxType,
  TeacherMealRedemption,
  TeacherMealSession,
  TeacherPassRecord,
  TeacherPassStatus,
  TeacherPhotoTransform,
  TeacherRecord,
  TeacherScanLog,
  TeacherSettingsMap,
} from '../types/teacher';

export const TEACHER_ASSETS_BUCKET = 'teacher-assets';

export const DEFAULT_TEACHER_SETTINGS: TeacherSettingsMap = {
  approval_mode_enabled: false,
  inventory_mode: 'independent',
  timezone: 'Asia/Dhaka',
  serial_prefix: 'TCH-2027-',
  event_title: 'Grand Reunion 2027',
  authorized_signature_label: 'Authorized Signature',
  categories: ['Current Teacher', 'Former Teacher', 'Retired Teacher', 'Guest Faculty'],
  designations: [
    'Principal',
    'Former Principal',
    'Vice Principal',
    'Assistant Teacher',
    'Senior Teacher',
    'Lecturer',
    'Headmaster',
    'Other',
  ],
  table_columns: [
    'serial',
    'photo',
    'name',
    'passId',
    'designation',
    'department',
    'category',
    'passStatus',
    'entryStatus',
    'breakfast',
    'lunch',
    'dinner',
    'actions',
  ],
};

export interface TeacherCloudSnapshot {
  rows: TeacherEnrichedRow[];
  deletedRows: TeacherEnrichedRow[];
  sessions: TeacherMealSession[];
  templates: TeacherCardTemplate[];
  inventoryTransactions: TeacherInventoryTx[];
  inventorySummaries: TeacherInventorySummary[];
  scanLogs: TeacherScanLog[];
  auditLogs: TeacherAuditLog[];
  importBatches: TeacherImportBatch[];
  settings: TeacherSettingsMap;
  fetchedAt: string;
}

function assertOnline(): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('INTERNET_CONNECTION_REQUIRED: Active internet connection is required for this operation.');
  }
}

function normalizeName(name: string): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizePhone(phone?: string | null): string {
  return (phone || '').replace(/[^\d]/g, '').slice(-11);
}

function formatError(err: any, fallback: string): string {
  if (isNetworkException(err)) {
    return 'INTERNET_CONNECTION_REQUIRED: Unable to reach cloud database. Please verify connection and refresh before retrying.';
  }
  return err?.message || err?.error || fallback;
}

function mapTeacher(row: any): TeacherRecord {
  const pt = row.photo_transform || {};
  return {
    id: row.id,
    teacherCode: row.teacher_code,
    fullName: row.full_name,
    normalizedName: row.normalized_name,
    designation: row.designation,
    department: row.department,
    category: row.category || 'Current Teacher',
    mobileNumber: row.mobile_number,
    bloodGroup: row.blood_group,
    notes: row.notes,
    currentPhotoPath: row.current_photo_path,
    photoTransform: {
      zoom: Number(pt.zoom ?? 1),
      offsetX: Number(pt.offsetX ?? 0),
      offsetY: Number(pt.offsetY ?? 0),
      rotation: Number(pt.rotation ?? 0),
    },
    signedPhotoUrl: null,
    isDeleted: Boolean(row.is_deleted),
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
    deletionReason: row.deletion_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPass(row: any): TeacherPassRecord {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    passId: row.pass_id,
    token: row.token,
    qrPayload: row.qr_payload,
    status: row.status as TeacherPassStatus,
    isCurrent: Boolean(row.is_current),
    templateId: row.template_id,
    replacedPassId: row.replaced_pass_id,
    reissueReason: row.reissue_reason,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    revokedBy: row.revoked_by,
    revokedAt: row.revoked_at,
    revocationReason: row.revocation_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAttendance(row: any): TeacherAttendanceRecord {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    passId: row.pass_id,
    gateId: row.gate_id,
    operatorId: row.operator_id,
    operatorName: row.operator_name,
    verificationMethod: row.verification_method,
    status: row.status,
    reason: row.reason,
    reversedBy: row.reversed_by,
    reversedAt: row.reversed_at,
    reversalReason: row.reversal_reason,
    checkedInAt: row.checked_in_at,
  };
}

function mapSession(row: any): TeacherMealSession {
  return {
    sessionKey: row.session_key,
    displayNameEn: row.display_name_en,
    displayNameBn: row.display_name_bn,
    isEnabled: Boolean(row.is_enabled),
    isCustom: Boolean(row.is_custom),
    startTime: row.start_time,
    endTime: row.end_time,
    requireEntryBeforeMeal: Boolean(row.require_entry_before_meal),
    defaultEligible: Boolean(row.default_eligible),
    openingStock: Number(row.opening_stock ?? 0),
    lowStockThreshold: Number(row.low_stock_threshold ?? 15),
    sortOrder: Number(row.sort_order ?? 10),
    updatedAt: row.updated_at,
  };
}

function mapRedemption(row: any): TeacherMealRedemption {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    sessionKey: row.session_key,
    passId: row.pass_id,
    counterId: row.counter_id,
    operatorId: row.operator_id,
    operatorName: row.operator_name,
    verificationMethod: row.verification_method,
    status: row.status,
    reason: row.reason,
    reversedBy: row.reversed_by,
    reversedAt: row.reversed_at,
    reversalReason: row.reversal_reason,
    collectedAt: row.collected_at,
  };
}

function mapTemplate(row: any): TeacherCardTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    orientation: row.orientation === 'landscape' ? 'landscape' : 'portrait',
    widthMm: Number(row.width_mm ?? 60),
    heightMm: Number(row.height_mm ?? 90),
    configJson: row.config_json || {},
    backConfigJson: row.back_config_json || {},
    version: Number(row.version ?? 1),
    parentTemplateId: row.parent_template_id,
    isDefault: Boolean(row.is_default),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCustomization(row: any): TeacherCardCustomization {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    templateId: row.template_id,
    overrideJson: row.override_json || {},
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

function mapInvTx(row: any): TeacherInventoryTx {
  return {
    id: row.id,
    sessionKey: row.session_key,
    txType: row.tx_type as TeacherInventoryTxType,
    quantity: Number(row.quantity ?? 0),
    referenceId: row.reference_id,
    reason: row.reason,
    actorId: row.actor_id,
    actorName: row.actor_name,
    createdAt: row.created_at,
  };
}

function mapScanLog(row: any): TeacherScanLog {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    passId: row.pass_id,
    activityType: row.activity_type,
    resultCode: row.result_code,
    isSuccess: Boolean(row.is_success),
    message: row.message,
    gateOrCounter: row.gate_or_counter,
    operatorId: row.operator_id,
    operatorName: row.operator_name,
    verificationMethod: row.verification_method,
    createdAt: row.created_at,
  };
}

function mapAuditLog(row: any): TeacherAuditLog {
  return {
    id: row.id,
    actionType: row.action_type,
    actorId: row.actor_id,
    actorName: row.actor_name,
    teacherId: row.teacher_id,
    passId: row.pass_id,
    previousValues: row.previous_values,
    updatedValues: row.updated_values,
    reason: row.reason,
    referenceId: row.reference_id,
    createdAt: row.created_at,
  };
}

function mapImportBatch(row: any): TeacherImportBatch {
  return {
    id: row.id,
    sourceType: row.source_type,
    fileName: row.file_name,
    totalRows: Number(row.total_rows ?? 0),
    importedCount: Number(row.imported_count ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    failedCount: Number(row.failed_count ?? 0),
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export function formatDhakaDateTime(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export class TeacherService {
  /**
   * Fetch complete authoritative snapshot from Supabase Cloud (zero local cache).
   */
  static async fetchSnapshot(): Promise<TeacherCloudSnapshot> {
    assertOnline();

    const [
      teachersRes,
      passesRes,
      attRes,
      sessionsRes,
      entitlementsRes,
      redemptionsRes,
      templatesRes,
      customsRes,
      invTxRes,
      scanLogsRes,
      auditLogsRes,
      importsRes,
      settingsRes,
    ] = await Promise.all([
      supabase.from('teachers').select('*').order('created_at', { ascending: false }),
      supabase.from('teacher_passes').select('*').order('created_at', { ascending: false }),
      supabase.from('teacher_attendance').select('*').eq('status', 'CHECKED_IN'),
      supabase.from('teacher_meal_sessions').select('*').order('sort_order', { ascending: true }),
      supabase.from('teacher_meal_entitlements').select('*'),
      supabase.from('teacher_meal_redemptions').select('*').eq('status', 'COLLECTED'),
      supabase.from('teacher_card_templates').select('*').order('is_default', { ascending: false }).order('updated_at', { ascending: false }),
      supabase.from('teacher_card_customizations').select('*'),
      supabase.from('teacher_inventory_transactions').select('*').order('created_at', { ascending: false }).limit(2000),
      supabase.from('teacher_scan_logs').select('*').order('created_at', { ascending: false }).limit(400),
      supabase.from('teacher_audit_logs').select('*').order('created_at', { ascending: false }).limit(400),
      supabase.from('teacher_import_batches').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('teacher_settings').select('*'),
    ]);

    const firstError =
      teachersRes.error ||
      passesRes.error ||
      attRes.error ||
      sessionsRes.error;
    if (firstError) {
      throw new Error(formatError(firstError, 'Failed to load Teacher Pass system from cloud database.'));
    }

    const teachers = (teachersRes.data || []).map(mapTeacher);
    const passes = (passesRes.data || []).map(mapPass);
    const attendances = (attRes.data || []).map(mapAttendance);
    const sessions = (sessionsRes.data || []).map(mapSession);
    const entitlements = (entitlementsRes.data || []) as any[];
    const redemptions = (redemptionsRes.data || []).map(mapRedemption);
    const templates = (templatesRes.data || []).map(mapTemplate);
    const customizations = (customsRes.data || []).map(mapCustomization);
    const inventoryTransactions = (invTxRes.data || []).map(mapInvTx);
    const scanLogs = (scanLogsRes.data || []).map(mapScanLog);
    const auditLogs = (auditLogsRes.data || []).map(mapAuditLog);
    const importBatches = (importsRes.data || []).map(mapImportBatch);

    // Fetch short-lived signed URLs for photos from private bucket `teacher-assets`
    const photoPaths = teachers
      .map((t) => t.currentPhotoPath)
      .filter((p): p is string => Boolean(p));

    if (photoPaths.length > 0) {
      try {
        const { data: signedList } = await supabase.storage
          .from(TEACHER_ASSETS_BUCKET)
          .createSignedUrls(photoPaths, 3600);
        if (Array.isArray(signedList)) {
          const urlMap = new Map<string, string>();
          signedList.forEach((item: any) => {
            if (item?.path && item?.signedUrl) {
              urlMap.set(item.path, item.signedUrl);
            }
          });
          teachers.forEach((t) => {
            if (t.currentPhotoPath && urlMap.has(t.currentPhotoPath)) {
              t.signedPhotoUrl = urlMap.get(t.currentPhotoPath) || null;
            }
          });
        }
      } catch {
        // Non-fatal if bucket not provisioned yet
      }
    }

    // Build settings map
    const settings: TeacherSettingsMap = { ...DEFAULT_TEACHER_SETTINGS };
    (settingsRes.data || []).forEach((s: any) => {
      if (s.setting_key && s.setting_value !== undefined) {
        (settings as any)[s.setting_key] = s.setting_value;
      }
    });

    // Index relations by teacherId
    const passesByTeacher = new Map<string, TeacherPassRecord[]>();
    passes.forEach((p) => {
      const list = passesByTeacher.get(p.teacherId) || [];
      list.push(p);
      passesByTeacher.set(p.teacherId, list);
    });

    const attByTeacher = new Map<string, TeacherAttendanceRecord>();
    attendances.forEach((a) => attByTeacher.set(a.teacherId, a));

    const entByTeacher = new Map<string, Record<string, boolean>>();
    entitlements.forEach((e) => {
      const map = entByTeacher.get(e.teacher_id) || {};
      map[e.session_key] = Boolean(e.is_eligible);
      entByTeacher.set(e.teacher_id, map);
    });

    const redByTeacher = new Map<string, Record<string, TeacherMealRedemption | null>>();
    redemptions.forEach((r) => {
      const map = redByTeacher.get(r.teacherId) || {};
      map[r.sessionKey] = r;
      redByTeacher.set(r.teacherId, map);
    });

    const customByTeacher = new Map<string, TeacherCardCustomization>();
    customizations.forEach((c) => customByTeacher.set(c.teacherId, c));

    const allEnriched: TeacherEnrichedRow[] = teachers.map((t) => {
      const allPasses = passesByTeacher.get(t.id) || [];
      const currentPass = allPasses.find((p) => p.isCurrent) || allPasses[0] || null;
      const mealEntitlements: Record<string, boolean> = {};
      const mealRedemptions: Record<string, TeacherMealRedemption | null> = {};
      const tEnt = entByTeacher.get(t.id) || {};
      const tRed = redByTeacher.get(t.id) || {};

      sessions.forEach((s) => {
        mealEntitlements[s.sessionKey] =
          tEnt[s.sessionKey] !== undefined ? tEnt[s.sessionKey] : s.defaultEligible;
        mealRedemptions[s.sessionKey] = tRed[s.sessionKey] || null;
      });

      return {
        teacher: t,
        pass: currentPass,
        allPasses,
        attendance: attByTeacher.get(t.id) || null,
        mealEntitlements,
        mealRedemptions,
        customization: customByTeacher.get(t.id) || null,
      };
    });

    const rows = allEnriched.filter((r) => !r.teacher.isDeleted);
    const deletedRows = allEnriched.filter((r) => r.teacher.isDeleted);
    const inventorySummaries = this.computeInventorySummaries(sessions, rows, inventoryTransactions);

    return {
      rows,
      deletedRows,
      sessions,
      templates,
      inventoryTransactions,
      inventorySummaries,
      scanLogs,
      auditLogs,
      importBatches,
      settings,
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Compute live inventory summaries using the mandated formula:
   * Remaining = Opening + Additional + Transfers In - Transfers Out - Valid Distributed - Wastage - Other Distribution + Signed Adjustments
   */
  static computeInventorySummaries(
    sessions: TeacherMealSession[],
    activeRows: TeacherEnrichedRow[],
    txs: TeacherInventoryTx[]
  ): TeacherInventorySummary[] {
    return sessions.map((s) => {
      const stx = txs.filter((t) => t.sessionKey === s.sessionKey);
      const sum = (types: TeacherInventoryTxType[]) =>
        stx.filter((t) => types.includes(t.txType)).reduce((acc, t) => acc + t.quantity, 0);

      const openingFromTx = sum(['OPENING']);
      const openingStock = s.openingStock + openingFromTx;
      const additionalStock = sum(['ADDITIONAL']);
      const transfersIn = sum(['TRANSFER_IN']);
      const transfersOut = Math.abs(sum(['TRANSFER_OUT']));
      const distributedNet = Math.abs(sum(['DISTRIBUTED']));
      const reversals = sum(['REVERSAL']);
      const validDistributed = Math.max(0, distributedNet - reversals);
      const wastage = Math.abs(sum(['WASTAGE']));
      const otherDistribution = Math.abs(sum(['OTHER_DISTRIBUTION']));
      const adjustments = sum(['ADJUSTMENT']);

      const remainingInventory =
        openingStock +
        additionalStock +
        transfersIn -
        transfersOut -
        validDistributed -
        wastage -
        otherDistribution +
        adjustments;

      const eligibleRows = activeRows.filter((r) => r.mealEntitlements[s.sessionKey]);
      const eligibleTotal = eligibleRows.length;
      const collected = eligibleRows.filter((r) => Boolean(r.mealRedemptions[s.sessionKey])).length;
      const eligibleRemaining = Math.max(0, eligibleTotal - collected);
      const presentNotServed = eligibleRows.filter(
        (r) => Boolean(r.attendance) && !r.mealRedemptions[s.sessionKey]
      ).length;
      const shortageOrSurplus = remainingInventory - eligibleRemaining;

      return {
        sessionKey: s.sessionKey,
        displayNameEn: s.displayNameEn,
        displayNameBn: s.displayNameBn,
        isEnabled: s.isEnabled,
        openingStock,
        additionalStock,
        transfersIn,
        transfersOut,
        distributed: validDistributed,
        wastage,
        otherDistribution,
        adjustments,
        reversals,
        remainingInventory,
        eligibleTotal,
        eligibleRemaining,
        presentNotServed,
        shortageOrSurplus,
        lowStockThreshold: s.lowStockThreshold,
        isLowStock: s.isEnabled && remainingInventory <= s.lowStockThreshold,
      };
    });
  }

  /**
   * Smart Duplicate Detection across existing cloud teacher records.
   */
  static findDuplicateCandidate(
    candidate: { fullName: string; mobileNumber?: string; department?: string; designation?: string },
    existingRows: TeacherEnrichedRow[]
  ): TeacherImportCandidate['duplicateMatch'] | undefined {
    const nName = normalizeName(candidate.fullName);
    const nPhone = normalizePhone(candidate.mobileNumber);
    const nDept = normalizeName(candidate.department || '');
    const nDesig = normalizeName(candidate.designation || '');

    for (const row of existingRows) {
      const rName = normalizeName(row.teacher.fullName);
      const rPhone = normalizePhone(row.teacher.mobileNumber);
      const rDept = normalizeName(row.teacher.department || '');
      const rDesig = normalizeName(row.teacher.designation || '');

      if (nPhone && rPhone && nPhone.length >= 10 && nPhone === rPhone) {
        return {
          teacherId: row.teacher.id,
          fullName: row.teacher.fullName,
          passId: row.pass?.passId,
          reason: `Same mobile number (${row.teacher.mobileNumber})`,
        };
      }
      if (nName && rName && nName === rName) {
        if (nDept && rDept && nDept === rDept) {
          return {
            teacherId: row.teacher.id,
            fullName: row.teacher.fullName,
            passId: row.pass?.passId,
            reason: `Same name & department (${row.teacher.department})`,
          };
        }
        if (nDesig && rDesig && nDesig === rDesig) {
          return {
            teacherId: row.teacher.id,
            fullName: row.teacher.fullName,
            passId: row.pass?.passId,
            reason: `Same name & designation (${row.teacher.designation})`,
          };
        }
        return {
          teacherId: row.teacher.id,
          fullName: row.teacher.fullName,
          passId: row.pass?.passId,
          reason: 'Identical full name (review manually — will not auto-merge)',
        };
      }
    }
    return undefined;
  }

  /**
   * Create individual teacher + unique pass via atomic Supabase RPC.
   */
  static async createTeacherWithPass(input: {
    fullName: string;
    designation?: string;
    department?: string;
    category?: string;
    mobileNumber?: string;
    bloodGroup?: string;
    notes?: string;
    status?: TeacherPassStatus;
    actorId: string;
    actorName: string;
    idempotencyKey?: string;
  }): Promise<{ teacher: TeacherRecord; pass: TeacherPassRecord }> {
    assertOnline();
    const key =
      input.idempotencyKey ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

    const { data, error } = await supabase.rpc('rpc_teacher_create_with_pass', {
      p_full_name: input.fullName.trim(),
      p_designation: input.designation || null,
      p_department: input.department || null,
      p_category: input.category || 'Current Teacher',
      p_mobile_number: input.mobileNumber || null,
      p_blood_group: input.bloodGroup || null,
      p_notes: input.notes || null,
      p_status: input.status || null,
      p_actor_id: input.actorId,
      p_actor_name: input.actorName,
      p_idempotency_key: key,
    });

    if (error || !data?.success) {
      throw new Error(formatError(error || data, 'Failed to create teacher pass.'));
    }
    return {
      teacher: mapTeacher(data.teacher),
      pass: mapPass(data.pass),
    };
  }

  static async updateTeacher(
    teacherId: string,
    updates: Partial<{
      fullName: string;
      designation: string | null;
      department: string | null;
      category: string | null;
      mobileNumber: string | null;
      bloodGroup: string | null;
      notes: string | null;
    }>,
    actorId: string,
    actorName: string
  ): Promise<void> {
    assertOnline();
    const payload: Record<string, any> = { updated_at: new Date().toISOString(), updated_by: actorId };
    if (updates.fullName !== undefined) payload.full_name = updates.fullName.trim();
    if (updates.designation !== undefined) payload.designation = updates.designation || null;
    if (updates.department !== undefined) payload.department = updates.department || null;
    if (updates.category !== undefined) payload.category = updates.category || null;
    if (updates.mobileNumber !== undefined) payload.mobile_number = updates.mobileNumber || null;
    if (updates.bloodGroup !== undefined) payload.blood_group = updates.bloodGroup || null;
    if (updates.notes !== undefined) payload.notes = updates.notes || null;

    const { error } = await supabase.from('teachers').update(payload).eq('id', teacherId);
    if (error) throw new Error(formatError(error, 'Failed to update teacher information.'));

    await supabase.from('teacher_audit_logs').insert({
      action_type: 'TEACHER_UPDATED',
      actor_id: actorId,
      actor_name: actorName,
      teacher_id: teacherId,
      updated_values: payload,
    });
  }

  static async updatePassStatus(
    passIdUuid: string,
    teacherId: string,
    passCode: string,
    newStatus: TeacherPassStatus,
    actorId: string,
    actorName: string,
    reason?: string
  ): Promise<void> {
    assertOnline();
    const payload: Record<string, any> = { status: newStatus, updated_at: new Date().toISOString() };
    if (newStatus === 'APPROVED' || newStatus === 'ACTIVE') {
      payload.approved_by = actorName;
      payload.approved_at = new Date().toISOString();
    }
    if (newStatus === 'REVOKED' || newStatus === 'SUSPENDED') {
      payload.revoked_by = actorName;
      payload.revoked_at = new Date().toISOString();
      payload.revocation_reason = reason || `Status changed to ${newStatus}`;
    }

    const { error } = await supabase.from('teacher_passes').update(payload).eq('id', passIdUuid);
    if (error) throw new Error(formatError(error, 'Failed to update pass status.'));

    await supabase.from('teacher_audit_logs').insert({
      action_type: `PASS_${newStatus}`,
      actor_id: actorId,
      actor_name: actorName,
      teacher_id: teacherId,
      pass_id: passCode,
      reason: reason || null,
      updated_values: { status: newStatus },
    });
  }

  static async reissuePass(
    teacherId: string,
    reason: string,
    actorId: string,
    actorName: string
  ): Promise<{ pass: TeacherPassRecord; revokedPassId?: string }> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_reissue_pass', {
      p_teacher_id: teacherId,
      p_reason: reason || 'Lost card replacement',
      p_actor_id: actorId,
      p_actor_name: actorName,
    });
    if (error || !data?.success) {
      throw new Error(formatError(error || data, 'Failed to reissue teacher pass.'));
    }
    return {
      pass: mapPass(data.pass),
      revokedPassId: data.revoked_pass_id,
    };
  }

  static async softDeleteTeacher(
    teacherId: string,
    reason: string,
    actorId: string,
    actorName: string
  ): Promise<void> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_soft_delete', {
      p_teacher_id: teacherId,
      p_reason: reason || 'Deleted by Super Admin',
      p_actor_id: actorId,
      p_actor_name: actorName,
    });
    if (error || !data?.success) {
      throw new Error(formatError(error || data, 'Failed to delete teacher pass.'));
    }
  }

  static async restoreTeacher(
    teacherId: string,
    reason: string,
    actorId: string,
    actorName: string
  ): Promise<void> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_restore', {
      p_teacher_id: teacherId,
      p_reason: reason || 'Restored from Deleted Passes',
      p_actor_id: actorId,
      p_actor_name: actorName,
    });
    if (error || !data?.success) {
      throw new Error(formatError(error || data, 'Failed to restore teacher record.'));
    }
  }

  /**
   * Upload teacher photo to private Supabase Storage bucket `teacher-assets`.
   */
  static async uploadTeacherPhoto(
    teacherId: string,
    passId: string | undefined,
    file: File,
    transform: TeacherPhotoTransform,
    actorId: string,
    actorName: string
  ): Promise<string> {
    assertOnline();
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      throw new Error('Only JPG, PNG, and WebP photographs are allowed.');
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('Photograph size must be 5 MB or less.');
    }

    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `photos/${teacherId}/${Date.now()}.${ext}`;

    const { error: uploadErr } = await supabase.storage
      .from(TEACHER_ASSETS_BUCKET)
      .upload(path, file, {
        cacheControl: 'no-store',
        contentType: file.type,
        upsert: false,
      });

    if (uploadErr) {
      throw new Error(formatError(uploadErr, 'Failed to upload photograph to private cloud storage.'));
    }

    await supabase.from('teacher_photos').update({ is_current: false }).eq('teacher_id', teacherId);
    await supabase.from('teacher_photos').insert({
      teacher_id: teacherId,
      storage_path: path,
      mime_type: file.type,
      file_size: file.size,
      transform_settings: transform,
      is_current: true,
      uploaded_by: actorName,
    });

    await supabase
      .from('teachers')
      .update({
        current_photo_path: path,
        photo_transform: transform,
        updated_by: actorId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', teacherId);

    await supabase.from('teacher_audit_logs').insert({
      action_type: 'PHOTO_UPDATED',
      actor_id: actorId,
      actor_name: actorName,
      teacher_id: teacherId,
      pass_id: passId || null,
      updated_values: { storage_path: path, transform },
    });

    return path;
  }

  static async removeTeacherPhoto(
    teacherId: string,
    passId: string | undefined,
    actorId: string,
    actorName: string
  ): Promise<void> {
    assertOnline();
    await supabase.from('teacher_photos').update({ is_current: false }).eq('teacher_id', teacherId);
    await supabase
      .from('teachers')
      .update({ current_photo_path: null, updated_by: actorId, updated_at: new Date().toISOString() })
      .eq('id', teacherId);
    await supabase.from('teacher_audit_logs').insert({
      action_type: 'PHOTO_REMOVED',
      actor_id: actorId,
      actor_name: actorName,
      teacher_id: teacherId,
      pass_id: passId || null,
    });
  }

  static async updatePhotoTransform(
    teacherId: string,
    transform: TeacherPhotoTransform,
    actorId: string
  ): Promise<void> {
    assertOnline();
    const { error } = await supabase
      .from('teachers')
      .update({ photo_transform: transform, updated_by: actorId, updated_at: new Date().toISOString() })
      .eq('id', teacherId);
    if (error) throw new Error(formatError(error, 'Failed to save photo positioning.'));
  }

  /**
   * Scanner & Manual Verification RPCs
   */
  static async verifyPassOnServer(code: string, token?: string): Promise<any> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_verify_pass', {
      p_code: code,
      p_token: token || null,
    });
    if (error) throw new Error(formatError(error, 'Unable to verify teacher pass.'));
    return data;
  }

  static async checkInTeacher(params: {
    code: string;
    token?: string;
    gateId?: string;
    operatorId: string;
    operatorName: string;
    method?: 'QR_SCAN' | 'MANUAL';
    reason?: string;
  }): Promise<any> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_check_in', {
      p_code: params.code,
      p_token: params.token || null,
      p_gate_id: params.gateId || 'Main Gate',
      p_operator_id: params.operatorId,
      p_operator_name: params.operatorName,
      p_method: params.method || 'QR_SCAN',
      p_reason: params.reason || null,
    });
    if (error) throw new Error(formatError(error, 'Unable to record teacher entry.'));
    return data;
  }

  static async redeemMeal(params: {
    code: string;
    sessionKey: string;
    token?: string;
    counterId?: string;
    operatorId: string;
    operatorName: string;
    method?: 'QR_SCAN' | 'MANUAL';
    reason?: string;
  }): Promise<any> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_redeem_meal', {
      p_code: params.code,
      p_session_key: params.sessionKey,
      p_token: params.token || null,
      p_counter_id: params.counterId || 'Teacher Counter',
      p_operator_id: params.operatorId,
      p_operator_name: params.operatorName,
      p_method: params.method || 'QR_SCAN',
      p_reason: params.reason || null,
    });
    if (error) throw new Error(formatError(error, 'Unable to record meal redemption.'));
    return data;
  }

  static async reverseTransaction(
    kind: 'ATTENDANCE' | 'MEAL',
    recordId: string,
    reason: string,
    actorId: string,
    actorName: string
  ): Promise<void> {
    assertOnline();
    const { data, error } = await supabase.rpc('rpc_teacher_reverse_transaction', {
      p_kind: kind,
      p_record_id: recordId,
      p_reason: reason,
      p_actor_id: actorId,
      p_actor_name: actorName,
    });
    if (error || !data?.success) {
      throw new Error(formatError(error || data, 'Failed to reverse transaction.'));
    }
  }

  /**
   * Meal Sessions & Eligibility
   */
  static async saveMealSession(session: Partial<TeacherMealSession> & { sessionKey: string }, actorName: string): Promise<void> {
    assertOnline();
    const { error } = await supabase.from('teacher_meal_sessions').upsert({
      session_key: session.sessionKey.toLowerCase().trim().replace(/\s+/g, '_'),
      display_name_en: session.displayNameEn || session.sessionKey,
      display_name_bn: session.displayNameBn || session.displayNameEn || session.sessionKey,
      is_enabled: session.isEnabled ?? true,
      is_custom: session.isCustom ?? false,
      start_time: session.startTime || null,
      end_time: session.endTime || null,
      require_entry_before_meal: session.requireEntryBeforeMeal ?? false,
      default_eligible: session.defaultEligible ?? true,
      opening_stock: session.openingStock ?? 0,
      low_stock_threshold: session.lowStockThreshold ?? 15,
      sort_order: session.sortOrder ?? 10,
      updated_by: actorName,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(formatError(error, 'Failed to save meal session.'));
  }

  static async setTeacherMealEligibility(
    teacherIds: string[],
    sessionKey: string,
    isEligible: boolean,
    actorId: string,
    actorName: string
  ): Promise<void> {
    assertOnline();
    const rows = teacherIds.map((teacher_id) => ({
      teacher_id,
      session_key: sessionKey,
      is_eligible: isEligible,
      updated_by: actorName,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await supabase
      .from('teacher_meal_entitlements')
      .upsert(rows, { onConflict: 'teacher_id,session_key' });
    if (error) throw new Error(formatError(error, 'Failed to update meal eligibility.'));

    await supabase.from('teacher_audit_logs').insert({
      action_type: 'MEAL_ELIGIBILITY_UPDATED',
      actor_id: actorId,
      actor_name: actorName,
      updated_values: { sessionKey, isEligible, count: teacherIds.length },
    });
  }

  /**
   * Inventory Transactions
   */
  static async recordInventoryTx(params: {
    sessionKey: string;
    txType: TeacherInventoryTxType;
    quantity: number;
    reason: string;
    actorId: string;
    actorName: string;
  }): Promise<void> {
    assertOnline();
    if (!params.reason.trim()) {
      throw new Error('Reason is required for inventory adjustments.');
    }
    const { error } = await supabase.from('teacher_inventory_transactions').insert({
      session_key: params.sessionKey,
      tx_type: params.txType,
      quantity: params.quantity,
      reason: params.reason.trim(),
      actor_id: params.actorId,
      actor_name: params.actorName,
    });
    if (error) throw new Error(formatError(error, 'Failed to record inventory transaction.'));

    await supabase.from('teacher_audit_logs').insert({
      action_type: 'INVENTORY_UPDATED',
      actor_id: params.actorId,
      actor_name: params.actorName,
      reason: params.reason.trim(),
      updated_values: { sessionKey: params.sessionKey, txType: params.txType, quantity: params.quantity },
    });
  }

  /**
   * Templates & Customizations
   */
  static async saveTemplate(
    tpl: {
      id?: string;
      name: string;
      description?: string;
      orientation: 'portrait' | 'landscape';
      widthMm: number;
      heightMm: number;
      configJson: TeacherCardTemplateConfig;
      backConfigJson: TeacherCardBackConfig;
      isDefault?: boolean;
      version?: number;
      parentTemplateId?: string | null;
    },
    actorId: string,
    actorName: string
  ): Promise<TeacherCardTemplate> {
    assertOnline();
    if (tpl.isDefault) {
      await supabase.from('teacher_card_templates').update({ is_default: false }).neq('id', tpl.id || '00000000-0000-0000-0000-000000000000');
    }
    const payload: any = {
      name: tpl.name.trim(),
      description: tpl.description || null,
      orientation: tpl.orientation,
      width_mm: tpl.widthMm,
      height_mm: tpl.heightMm,
      config_json: tpl.configJson,
      back_config_json: tpl.backConfigJson,
      is_default: Boolean(tpl.isDefault),
      version: (tpl.version || 0) + 1,
      parent_template_id: tpl.parentTemplateId || null,
      created_by: actorName,
      updated_at: new Date().toISOString(),
    };
    const q = tpl.id
      ? supabase.from('teacher_card_templates').update(payload).eq('id', tpl.id).select().single()
      : supabase.from('teacher_card_templates').insert(payload).select().single();
    const { data, error } = await q;
    if (error) throw new Error(formatError(error, 'Failed to save card template.'));

    await supabase.from('teacher_audit_logs').insert({
      action_type: 'TEMPLATE_SAVED',
      actor_id: actorId,
      actor_name: actorName,
      updated_values: { templateName: tpl.name, version: data.version, isDefault: tpl.isDefault },
    });

    return mapTemplate(data);
  }

  static async applyTemplateToTeachers(templateId: string, teacherIds: string[], actorId: string, actorName: string): Promise<void> {
    assertOnline();
    const { error } = await supabase
      .from('teacher_passes')
      .update({ template_id: templateId, updated_at: new Date().toISOString() })
      .in('teacher_id', teacherIds)
      .eq('is_current', true);
    if (error) throw new Error(formatError(error, 'Failed to apply template to selected passes.'));

    await supabase.from('teacher_audit_logs').insert({
      action_type: 'TEMPLATE_APPLIED',
      actor_id: actorId,
      actor_name: actorName,
      updated_values: { templateId, count: teacherIds.length },
    });
  }

  static async saveTeacherCustomization(
    teacherId: string,
    overrideJson: Partial<TeacherCardTemplateConfig>,
    templateId: string | null,
    actorName: string
  ): Promise<void> {
    assertOnline();
    const { error } = await supabase.from('teacher_card_customizations').upsert(
      {
        teacher_id: teacherId,
        template_id: templateId,
        override_json: overrideJson,
        updated_by: actorName,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'teacher_id' }
    );
    if (error) throw new Error(formatError(error, 'Failed to save individual card customization.'));
  }

  static async resetTeacherCustomization(teacherId: string): Promise<void> {
    assertOnline();
    const { error } = await supabase.from('teacher_card_customizations').delete().eq('teacher_id', teacherId);
    if (error) throw new Error(formatError(error, 'Failed to reset individual card customization.'));
  }

  /**
   * Cloud Settings
   */
  static async saveSetting(key: keyof TeacherSettingsMap, value: any, actorId: string, actorName: string): Promise<void> {
    assertOnline();
    const { error } = await supabase.from('teacher_settings').upsert({
      setting_key: key,
      setting_value: value,
      updated_by: actorName,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(formatError(error, 'Failed to save setting to cloud.'));
    await supabase.from('teacher_audit_logs').insert({
      action_type: 'SETTINGS_UPDATED',
      actor_id: actorId,
      actor_name: actorName,
      updated_values: { key, value },
    });
  }

  /**
   * Import Batch Logging
   */
  static async createImportBatch(sourceType: TeacherImportBatch['sourceType'], fileName: string | null, totalRows: number, actorName: string): Promise<string> {
    assertOnline();
    const { data, error } = await supabase
      .from('teacher_import_batches')
      .insert({
        source_type: sourceType,
        file_name: fileName,
        total_rows: totalRows,
        status: 'IN_PROGRESS',
        created_by: actorName,
      })
      .select('id')
      .single();
    if (error) throw new Error(formatError(error, 'Failed to create cloud import batch.'));
    return data.id;
  }

  static async finalizeImportBatch(
    batchId: string,
    stats: { imported: number; duplicate: number; failed: number },
    records: Array<{ rowNumber: number; rawData: any; status: string; teacherId?: string; passId?: string; error?: string }>
  ): Promise<void> {
    assertOnline();
    if (records.length > 0) {
      await supabase.from('teacher_import_records').insert(
        records.map((r) => ({
          batch_id: batchId,
          row_number: r.rowNumber,
          raw_data: r.rawData,
          status: r.status,
          teacher_id: r.teacherId || null,
          pass_id: r.passId || null,
          error_message: r.error || null,
        }))
      );
    }
    const status = stats.failed > 0 ? (stats.imported > 0 ? 'PARTIAL' : 'FAILED') : 'COMPLETED';
    await supabase
      .from('teacher_import_batches')
      .update({
        imported_count: stats.imported,
        duplicate_count: stats.duplicate,
        failed_count: stats.failed,
        status,
        completed_at: new Date().toISOString(),
      })
      .eq('id', batchId);
  }

  /**
   * Multi-format File Parser (CSV, TSV, Excel .xlsx XML via JSZip, Word .docx XML via JSZip, pasted lines)
   * Pure in-memory parsing — zero local storage!
   */
  static async parseImportFile(file: File): Promise<{
    sourceType: 'CSV' | 'EXCEL' | 'WORD';
    headers: string[];
    rows: Record<string, string>[];
  }> {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';

    if (ext === 'csv' || ext === 'txt' || file.type.includes('csv') || file.type.includes('text')) {
      const text = await file.text();
      return { sourceType: 'CSV', ...parseDelimitedText(text) };
    }

    if (ext === 'docx') {
      const buf = await file.arrayBuffer();
      const zip = await JSZip.loadAsync(buf);
      const docXml = await zip.file('word/document.xml')?.async('text');
      if (!docXml) throw new Error('Invalid Word (.docx) file — could not read document.xml.');
      return { sourceType: 'WORD', ...parseDocxXml(docXml) };
    }

    if (ext === 'xlsx') {
      const buf = await file.arrayBuffer();
      const zip = await JSZip.loadAsync(buf);
      const sharedStringsXml = await zip.file('xl/sharedStrings.xml')?.async('text');
      const sheetXml = await zip.file('xl/worksheets/sheet1.xml')?.async('text');
      if (!sheetXml) throw new Error('Invalid Excel (.xlsx) file — could not read sheet1.xml.');
      return { sourceType: 'EXCEL', ...parseXlsxXml(sheetXml, sharedStringsXml || '') };
    }

    // Fallback for plain text / .xls exported as TSV
    const text = await file.text();
    return { sourceType: ext === 'xls' ? 'EXCEL' : 'CSV', ...parseDelimitedText(text) };
  }

  static parsePastedLines(text: string): TeacherImportCandidate[] {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:\d+[\.\)\-]|[•\-\*▪])\s*/, '').trim())
      .filter(Boolean);

    return lines.map((line, i) => {
      const parts = line.split(/[\t,;]/).map((p) => p.trim());
      return {
        tempId: `paste-${Date.now()}-${i}`,
        rowNumber: i + 1,
        fullName: parts[0] || '',
        designation: parts[1] || '',
        department: parts[2] || '',
        mobileNumber: parts[3] || '',
        category: parts[4] || '',
        bloodGroup: parts[5] || '',
        validationStatus: parts[0] ? 'VALID' : 'INVALID',
        errorMessage: parts[0] ? undefined : 'Name is required',
      };
    });
  }

  /**
   * Real-time Supabase Subscription with clean teardown.
   */
  static subscribeRealtime(onChange: (table: string) => void): () => void {
    const channel = supabase
      .channel('plscf-teacher-pass-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teachers' }, () => onChange('teachers'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_passes' }, () => onChange('teacher_passes'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_attendance' }, () => onChange('teacher_attendance'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_meal_sessions' }, () => onChange('teacher_meal_sessions'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_meal_entitlements' }, () => onChange('teacher_meal_entitlements'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_meal_redemptions' }, () => onChange('teacher_meal_redemptions'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_inventory_transactions' }, () => onChange('teacher_inventory_transactions'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'teacher_scan_logs' }, () => onChange('teacher_scan_logs'))
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch {
        // ignore
      }
    };
  }
}

// ============================================================================
// Pure In-Memory Parsing Helpers (CSV / TSV / XLSX XML / DOCX XML)
// ============================================================================

function parseCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseDelimitedText(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const cleaned = text.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const firstCells = parseCsvLine(lines[0], delimiter);
  const looksLikeHeader = firstCells.some((c) =>
    /name|নাম|designation|পদবি|department|বিভাগ|mobile|phone|ফোন|category|blood/i.test(c)
  );
  const headers = looksLikeHeader ? firstCells : firstCells.map((_, idx) => (idx === 0 ? 'Full Name' : `Column ${idx + 1}`));
  const startIdx = looksLikeHeader ? 1 : 0;
  const rows = lines.slice(startIdx).map((line) => {
    const cells = parseCsvLine(line, delimiter);
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cells[i] || '';
    });
    return obj;
  });
  return { headers, rows };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseDocxXml(xml: string): { headers: string[]; rows: Record<string, string>[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');

  // Prefer tables if present
  const tables = Array.from(doc.getElementsByTagName('w:tbl'));
  if (tables.length > 0) {
    const trs = Array.from(tables[0].getElementsByTagName('w:tr'));
    const tableRows = trs.map((tr) =>
      Array.from(tr.getElementsByTagName('w:tc')).map((tc) =>
        Array.from(tc.getElementsByTagName('w:t'))
          .map((t) => t.textContent || '')
          .join('')
          .trim()
      )
    );
    if (tableRows.length > 0) {
      const headers = tableRows[0].map((h, i) => h || `Column ${i + 1}`);
      const rows = tableRows.slice(1).map((cells) => {
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
          obj[h] = cells[i] || '';
        });
        return obj;
      });
      return { headers, rows };
    }
  }

  // Otherwise extract paragraphs / numbered / bullet lists
  const paragraphs = Array.from(doc.getElementsByTagName('w:p'))
    .map((p) =>
      Array.from(p.getElementsByTagName('w:t'))
        .map((t) => t.textContent || '')
        .join('')
        .replace(/^\s*(?:\d+[\.\)\-]|[•\-\*▪])\s*/, '')
        .trim()
    )
    .filter(Boolean);

  return {
    headers: ['Full Name'],
    rows: paragraphs.map((p) => ({ 'Full Name': decodeXmlEntities(p) })),
  };
}

function parseXlsxXml(sheetXml: string, sharedStringsXml: string): { headers: string[]; rows: Record<string, string>[] } {
  const parser = new DOMParser();
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const ssDoc = parser.parseFromString(sharedStringsXml, 'application/xml');
    Array.from(ssDoc.getElementsByTagName('si')).forEach((si) => {
      const text = Array.from(si.getElementsByTagName('t'))
        .map((t) => t.textContent || '')
        .join('');
      sharedStrings.push(text);
    });
  }

  const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
  const rowEls = Array.from(sheetDoc.getElementsByTagName('row'));
  const matrix: string[][] = rowEls.map((rowEl) => {
    const cells = Array.from(rowEl.getElementsByTagName('c'));
    const out: string[] = [];
    cells.forEach((c) => {
      const ref = c.getAttribute('r') || '';
      const colLetters = ref.replace(/\d+/g, '');
      let colIdx = 0;
      for (let i = 0; i < colLetters.length; i++) {
        colIdx = colIdx * 26 + (colLetters.charCodeAt(i) - 64);
      }
      colIdx = Math.max(0, colIdx - 1);
      const t = c.getAttribute('t');
      let value = '';
      if (t === 's') {
        const idx = Number(c.getElementsByTagName('v')[0]?.textContent || 0);
        value = sharedStrings[idx] || '';
      } else if (t === 'inlineStr') {
        value = c.getElementsByTagName('t')[0]?.textContent || '';
      } else {
        value = c.getElementsByTagName('v')[0]?.textContent || '';
      }
      out[colIdx] = value.trim();
    });
    return out;
  }).filter((r) => r.some((v) => v && v.trim()));

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h, i) => h || `Column ${i + 1}`);
  const rows = matrix.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = cells[i] || '';
    });
    return obj;
  });
  return { headers, rows };
}

export function mapCandidateColumn(headers: string[], patterns: RegExp[]): string {
  return headers.find((h) => patterns.some((re) => re.test(h))) || '';
}
