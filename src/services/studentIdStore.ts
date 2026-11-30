/**
 * Police Lines School & College, Faridpur - Grand Reunion 2026
 * Current Student ID Management & Secure Verification Engine
 *
 * Single Source of Truth: Supabase `current_student_ids` table & SECURITY DEFINER RPCs.
 * Zero LocalStorage persistence, zero hardcoded seed fallback.
 */

import { CurrentStudentIdRecord, StudentIdStatus, StudentIdVerificationResult } from '../types';
import { verifyStudentIdAgainstRecords } from '../utils/rules';
import { EventStore } from './eventStore';
import { supabase } from './supabase';

function toStudentIdDbRow(r: CurrentStudentIdRecord) {
  return {
    id: r.id,
    student_id: r.studentId,
    student_name: r.studentName || null,
    class_name: r.className,
    academic_year: r.academicYear || '2026',
    status: r.status,
    verification_status: r.verificationStatus,
    used_registration_id: r.usedRegistrationId || null,
    reserved_until: r.reservedUntil || null,
    created_at: r.createdAt,
    updated_at: r.updatedAt,
  };
}

function fromStudentIdDbRow(row: any): CurrentStudentIdRecord {
  return {
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name || undefined,
    className: row.class_name,
    academicYear: row.academic_year || '2026',
    status: row.status,
    verificationStatus: row.verification_status,
    usedRegistrationId: row.used_registration_id || undefined,
    reservedUntil: row.reserved_until || undefined,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export interface CsvParseResult {
  totalRows: number;
  validRecords: CurrentStudentIdRecord[];
  duplicateCount: number;
  invalidCount: number;
  errorRows: string[];
}

export class StudentIdService {
  /**
   * Batch size for paginated fetches.
   * Supabase PostgREST enforces a max-rows ceiling (default 1 000) per request.
   * We fetch in pages of 1 000 and concatenate until the server returns fewer rows
   * than requested, which signals the end of the dataset.
   */
  private static readonly FETCH_PAGE_SIZE = 1000;

  /**
   * Fetch ALL Student ID records from Supabase using range-based pagination.
   *
   * PostgREST silently truncates results at 1 000 rows when `.range()` is not
   * used.  This method loops in pages of 1 000 until every row is retrieved,
   * guaranteeing the dashboard displays the true database count (e.g. 4 227).
   */
  static async fetchAllStudentIds(): Promise<{
    success: boolean;
    data: CurrentStudentIdRecord[];
    error?: string;
  }> {
    try {
      const allRows: any[] = [];
      let offset = 0;

      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { data, error } = await supabase
          .from('current_student_ids')
          .select('*')
          .order('student_id', { ascending: true })
          .range(offset, offset + this.FETCH_PAGE_SIZE - 1);

        if (error) {
          console.warn('[StudentIdService] Supabase fetch error:', error.message);
          return { success: false, data: [], error: error.message };
        }

        const page = Array.isArray(data) ? data : [];
        allRows.push(...page);

        // Fewer rows than the page size means we've reached the last page.
        if (page.length < this.FETCH_PAGE_SIZE) break;

        offset += this.FETCH_PAGE_SIZE;
      }

      const records = allRows.map(fromStudentIdDbRow);
      return { success: true, data: records };
    } catch (err: any) {
      const msg = err?.message || 'Unable to connect to Supabase database.';
      console.warn('[StudentIdService] Supabase fetch exception:', msg);
      return { success: false, data: [], error: msg };
    }
  }

  /**
   * Fetch all Student ID records from Supabase (convenience wrapper).
   */
  static async syncWithSupabase(): Promise<CurrentStudentIdRecord[]> {
    const res = await this.fetchAllStudentIds();
    return res.data;
  }

  /**
   * Compute KPI Metrics from a list of Student ID records fetched from Supabase.
   */
  static computeMetrics(list: CurrentStudentIdRecord[]) {
    const now = Date.now();

    let available = 0;
    let reserved = 0;
    let used = 0;
    let inactive = 0;

    list.forEach((r) => {
      if (r.status === 'INACTIVE') {
        inactive++;
      } else if (r.verificationStatus === 'USED') {
        used++;
      } else if (
        r.verificationStatus === 'RESERVED' &&
        r.reservedUntil &&
        new Date(r.reservedUntil).getTime() > now
      ) {
        reserved++;
      } else {
        available++;
      }
    });

    return {
      total: list.length,
      available,
      reserved,
      used,
      inactive,
    };
  }

  /**
   * Backward-compatible metrics helper.
   */
  static getMetrics(list: CurrentStudentIdRecord[] = []) {
    return this.computeMetrics(list);
  }

  /**
   * Synchronous verification stub (no localStorage/seed fallback).
   * Registration & verification flows must use `verifyStudentIdAsync`.
   */
  static verifyStudentId(studentId: string): StudentIdVerificationResult {
    return verifyStudentIdAgainstRecords(studentId, []);
  }

  /**
   * Verify Student ID asynchronously against Supabase SECURITY DEFINER RPC `rpc_verify_student_id`.
   */
  static async verifyStudentIdAsync(studentId: string): Promise<StudentIdVerificationResult> {
    const cleanId = (studentId || '').trim().toUpperCase();
    if (!cleanId) {
      return {
        success: false,
        status: 'NOT_FOUND',
        messageEn: 'Please enter a valid Student ID.',
        messageBn: 'অনুগ্রহ করে একটি সঠিক স্টুডেন্ট আইডি প্রদান করুন।',
      };
    }

    try {
      const { data, error } = await supabase.rpc('rpc_verify_student_id', {
        p_student_id: cleanId,
      });

      if (error) {
        console.warn('[StudentIdService] rpc_verify_student_id error:', error.message);
        return {
          success: false,
          status: 'NOT_FOUND',
          isNetworkError: true,
          messageEn: 'Unable to reach verification server. Please check your connection and try again.',
          messageBn: 'যাচাইকরণ সার্ভারের সাথে সংযোগ করা যাচ্ছে না। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
        };
      }

      if (data) {
        if (data.status === 'INACTIVE') {
          return {
            success: false,
            status: 'INACTIVE',
            messageEn: 'This Student ID Is Currently Inactive. Please contact the Help Desk.',
            messageBn: 'এই স্টুডেন্ট আইডিটি বর্তমানে নিষ্ক্রিয়। অনুগ্রহ করে হেল্পডেস্কে যোগাযোগ করুন।',
          };
        }
        if (data.status === 'ALREADY_USED') {
          return {
            success: false,
            status: 'ALREADY_USED',
            messageEn: 'This Student ID Is Already Taken.',
            messageBn: 'এই স্টুডেন্ট আইডিটি দিয়ে ইতোমধ্যে সফলভাবে নিবন্ধন সম্পন্ন হয়েছে।',
          };
        }
        if (data.status === 'RESERVED') {
          return {
            success: false,
            status: 'RESERVED',
            messageEn: 'This Student ID Is Currently Reserved for an active registration session.',
            messageBn: 'এই স্টুডেন্ট আইডিটির জন্য বর্তমানে একটি পেমেন্ট সেশন চলমান রয়েছে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করুন।',
          };
        }
        if (data.success && data.status === 'AVAILABLE') {
          return {
            success: true,
            status: 'AVAILABLE',
            messageEn: 'Student ID Verified Successfully',
            messageBn: 'স্টুডেন্ট আইডি সফলভাবে যাচাই সম্পন্ন হয়েছে',
            record: {
              studentId: data.student_id || cleanId,
              studentName: data.student_name || undefined,
              className: data.class_name,
              academicYear: data.academic_year,
            },
          };
        }
      }

      return {
        success: false,
        status: 'NOT_FOUND',
        messageEn: 'Student ID Not Found. Please check your ID or contact the Help Desk.',
        messageBn: 'স্টুডেন্ট আইডি খুঁজে পাওয়া যায়নি। অনুগ্রহ করে আপনার আইডি যাচাই করুন অথবা হেল্পডেস্কে যোগাযোগ করুন।',
      };
    } catch (e) {
      console.warn('[StudentIdService] rpc_verify_student_id exception:', e);
      return {
        success: false,
        status: 'NOT_FOUND',
        isNetworkError: true,
        messageEn: 'Unable to reach verification server. Please check your connection and try again.',
        messageBn: 'যাচাইকরণ সার্ভারের সাথে সংযোগ করা যাচ্ছে না। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
      };
    }
  }

  /**
   * Atomically reserve Student ID in Supabase when student proceeds to payment.
   */
  static reserveStudentId(studentId: string, durationMinutes = 15): boolean {
    const cleanId = (studentId || '').trim().toUpperCase();
    if (!cleanId) return false;

    supabase
      .rpc('rpc_reserve_student_id', {
        p_student_id: cleanId,
        p_reservation_minutes: durationMinutes,
      })
      .then(undefined, (e) => console.warn('[StudentIdStore] rpc_reserve_student_id error:', e));

    return true;
  }

  /**
   * Release reservation back to AVAILABLE in Supabase if checkout session is cancelled.
   */
  static releaseReservation(studentId: string): boolean {
    const cleanId = (studentId || '').trim().toUpperCase();
    if (!cleanId) return false;

    supabase
      .rpc('rpc_release_student_id_reservation', {
        p_student_id: cleanId,
      })
      .then(undefined, (e) => console.warn('[StudentIdStore] rpc_release_student_id_reservation error:', e));

    return true;
  }

  /**
   * Record audit log when Student ID is marked USED by server-verified payment RPCs.
   */
  static markStudentIdUsed(studentId: string, registrationId: string): boolean {
    const cleanId = (studentId || '').trim().toUpperCase();
    if (!cleanId) return false;

    EventStore.recordAuditHistory({
      adminId: 'SYSTEM_PAYMENT',
      adminName: 'Payment Gateway Finalizer',
      entityType: 'STUDENT_ID',
      entityId: cleanId,
      action: 'MARK_STUDENT_ID_USED',
      previousValue: 'RESERVED',
      newValue: `USED (${registrationId})`,
      reason: `Current student registration verified & paid: ${registrationId}`,
    });

    return true;
  }

  /**
   * Add a single Student ID directly to Supabase `current_student_ids`.
   */
  static async addStudentIdAsync(
    input: {
      studentId: string;
      studentName?: string;
      className: string;
      academicYear?: string;
    },
    adminEmail = 'superadmin'
  ): Promise<{ success: boolean; error?: string; record?: CurrentStudentIdRecord }> {
    const cleanId = (input.studentId || '').trim().toUpperCase();
    if (!cleanId) return { success: false, error: 'Student ID cannot be empty.' };
    if (!input.className?.trim()) return { success: false, error: 'Class name is required.' };

    const now = new Date().toISOString();
    const newRecord: CurrentStudentIdRecord = {
      id: `SID-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      studentId: cleanId,
      studentName: input.studentName?.trim() || undefined,
      className: input.className.trim(),
      academicYear: input.academicYear?.trim() || '2026',
      status: 'ACTIVE',
      verificationStatus: 'AVAILABLE',
      createdAt: now,
      updatedAt: now,
    };

    try {
      const dbRow = toStudentIdDbRow(newRecord);
      const { data, error } = await supabase
        .from('current_student_ids')
        .insert(dbRow)
        .select()
        .single();

      if (error) {
        if (error.code === '23505' || error.message?.toLowerCase().includes('duplicate')) {
          return {
            success: false,
            error: `Student ID "${cleanId}" already exists in database.`,
          };
        }
        return {
          success: false,
          error: error.message || 'Failed to save Student ID to Supabase.',
        };
      }

      const savedRecord = data ? fromStudentIdDbRow(data) : newRecord;

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: cleanId,
        action: 'ADD_STUDENT_ID',
        newValue: `${cleanId} (${savedRecord.className})`,
        reason: 'Manual student ID provisioned by Super Admin',
      });

      return { success: true, record: savedRecord };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network error while saving Student ID to Supabase.',
      };
    }
  }

  /**
   * Parse CSV/text content into validated Student ID records (pure parsing, no storage).
   */
  static parseCSV(csvContent: string): CsvParseResult {
    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    let duplicateCount = 0;
    let invalidCount = 0;
    const errorRows: string[] = [];
    const validRecords: CurrentStudentIdRecord[] = [];
    const seenIds = new Set<string>();

    let colId = 0;
    let colName = 1;
    let colClass = 2;
    let colYear = 3;
    let isHeader = false;

    if (lines.length > 0) {
      const headerParts = lines[0]
        .split(/[,;\t]/)
        .map((p) => p.trim().toLowerCase().replace(/^["']|["']$/g, ''));
      isHeader = headerParts.some(
        (p) =>
          p.includes('student') ||
          p.includes('id') ||
          p.includes('name') ||
          p.includes('class') ||
          p.includes('year')
      );
      if (isHeader) {
        headerParts.forEach((h, idx) => {
          if (h.includes('student_id') || h.includes('studentid') || (h.includes('id') && !h.includes('name'))) {
            colId = idx;
          } else if (h.includes('student_name') || h.includes('studentname') || h.includes('name')) {
            colName = idx;
          } else if (h.includes('class')) {
            colClass = idx;
          } else if (h.includes('year')) {
            colYear = idx;
          }
        });
      }
    }

    const startIndex = isHeader ? 1 : 0;
    const now = new Date().toISOString();

    for (let i = startIndex; i < lines.length; i++) {
      const line = lines[i];
      const parts = line.split(/[,;\t]/).map((p) => p.trim().replace(/^["']|["']$/g, ''));
      const studentId = parts[colId]?.toUpperCase();
      const studentName = colName >= 0 && parts[colName] ? parts[colName] : undefined;
      const className = colClass >= 0 && parts[colClass] ? parts[colClass] : 'Class 10';
      const academicYear = colYear >= 0 && parts[colYear] ? parts[colYear] : '2026';

      if (!studentId || studentId.length < 3) {
        invalidCount++;
        errorRows.push(`Row ${i + 1}: Invalid or missing Student ID`);
        continue;
      }

      if (seenIds.has(studentId)) {
        duplicateCount++;
        errorRows.push(`Row ${i + 1}: Duplicate Student ID "${studentId}" in CSV`);
        continue;
      }

      seenIds.add(studentId);
      validRecords.push({
        id: `SID-${studentId.replace(/[^A-Z0-9]/gi, '_')}`,
        studentId,
        studentName,
        className,
        academicYear,
        status: 'ACTIVE',
        verificationStatus: 'AVAILABLE',
        createdAt: now,
        updatedAt: now,
      });
    }

    return {
      totalRows: Math.max(0, lines.length - startIndex),
      validRecords,
      duplicateCount,
      invalidCount,
      errorRows,
    };
  }

  /**
   * Import batch student IDs from CSV/text directly into Supabase `current_student_ids`.
   */
  static async importFromCSVAsync(
    csvContent: string,
    adminEmail = 'superadmin'
  ): Promise<{
    totalRows: number;
    addedCount: number;
    duplicateCount: number;
    invalidCount: number;
    errorRows: string[];
    cloudSyncSuccess: boolean;
    cloudError?: string;
  }> {
    const parsed = this.parseCSV(csvContent);
    if (parsed.validRecords.length === 0) {
      return {
        totalRows: parsed.totalRows,
        addedCount: 0,
        duplicateCount: parsed.duplicateCount,
        invalidCount: parsed.invalidCount,
        errorRows: parsed.errorRows,
        cloudSyncSuccess: true,
      };
    }

    try {
      // Check existing IDs in Supabase to accurately detect duplicates
      const { data: existingRows, error: fetchError } = await supabase
        .from('current_student_ids')
        .select('student_id');

      if (fetchError) {
        return {
          totalRows: parsed.totalRows,
          addedCount: 0,
          duplicateCount: parsed.duplicateCount,
          invalidCount: parsed.invalidCount,
          errorRows: parsed.errorRows,
          cloudSyncSuccess: false,
          cloudError: fetchError.message || 'Failed to verify existing IDs in Supabase.',
        };
      }

      const existingIds = new Set(
        (existingRows || []).map((r: any) => String(r.student_id || '').trim().toUpperCase())
      );

      let duplicateCount = parsed.duplicateCount;
      const errorRows = [...parsed.errorRows];
      const recordsToInsert: CurrentStudentIdRecord[] = [];

      for (const rec of parsed.validRecords) {
        if (existingIds.has(rec.studentId)) {
          duplicateCount++;
          errorRows.push(`Duplicate Student ID "${rec.studentId}" already exists in database`);
        } else {
          recordsToInsert.push(rec);
        }
      }

      if (recordsToInsert.length === 0) {
        return {
          totalRows: parsed.totalRows,
          addedCount: 0,
          duplicateCount,
          invalidCount: parsed.invalidCount,
          errorRows,
          cloudSyncSuccess: true,
        };
      }

      // Insert in batches of 500
      const BATCH_SIZE = 500;
      let addedCount = 0;

      for (let i = 0; i < recordsToInsert.length; i += BATCH_SIZE) {
        const chunk = recordsToInsert.slice(i, i + BATCH_SIZE);
        const { data: inserted, error: insertError } = await supabase
          .from('current_student_ids')
          .insert(chunk.map(toStudentIdDbRow))
          .select();

        if (insertError) {
          return {
            totalRows: parsed.totalRows,
            addedCount,
            duplicateCount,
            invalidCount: parsed.invalidCount,
            errorRows,
            cloudSyncSuccess: false,
            cloudError: insertError.message || 'Failed to insert CSV batch into Supabase.',
          };
        }

        addedCount += Array.isArray(inserted) ? inserted.length : chunk.length;
      }

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: `BATCH-IMPORT-${Date.now()}`,
        action: 'BATCH_IMPORT_STUDENT_IDS',
        newValue: `${addedCount} IDs added (${duplicateCount} duplicates skipped, ${parsed.invalidCount} invalid)`,
        reason: 'Bulk student ID database upload',
      });

      return {
        totalRows: parsed.totalRows,
        addedCount,
        duplicateCount,
        invalidCount: parsed.invalidCount,
        errorRows,
        cloudSyncSuccess: true,
      };
    } catch (err: any) {
      return {
        totalRows: parsed.totalRows,
        addedCount: 0,
        duplicateCount: parsed.duplicateCount,
        invalidCount: parsed.invalidCount,
        errorRows: parsed.errorRows,
        cloudSyncSuccess: false,
        cloudError: err?.message || 'Network error during CSV import to Supabase.',
      };
    }
  }

  /**
   * Toggle Active / Inactive status of a Student ID directly in Supabase.
   */
  static async toggleStatusAsync(
    idOrStudentId: string,
    reason: string,
    adminEmail = 'superadmin'
  ): Promise<{ success: boolean; record?: CurrentStudentIdRecord; error?: string }> {
    const cleanId = (idOrStudentId || '').trim().toUpperCase();
    if (!cleanId) return { success: false, error: 'Invalid Student ID.' };

    try {
      const { data: existing, error: fetchErr } = await supabase
        .from('current_student_ids')
        .select('*')
        .or(`student_id.eq.${cleanId},id.eq.${idOrStudentId}`)
        .single();

      if (fetchErr || !existing) {
        return {
          success: false,
          error: fetchErr?.message || 'Student ID record not found in Supabase.',
        };
      }

      const nextStatus: StudentIdStatus = existing.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      const { data: updated, error: updateErr } = await supabase
        .from('current_student_ids')
        .update({
          status: nextStatus,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (updateErr || !updated) {
        return {
          success: false,
          error: updateErr?.message || 'Failed to update status in Supabase.',
        };
      }

      const updatedRecord = fromStudentIdDbRow(updated);

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: updatedRecord.studentId,
        action: 'TOGGLE_STATUS',
        previousValue: existing.status,
        newValue: nextStatus,
        reason: reason.trim(),
      });

      return { success: true, record: updatedRecord };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network error while updating status in Supabase.',
      };
    }
  }

  /**
   * Update Student ID record details directly in Supabase.
   */
  static async updateRecordAsync(
    idOrStudentId: string,
    updates: { studentName?: string; className?: string; academicYear?: string },
    reason: string,
    adminEmail = 'superadmin'
  ): Promise<{ success: boolean; record?: CurrentStudentIdRecord; error?: string }> {
    const cleanId = (idOrStudentId || '').trim().toUpperCase();
    if (!cleanId) return { success: false, error: 'Invalid Student ID.' };

    const dbUpdates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    if (updates.studentName !== undefined) dbUpdates.student_name = updates.studentName.trim() || null;
    if (updates.className !== undefined) dbUpdates.class_name = updates.className.trim();
    if (updates.academicYear !== undefined) dbUpdates.academic_year = updates.academicYear.trim();

    try {
      const { data: updated, error } = await supabase
        .from('current_student_ids')
        .update(dbUpdates)
        .or(`student_id.eq.${cleanId},id.eq.${idOrStudentId}`)
        .select()
        .single();

      if (error || !updated) {
        return {
          success: false,
          error: error?.message || 'Student ID record not found or could not be updated.',
        };
      }

      const updatedRecord = fromStudentIdDbRow(updated);

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: updatedRecord.studentId,
        action: 'UPDATE_STUDENT_ID',
        newValue: JSON.stringify(updatedRecord),
        reason: reason.trim(),
      });

      return { success: true, record: updatedRecord };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network error while updating Student ID in Supabase.',
      };
    }
  }

  /**
   * Delete an un-used Student ID directly from Supabase.
   */
  static async deleteRecordAsync(
    idOrStudentId: string,
    reason: string,
    adminEmail = 'superadmin'
  ): Promise<{ success: boolean; error?: string }> {
    const cleanId = (idOrStudentId || '').trim().toUpperCase();
    if (!cleanId) return { success: false, error: 'Invalid Student ID.' };

    try {
      const { data: existing, error: fetchErr } = await supabase
        .from('current_student_ids')
        .select('*')
        .or(`student_id.eq.${cleanId},id.eq.${idOrStudentId}`)
        .single();

      if (fetchErr || !existing) {
        return {
          success: false,
          error: fetchErr?.message || 'Student ID record not found in Supabase.',
        };
      }

      if (existing.verification_status === 'USED') {
        return {
          success: false,
          error: 'Cannot delete: This Student ID has already been successfully linked to an active registration.',
        };
      }

      const { error: deleteErr } = await supabase
        .from('current_student_ids')
        .delete()
        .eq('id', existing.id);

      if (deleteErr) {
        return {
          success: false,
          error: deleteErr.message || 'Failed to delete Student ID from Supabase.',
        };
      }

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: existing.student_id,
        action: 'DELETE_STUDENT_ID',
        previousValue: `${existing.student_id} (${existing.class_name})`,
        reason: reason.trim(),
      });

      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network error while deleting Student ID from Supabase.',
      };
    }
  }

  /**
   * Bulk toggle status (ACTIVE / INACTIVE) for multiple Student IDs directly in Supabase.
   */
  static async bulkToggleStatusAsync(
    ids: string[],
    targetStatus: StudentIdStatus,
    reason: string,
    adminEmail = 'superadmin'
  ): Promise<{ success: boolean; updatedCount: number; error?: string }> {
    if (!ids.length) return { success: false, updatedCount: 0, error: 'No records selected.' };

    try {
      const { data, error } = await supabase
        .from('current_student_ids')
        .update({
          status: targetStatus,
          updated_at: new Date().toISOString(),
        })
        .in('id', ids)
        .select();

      if (error) {
        return {
          success: false,
          updatedCount: 0,
          error: error.message || 'Failed to update selected Student IDs in Supabase.',
        };
      }

      const updatedCount = Array.isArray(data) ? data.length : 0;

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: `BULK-STATUS-${Date.now()}`,
        action: 'BULK_TOGGLE_STATUS',
        newValue: `${updatedCount} IDs set to ${targetStatus}`,
        reason: reason.trim(),
      });

      return { success: true, updatedCount };
    } catch (err: any) {
      return {
        success: false,
        updatedCount: 0,
        error: err?.message || 'Network error during bulk status update.',
      };
    }
  }

  /**
   * Bulk delete un-used Student IDs directly from Supabase (USED records are protected & skipped).
   */
  static async bulkDeleteRecordsAsync(
    ids: string[],
    reason: string,
    adminEmail = 'superadmin'
  ): Promise<{
    success: boolean;
    deletedCount: number;
    skippedUsedCount: number;
    error?: string;
  }> {
    if (!ids.length) {
      return { success: false, deletedCount: 0, skippedUsedCount: 0, error: 'No records selected.' };
    }

    try {
      const { data: existingRows, error: fetchErr } = await supabase
        .from('current_student_ids')
        .select('id, student_id, verification_status')
        .in('id', ids);

      if (fetchErr) {
        return {
          success: false,
          deletedCount: 0,
          skippedUsedCount: 0,
          error: fetchErr.message || 'Failed to verify selected records in Supabase.',
        };
      }

      const rows = existingRows || [];
      const deletableIds = rows
        .filter((r: any) => r.verification_status !== 'USED')
        .map((r: any) => r.id);
      const skippedUsedCount = rows.length - deletableIds.length;

      if (deletableIds.length === 0) {
        return {
          success: false,
          deletedCount: 0,
          skippedUsedCount,
          error: 'Selected Student IDs are already USED and cannot be deleted.',
        };
      }

      const { error: deleteErr } = await supabase
        .from('current_student_ids')
        .delete()
        .in('id', deletableIds);

      if (deleteErr) {
        return {
          success: false,
          deletedCount: 0,
          skippedUsedCount,
          error: deleteErr.message || 'Failed to delete selected Student IDs from Supabase.',
        };
      }

      EventStore.recordAuditHistory({
        adminId: adminEmail,
        adminName: 'Super Administrator',
        entityType: 'STUDENT_ID',
        entityId: `BULK-DELETE-${Date.now()}`,
        action: 'BULK_DELETE_STUDENT_IDS',
        previousValue: `${deletableIds.length} IDs deleted (${skippedUsedCount} USED skipped)`,
        reason: reason.trim(),
      });

      return {
        success: true,
        deletedCount: deletableIds.length,
        skippedUsedCount,
      };
    } catch (err: any) {
      return {
        success: false,
        deletedCount: 0,
        skippedUsedCount: 0,
        error: err?.message || 'Network error during bulk delete.',
      };
    }
  }
}
