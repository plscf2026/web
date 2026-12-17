import JSZip from 'jszip';
import { StudentIdCardRecord } from '../types/idcard';
import {
  GuardianBookingRecord,
  isConfirmedGuardianBooking,
  resolveGuardianContact,
  resolveGuardianDisplayId,
} from './guardianBookingsView';
import { OfficialCardData, generateOfficialCardPdf } from './officialCardTemplates';
import {
  formatCardSerialNumber,
  matchesCardSerialSearch,
  compareCardSerialNumbers,
} from './cardSerial';
import { generateStudentQrCodeDataUrl } from './studentQrCode';
import { generateBatchCombinedA4Pdf } from './idCardGenerator';

export type IdCardCategoryKey = 'student_only' | 'alumni_only' | 'with_guardian';

export interface ParticipantFolder {
  registrationId: string;
  participantName: string;
  memberId: string;
  categoryKey: IdCardCategoryKey;
  batchKey: string;
  batchLabel: string;
  studentCard: StudentIdCardRecord;
  guardians: GuardianBookingRecord[];
  totalCardsInFolder: number;
  generatedCount: number;
  pendingCount: number;
}

export interface BatchFolder {
  batchKey: string;
  batchLabel: string;
  categoryKey: IdCardCategoryKey;
  participants: ParticipantFolder[];
  totalParticipants: number;
  totalCards: number;
  generatedCount: number;
  pendingCount: number;
}

export interface CategoryFolder {
  key: IdCardCategoryKey;
  title: string;
  titleBn: string;
  subtitle: string;
  batches: BatchFolder[];
  totalParticipants: number;
  totalCards: number;
  generatedCount: number;
  pendingCount: number;
}

export interface FolderHierarchyMetrics {
  totalParticipants: number;
  totalCards: number;
  generatedCards: number;
  pendingCards: number;
}

export interface ZipExportResult {
  blob: Blob;
  filename: string;
  exportedCount: number;
  failedCards: string[];
}

export type PdfRenderFn = (
  data: OfficialCardData
) => Promise<{ pdfBlob: Blob; pdfDataUri: string; fileSizeBytes: number }>;

function sanitizePathSegment(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function getBaseOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://www.plscf65.online';
}

/**
 * Determine mutually exclusive category membership using existing registration category
 * and verified student-guardian foreign-key relationships.
 */
export function classifyParticipantCategory(
  card: StudentIdCardRecord,
  linkedGuardians: GuardianBookingRecord[]
): IdCardCategoryKey {
  if (linkedGuardians.length > 0) {
    return 'with_guardian';
  }
  if (card.category === 'current') {
    return 'student_only';
  }
  return 'alumni_only';
}

/**
 * Build a synthetic GuardianBookingRecord only when a legacy student record has hasParent=true
 * with an independent guardianRegistrationId/guardianQrToken but no row in guardian_registrations_2027.
 */
function buildLegacyGuardianFallback(card: StudentIdCardRecord): GuardianBookingRecord | null {
  if (!card.hasParent) return null;
  const gId = String(card.guardianRegistrationId || '').trim();
  const gTok = String(card.guardianQrToken || '').trim();
  if (!gId && !gTok) return null;
  return {
    id: gId || `PAR-${card.registrationId}`,
    registration_id: gId || `PAR-${card.registrationId}`,
    student_registration_id: card.registrationId,
    year: card.eventYear || 2027,
    guardian_name: card.parentName || 'Parent / Guardian',
    mobile_number: card.parentPhone || card.contactNumber || '',
    guardian_phone: card.parentPhone || card.contactNumber || '',
    relation: card.parentRelation || 'Guardian',
    guardian_relation: card.parentRelation || 'Guardian',
    photo_url: card.parentPhotoUrl || '',
    qr_token: gTok || card.qrToken,
    payment_status: 'paid',
    registration_approval_status: 'approved',
  };
}

/**
 * Resolve normalized batch key and display label from existing database card fields.
 */
export function resolveCardBatchInfo(card: StudentIdCardRecord): { batchKey: string; batchLabel: string } {
  if (card.category === 'current') {
    const raw = (card.batchName || card.batchYear || 'Current').trim();
    const key = raw.replace(/\s+/g, '_');
    return { batchKey: key, batchLabel: raw };
  }
  const rawYear = (card.batchYear || card.batchName || 'General').trim();
  const key = rawYear.replace(/\s+/g, '_');
  const label = /^\d{4}$/.test(rawYear) ? `Batch ${rawYear}` : rawYear;
  return { batchKey: key, batchLabel: label };
}

/**
 * Organize eligible student/alumni cards and verified guardian records into
 * three mutually exclusive categories -> batch folders -> participant folders.
 */
export function buildIdCardFolderHierarchy(
  cards: StudentIdCardRecord[],
  guardians: GuardianBookingRecord[]
): {
  categories: CategoryFolder[];
  allParticipants: ParticipantFolder[];
  metrics: FolderHierarchyMetrics;
} {
  // Index confirmed guardians strictly by exact student_registration_id FK
  const guardiansByStudent = new Map<string, GuardianBookingRecord[]>();
  const seenGuardianIds = new Set<string>();

  for (const g of guardians) {
    if (!isConfirmedGuardianBooking(g)) continue;
    const gIdKey = String(g.id || '').trim().toUpperCase();
    const studentFk = String(g.student_registration_id || '').trim().toUpperCase();
    if (!gIdKey || !studentFk || seenGuardianIds.has(gIdKey)) continue;
    seenGuardianIds.add(gIdKey);

    const list = guardiansByStudent.get(studentFk);
    if (list) list.push(g);
    else guardiansByStudent.set(studentFk, [g]);
  }

  // Deduplicate student cards by registrationId so no participant ever appears twice
  const seenStudentIds = new Set<string>();
  const allParticipants: ParticipantFolder[] = [];

  for (const card of cards) {
    const regKey = String(card.registrationId || card.idNumber || '').trim().toUpperCase();
    if (!regKey || seenStudentIds.has(regKey)) continue;
    seenStudentIds.add(regKey);

    const fkGuardians = guardiansByStudent.get(regKey) || [];
    let resolvedGuardians = fkGuardians;
    if (resolvedGuardians.length === 0) {
      const legacyFallback = buildLegacyGuardianFallback(card);
      if (legacyFallback) resolvedGuardians = [legacyFallback];
    }

    const categoryKey = classifyParticipantCategory(card, resolvedGuardians);
    const { batchKey, batchLabel } = resolveCardBatchInfo(card);
    const isCardGenerated = card.cardStatus === 'GENERATED';
    const totalCardsInFolder = 1 + resolvedGuardians.length;

    allParticipants.push({
      registrationId: card.registrationId,
      participantName: card.studentName || 'Participant',
      memberId: card.idNumber || card.registrationId,
      categoryKey,
      batchKey,
      batchLabel,
      studentCard: card,
      guardians: resolvedGuardians,
      totalCardsInFolder,
      generatedCount: isCardGenerated ? totalCardsInFolder : 0,
      pendingCount: isCardGenerated ? 0 : totalCardsInFolder,
    });
  }

  const categoryDefs: Array<{
    key: IdCardCategoryKey;
    title: string;
    titleBn: string;
    subtitle: string;
  }> = [
    {
      key: 'student_only',
      title: 'Student Only',
      titleBn: 'শুধুমাত্র শিক্ষার্থী',
      subtitle: 'Registered current students without assigned guardians',
    },
    {
      key: 'alumni_only',
      title: 'Alumni Only',
      titleBn: 'শুধুমাত্র প্রাক্তন শিক্ষার্থী',
      subtitle: 'Registered alumni without assigned guardians',
    },
    {
      key: 'with_guardian',
      title: 'Student/Alumni + Guardian',
      titleBn: 'শিক্ষার্থী/অ্যালামনাই + অভিভাবক',
      subtitle: 'Registrants with one or more linked parent/guardian cards',
    },
  ];

  const categories: CategoryFolder[] = categoryDefs.map((def) => {
    const catParticipants = allParticipants.filter((p) => p.categoryKey === def.key);
    const batchMap = new Map<string, BatchFolder>();

    for (const p of catParticipants) {
      let bf = batchMap.get(p.batchKey);
      if (!bf) {
        bf = {
          batchKey: p.batchKey,
          batchLabel: p.batchLabel,
          categoryKey: def.key,
          participants: [],
          totalParticipants: 0,
          totalCards: 0,
          generatedCount: 0,
          pendingCount: 0,
        };
        batchMap.set(p.batchKey, bf);
      }
      bf.participants.push(p);
      bf.totalParticipants += 1;
      bf.totalCards += p.totalCardsInFolder;
      bf.generatedCount += p.generatedCount;
      bf.pendingCount += p.pendingCount;
    }

    const batches = Array.from(batchMap.values()).sort((a, b) =>
      a.batchKey.localeCompare(b.batchKey, undefined, { numeric: true })
    );
    for (const b of batches) {
      b.participants.sort((a, b2) => a.participantName.localeCompare(b2.participantName));
    }

    return {
      key: def.key,
      title: def.title,
      titleBn: def.titleBn,
      subtitle: def.subtitle,
      batches,
      totalParticipants: catParticipants.length,
      totalCards: catParticipants.reduce((sum, p) => sum + p.totalCardsInFolder, 0),
      generatedCount: catParticipants.reduce((sum, p) => sum + p.generatedCount, 0),
      pendingCount: catParticipants.reduce((sum, p) => sum + p.pendingCount, 0),
    };
  });

  const metrics: FolderHierarchyMetrics = {
    totalParticipants: allParticipants.length,
    totalCards: allParticipants.reduce((sum, p) => sum + p.totalCardsInFolder, 0),
    generatedCards: allParticipants.reduce((sum, p) => sum + p.generatedCount, 0),
    pendingCards: allParticipants.reduce((sum, p) => sum + p.pendingCount, 0),
  };

  return { categories, allParticipants, metrics };
}

/**
 * Search participant folders by participant name, Member ID, QR token,
 * or any linked guardian's name, Guardian ID, or Guardian Token ID.
 */
export function filterParticipantFolders(
  participants: ParticipantFolder[],
  query: string
): ParticipantFolder[] {
  const q = query.trim().toLowerCase();
  if (!q) return participants;

  return participants.filter((p) => {
    const studentMatch =
      p.participantName.toLowerCase().includes(q) ||
      p.memberId.toLowerCase().includes(q) ||
      p.registrationId.toLowerCase().includes(q) ||
      (p.studentCard.qrToken || '').toLowerCase().includes(q) ||
      p.batchLabel.toLowerCase().includes(q) ||
      matchesCardSerialSearch(p.studentCard.cardSerialNumber, query) ||
      matchesCardSerialSearch(p.studentCard.guardianCardSerialNumber, query);
    if (studentMatch) return true;

    return p.guardians.some((g) => {
      const gId = resolveGuardianDisplayId(g).toLowerCase();
      const gName = (g.guardian_name || '').toLowerCase();
      const gTok = (g.qr_token || '').toLowerCase();
      return (
        gId.includes(q) ||
        gName.includes(q) ||
        gTok.includes(q) ||
        matchesCardSerialSearch(g.card_serial_number, query)
      );
    });
  });
}

export function sortParticipantFolders(
  participants: ParticipantFolder[],
  sortMode: 'default' | 'serial_asc' | 'serial_desc'
): ParticipantFolder[] {
  if (sortMode === 'default') return participants;
  const dir = sortMode === 'serial_asc' ? 'asc' : 'desc';
  return [...participants].sort((a, b) => {
    const cmp = compareCardSerialNumbers(
      a.studentCard.cardSerialNumber,
      b.studentCard.cardSerialNumber,
      dir
    );
    return cmp !== 0 ? cmp : a.participantName.localeCompare(b.participantName);
  });
}

/**
 * Build OfficialCardData for a Student or Alumni using the official CR80 template structure.
 */
export async function buildStudentOfficialCardData(
  card: StudentIdCardRecord
): Promise<OfficialCardData> {
  const isCurrent =
    card.category === 'current' ||
    (card.batchName || card.batchYear || '').toLowerCase().includes('class');
  const resolvedType = isCurrent ? 'student' : 'alumni';
  const regId = card.idNumber || card.registrationId;
  const token = card.qrToken || 'TOKEN';
  const verifyUrl =
    card.verificationUrl?.startsWith('http')
      ? card.verificationUrl
      : `${getBaseOrigin()}/verify-student-id?id=${encodeURIComponent(regId)}&token=${encodeURIComponent(token)}`;
  const qrDataUrl = await generateStudentQrCodeDataUrl(verifyUrl);

  const resolvedAlumniBatch =
    card.passingYear?.trim() ||
    (card.batchYear && !card.batchYear.startsWith('Class_') && card.batchYear !== 'REVIEW_REQUIRED'
      ? card.batchYear.trim()
      : '');

  return {
    cardType: resolvedType,
    name: card.studentName || 'Participant',
    classOrBatch: isCurrent
      ? card.batchName || card.batchYear || 'Class'
      : resolvedAlumniBatch || 'N/A',
    yearOrSession: isCurrent
      ? card.eventYear || 2027
      : card.lastClassAttended?.trim() || 'N/A',
    mobile: card.contactNumber || 'N/A',
    gender: card.gender,
    token,
    cardSerialNumber: card.cardSerialNumber,
    cardSerialFormatted: formatCardSerialNumber(card.cardSerialNumber) || 'PENDING',
    registrationId: regId,
    photoUrl: card.photoUrl || '',
    qrDataUrl,
    uniqueId: regId,
  };
}

/**
 * Build OfficialCardData for a linked Guardian preserving independent Guardian ID, Token, and QR payload.
 */
export async function buildGuardianOfficialCardData(
  card: StudentIdCardRecord,
  guardian: GuardianBookingRecord
): Promise<OfficialCardData> {
  const guardianId = resolveGuardianDisplayId(guardian);
  const guardianToken = String(guardian.qr_token || '').trim() || card.guardianQrToken || 'TOKEN';
  const resolvedSerial = guardian.card_serial_number ?? card.guardianCardSerialNumber;
  const studentId = card.idNumber || card.registrationId;
  const verifyUrl = `${getBaseOrigin()}/verify-parent-pass?id=${encodeURIComponent(
    guardianId
  )}&studentId=${encodeURIComponent(studentId)}&token=${encodeURIComponent(guardianToken)}`;
  const qrDataUrl = await generateStudentQrCodeDataUrl(verifyUrl);

  return {
    cardType: 'parent',
    name: guardian.guardian_name || card.parentName || 'Parent / Guardian',
    classOrBatch: card.batchName || card.batchYear || 'Class',
    yearOrSession: guardian.year || card.eventYear || 2027,
    mobile: resolveGuardianContact(guardian) || card.contactNumber || 'N/A',
    gender: card.gender,
    token: guardianToken,
    cardSerialNumber: resolvedSerial,
    cardSerialFormatted: formatCardSerialNumber(resolvedSerial) || 'PENDING',
    registrationId: guardianId,
    photoUrl: guardian.photo_url || card.parentPhotoUrl || '',
    qrDataUrl,
    uniqueId: guardianId,
  };
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function appendParticipantToZipFolder(
  targetFolder: JSZip,
  participant: ParticipantFolder,
  renderPdf: PdfRenderFn,
  failedCards: string[]
): Promise<number> {
  let count = 0;
  const memberSlug = sanitizePathSegment(participant.memberId, 'member');
  const nameSlug = sanitizePathSegment(participant.participantName, 'participant');
  const participantDir = targetFolder.folder(`${nameSlug}_${memberSlug}`)!;

  try {
    const studentCardData = await buildStudentOfficialCardData(participant.studentCard);
    const { pdfBlob } = await renderPdf(studentCardData);
    const prefix = participant.studentCard.category === 'current' ? 'Student' : 'Alumni';
    participantDir.file(`${prefix}_${memberSlug}.pdf`, pdfBlob);
    count += 1;
  } catch (err: any) {
    failedCards.push(`${participant.memberId} (${err?.message || 'Student card render failed'})`);
  }

  for (const g of participant.guardians) {
    const gId = resolveGuardianDisplayId(g);
    const gSlug = sanitizePathSegment(gId, 'guardian');
    try {
      const guardianCardData = await buildGuardianOfficialCardData(participant.studentCard, g);
      const { pdfBlob } = await renderPdf(guardianCardData);
      participantDir.file(`Guardian_${gSlug}.pdf`, pdfBlob);
      count += 1;
    } catch (err: any) {
      failedCards.push(`${gId} (${err?.message || 'Guardian card render failed'})`);
    }
  }

  return count;
}

/**
 * Download a Student/Alumni card and all associated Guardian cards together as one ZIP package.
 */
export async function exportParticipantBundleZip(
  participant: ParticipantFolder,
  renderPdf: PdfRenderFn = generateOfficialCardPdf
): Promise<ZipExportResult> {
  const zip = new JSZip();
  const failedCards: string[] = [];
  const exportedCount = await appendParticipantToZipFolder(zip, participant, renderPdf, failedCards);

  if (exportedCount === 0) {
    throw new Error(`No cards could be rendered for ${participant.memberId}.`);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${sanitizePathSegment(participant.memberId, 'Participant')}_Cards_Bundle.zip`,
    exportedCount,
    failedCards,
  };
}

/**
 * Export an entire Batch as a ZIP archive preserving participant-wise folders and optional A4 print deck.
 */
export async function exportBatchZip(
  batch: BatchFolder,
  onProgress?: (processed: number, total: number, percent: number) => void,
  renderPdf: PdfRenderFn = generateOfficialCardPdf,
  includeCombinedA4 = true
): Promise<ZipExportResult> {
  const zip = new JSZip();
  const batchFolderName = `Batch_${sanitizePathSegment(batch.batchKey, 'General')}`;
  const batchDir = zip.folder(batchFolderName)!;
  const failedCards: string[] = [];
  let exportedCount = 0;

  for (let i = 0; i < batch.participants.length; i++) {
    const p = batch.participants[i];
    exportedCount += await appendParticipantToZipFolder(batchDir, p, renderPdf, failedCards);
    if (onProgress) {
      const percent = Math.round(((i + 1) / (batch.participants.length + 1)) * 100);
      onProgress(i + 1, batch.participants.length, percent);
    }
    if ((i + 1) % 3 === 0) await yieldToUi();
  }

  if (includeCombinedA4 && batch.participants.length > 0) {
    try {
      const { pdfBlob } = await generateBatchCombinedA4Pdf(
        batch.participants.map((p) => p.studentCard),
        batch.batchKey
      );
      batchDir.file(`${batchFolderName}_All_Cards_A4.pdf`, pdfBlob);
    } catch (err: any) {
      failedCards.push(`${batchFolderName}_A4 (${err?.message || 'A4 print deck failed'})`);
    }
  }

  if (exportedCount === 0) {
    throw new Error(`No cards could be exported for ${batch.batchLabel}.`);
  }

  if (onProgress) onProgress(batch.participants.length, batch.participants.length, 100);

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${batchFolderName}_ID_Cards.zip`,
    exportedCount,
    failedCards,
  };
}

/**
 * Export an entire Category as a ZIP archive preserving Category -> Batch -> Participant folder hierarchy.
 */
export async function exportCategoryZip(
  category: CategoryFolder,
  onProgress?: (processed: number, total: number, percent: number) => void,
  renderPdf: PdfRenderFn = generateOfficialCardPdf
): Promise<ZipExportResult> {
  const zip = new JSZip();
  const categorySlug = sanitizePathSegment(category.title, category.key);
  const rootDir = zip.folder(categorySlug)!;
  const failedCards: string[] = [];
  let exportedCount = 0;
  let processedParticipants = 0;
  const totalParticipants = category.totalParticipants || 1;

  for (const batch of category.batches) {
    const batchFolderName = `Batch_${sanitizePathSegment(batch.batchKey, 'General')}`;
    const batchDir = rootDir.folder(batchFolderName)!;

    for (const p of batch.participants) {
      exportedCount += await appendParticipantToZipFolder(batchDir, p, renderPdf, failedCards);
      processedParticipants += 1;
      if (onProgress) {
        const percent = Math.round((processedParticipants / totalParticipants) * 100);
        onProgress(processedParticipants, totalParticipants, percent);
      }
      if (processedParticipants % 3 === 0) await yieldToUi();
    }
  }

  if (exportedCount === 0) {
    throw new Error(`No cards could be exported for category "${category.title}".`);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `PLSCF_${categorySlug}_ID_Cards.zip`,
    exportedCount,
    failedCards,
  };
}
