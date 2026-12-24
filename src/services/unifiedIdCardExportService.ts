/**
 * PLSCF-2027 — Unified ID Card Export Supabase Service
 *
 * Strictly uses Supabase as the authoritative data source (no localStorage export data).
 * Uses paginated `.range()` queries so 5,000+ cards load cleanly without PostgREST's
 * 1,000-row ceiling.
 */

import { RegistrationRecord } from '../types';
import { IdCardDownloadLog, StudentIdCardRecord } from '../types/idcard';
import {
  UnifiedExportHistoryEntry,
  UnifiedExportPersistedConfig,
  UnifiedExportPreset,
  UnifiedExportSettings,
} from '../types/unifiedIdCardExport';
import {
  fromRegistrationDbRow,
  REGISTRATION_SELECT_COLUMNS,
  supabase,
} from './supabase';
import { fromDownloadLogDbRow, fromStudentIdCardDbRow } from './idCardStore';
import { GuardianBookingRecord } from '../utils/guardianBookingsView';
import {
  BUILT_IN_EXPORT_PRESETS,
  canAccessIdCardExports,
  canManageGlobalIdCardSettings,
  DEFAULT_UNIFIED_EXPORT_SETTINGS,
} from '../utils/unifiedIdCardExport';
import { safeRandomUUID } from '../utils/security';

const PAGE_SIZE = 500;
const GUARDIAN_SELECT_COLUMNS =
  'id, registration_id, student_registration_id, event_id, year, guardian_name, guardian_name_bn, mobile_number, guardian_phone, relation, guardian_relation, guardian_age, photo_url, photo_storage_path, qr_token, card_serial_number, registration_fee, guardian_fee, total_paid, payment_status, registration_approval_status, transaction_id, payment_method, gateway_invoice_number, is_checked_in, gate_status, registered_at';

export interface UnifiedSupabasePoolResult {
  registrations: RegistrationRecord[];
  guardians: GuardianBookingRecord[];
  idCardStatusRows: StudentIdCardRecord[];
  errors: string[];
}

export async function fetchUnifiedIdCardDatabasePool(
  adminRole?: string | null
): Promise<UnifiedSupabasePoolResult> {
  if (!canAccessIdCardExports(adminRole)) {
    throw new Error('Access denied: Your role does not have ID Card export permission.');
  }

  const errors: string[] = [];

  const fetchRegs = async (): Promise<RegistrationRecord[]> => {
    const out: RegistrationRecord[] = [];
    const seen = new Set<string>();
    let offset = 0;
    let useStar = false;

    while (true) {
      const cols = useStar ? '*' : REGISTRATION_SELECT_COLUMNS;
      const { data, error } = await supabase
        .from('registrations_2027')
        .select(cols)
        .order('registered_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error && !useStar && offset === 0) {
        useStar = true;
        continue;
      }
      if (error) {
        errors.push(`Registrations query failed: ${error.message}`);
        break;
      }
      const rows = Array.isArray(data) ? data : [];
      for (const row of rows) {
        const mapped = fromRegistrationDbRow(row);
        if (mapped.id && !seen.has(mapped.id)) {
          seen.add(mapped.id);
          out.push(mapped);
        }
      }
      if (rows.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return out;
  };

  const fetchGuardians = async (): Promise<GuardianBookingRecord[]> => {
    const out: GuardianBookingRecord[] = [];
    const seen = new Set<string>();
    let offset = 0;

    while (true) {
      const { data, error } = await supabase
        .from('guardian_registrations_2027')
        .select(GUARDIAN_SELECT_COLUMNS)
        .order('registered_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        errors.push(`Guardians query failed: ${error.message}`);
        break;
      }
      const rows = Array.isArray(data) ? (data as GuardianBookingRecord[]) : [];
      for (const g of rows) {
        if (g?.id && !seen.has(g.id)) {
          seen.add(g.id);
          out.push(g);
        }
      }
      if (rows.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return out;
  };

  const fetchIdCardStatuses = async (): Promise<StudentIdCardRecord[]> => {
    const out: StudentIdCardRecord[] = [];
    let offset = 0;

    while (true) {
      const { data, error } = await supabase
        .from('student_id_cards')
        .select('*')
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        errors.push(`ID card status table notice: ${error.message}`);
        break;
      }
      const rows = Array.isArray(data) ? data : [];
      out.push(...rows.map(fromStudentIdCardDbRow));
      if (rows.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return out;
  };

  const [registrations, guardians, idCardStatusRows] = await Promise.all([
    fetchRegs(),
    fetchGuardians(),
    fetchIdCardStatuses(),
  ]);

  return { registrations, guardians, idCardStatusRows, errors };
}

// ==========================================
// EXPORT SETTINGS & PRESETS (SUPABASE BACKED)
// ==========================================

export async function fetchUnifiedExportConfig(): Promise<{
  config: UnifiedExportPersistedConfig;
  persistedInDb: boolean;
}> {
  const defaultConfig: UnifiedExportPersistedConfig = {
    activePresetId: BUILT_IN_EXPORT_PRESETS[0].id,
    lastUsedSettings: { ...DEFAULT_UNIFIED_EXPORT_SETTINGS },
    presets: [...BUILT_IN_EXPORT_PRESETS],
  };

  try {
    const { data, error } = await supabase
      .from('id_card_export_settings')
      .select('*')
      .eq('id', 'DEFAULT')
      .maybeSingle();

    if (error || !data) {
      return { config: defaultConfig, persistedInDb: false };
    }

    const dbPresets = Array.isArray(data.presets) ? (data.presets as UnifiedExportPreset[]) : [];
    // Ensure built-in presets always exist alongside custom presets
    const dbMap = new Map(dbPresets.map((p) => [p.id, p]));
    const mergedPresets: UnifiedExportPreset[] = [
      ...BUILT_IN_EXPORT_PRESETS.map((bp) => dbMap.get(bp.id) || bp),
      ...dbPresets.filter((p) => !BUILT_IN_EXPORT_PRESETS.some((bp) => bp.id === p.id)),
    ];

    const lastUsed =
      data.last_used_config && typeof data.last_used_config === 'object'
        ? { ...DEFAULT_UNIFIED_EXPORT_SETTINGS, ...(data.last_used_config as Partial<UnifiedExportSettings>) }
        : { ...DEFAULT_UNIFIED_EXPORT_SETTINGS };

    return {
      config: {
        activePresetId: String(data.active_preset_id || BUILT_IN_EXPORT_PRESETS[0].id),
        lastUsedSettings: lastUsed,
        presets: mergedPresets,
        updatedBy: data.updated_by || undefined,
        updatedAt: data.updated_at || undefined,
      },
      persistedInDb: true,
    };
  } catch {
    return { config: defaultConfig, persistedInDb: false };
  }
}

export async function saveUnifiedExportConfig(
  config: UnifiedExportPersistedConfig,
  adminRole?: string | null,
  adminEmail?: string
): Promise<{ success: boolean; error?: string }> {
  if (!canManageGlobalIdCardSettings(adminRole)) {
    return {
      success: false,
      error: 'Only Super Admin can modify global export settings and presets.',
    };
  }

  try {
    const { error } = await supabase.from('id_card_export_settings').upsert(
      {
        id: 'DEFAULT',
        active_preset_id: config.activePresetId,
        last_used_config: config.lastUsedSettings,
        presets: config.presets,
        updated_by: adminEmail || 'Super Admin',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save export settings.' };
  }
}

// ==========================================
// EXPORT HISTORY (SUPABASE id_card_download_logs)
// ==========================================

const UNIFIED_META_PREFIX = '[UNIFIED_META]';

function parseLogToHistoryEntry(row: any): UnifiedExportHistoryEntry {
  const mapped: IdCardDownloadLog = fromDownloadLogDbRow(row);
  let meta: Partial<UnifiedExportHistoryEntry> = {};

  if (typeof mapped.details === 'string' && mapped.details.includes(UNIFIED_META_PREFIX)) {
    const idx = mapped.details.indexOf(UNIFIED_META_PREFIX);
    const jsonPart = mapped.details.slice(idx + UNIFIED_META_PREFIX.length).trim();
    try {
      meta = JSON.parse(jsonPart);
    } catch {
      meta = {};
    }
  }

  return {
    id: mapped.id,
    exportedBy: mapped.userName || mapped.userId || 'Admin',
    userRole: mapped.userRole || 'staff',
    timestamp: mapped.timestamp,
    selectedYears: row.selected_years || meta.selectedYears || mapped.batchYear || '2027',
    selectedCategories: row.selected_categories || meta.selectedCategories || mapped.downloadType,
    cardCount: mapped.cardCount,
    serialRange: row.serial_range || meta.serialRange || '-',
    cardSizeLabel: row.card_size_label || meta.cardSizeLabel || '54×86 mm',
    pdfLayout: row.pdf_layout || meta.pdfLayout || mapped.downloadType,
    presetName: row.preset_name || meta.presetName || undefined,
    status: mapped.status,
    failureDetails:
      row.failure_details ||
      meta.failureDetails ||
      (mapped.status === 'FAILED' ? mapped.details : undefined),
  };
}

export async function fetchUnifiedExportHistory(
  limit: number = 250
): Promise<{ entries: UnifiedExportHistoryEntry[]; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('id_card_download_logs')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(limit);

    if (error) {
      return { entries: [], error: error.message };
    }
    const rows = Array.isArray(data) ? data : [];
    return { entries: rows.map(parseLogToHistoryEntry) };
  } catch (err: any) {
    return { entries: [], error: err?.message || 'Failed to fetch export history.' };
  }
}

export async function recordUnifiedExportHistory(entry: {
  exportedBy: string;
  userRole: string;
  selectedYears: string;
  selectedCategories: string;
  cardCount: number;
  serialRange: string;
  cardSizeLabel: string;
  pdfLayout: string;
  presetName?: string;
  status: 'SUCCESS' | 'FAILED';
  failureDetails?: string;
}): Promise<void> {
  const id = `LOG-DL-${safeRandomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const metaJson = JSON.stringify({
    selectedYears: entry.selectedYears,
    selectedCategories: entry.selectedCategories,
    serialRange: entry.serialRange,
    cardSizeLabel: entry.cardSizeLabel,
    pdfLayout: entry.pdfLayout,
    presetName: entry.presetName,
    failureDetails: entry.failureDetails,
  });
  const humanSummary = `${entry.selectedYears} | ${entry.selectedCategories} | ${entry.cardCount} cards (${entry.serialRange}) | ${entry.cardSizeLabel} | ${entry.pdfLayout}${
    entry.failureDetails ? ` | Error: ${entry.failureDetails}` : ''
  }`;
  const detailsText = `${humanSummary} ${UNIFIED_META_PREFIX}${metaJson}`;

  // Try enriched UNIFIED_PDF row first; if migration isn't applied yet, gracefully
  // insert using legacy columns + BATCH_COMBINED_PDF download_type so audit never fails.
  const enrichedPayload = {
    id,
    user_id: entry.exportedBy,
    user_name: entry.exportedBy,
    user_role: entry.userRole,
    download_type: 'UNIFIED_PDF',
    batch_year: entry.selectedYears,
    card_count: entry.cardCount,
    status: entry.status,
    details: detailsText,
    selected_years: entry.selectedYears,
    selected_categories: entry.selectedCategories,
    serial_range: entry.serialRange,
    card_size_label: entry.cardSizeLabel,
    pdf_layout: entry.pdfLayout,
    preset_name: entry.presetName || null,
    failure_details: entry.failureDetails || null,
    timestamp: now,
  };

  const { error: firstErr } = await supabase
    .from('id_card_download_logs')
    .insert(enrichedPayload);

  if (!firstErr) return;

  await supabase.from('id_card_download_logs').insert({
    id,
    user_id: entry.exportedBy,
    user_name: entry.exportedBy,
    user_role: entry.userRole,
    download_type: 'BATCH_COMBINED_PDF',
    batch_year: entry.selectedYears,
    card_count: entry.cardCount,
    status: entry.status,
    details: detailsText,
    timestamp: now,
  });
}

export async function markUnifiedCardsGeneratedInDb(
  cards: Array<{ registrationId: string; cardCategory: string }>,
  generatedBy: string
): Promise<void> {
  const studentIds = Array.from(
    new Set(
      cards
        .filter((c) => c.cardCategory !== 'guardian' && c.registrationId)
        .map((c) => c.registrationId)
    )
  );
  if (studentIds.length === 0) return;

  const now = new Date().toISOString();
  // Update in batches of 200 to stay well under PostgREST URL limits
  for (let i = 0; i < studentIds.length; i += 200) {
    const chunk = studentIds.slice(i, i + 200);
    await supabase
      .from('student_id_cards')
      .update({
        card_status: 'GENERATED',
        generated_at: now,
        generated_by: generatedBy,
        updated_at: now,
      })
      .in('registration_id', chunk);
  }
}
