// @ts-nocheck
/// <reference path="../deno-ambient.d.ts" />
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const envAllowedOrigins = (Deno.env.get('APP_ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true;
  if (envAllowedOrigins.length > 0 && envAllowedOrigins.includes(origin)) return true;
  if (/^https:\/\/(www\.)?plscf65\.online$/i.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return false;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacHex(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomCode(len: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

function sanitizePlainText(val: unknown, maxLen = 5000): string {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function stripDangerousHtml(rawHtml: string): string {
  // Server-side defense-in-depth strip (client already sanitizes via DOMPurify)
  return String(rawHtml ?? '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<(iframe|object|embed|svg|math|form|input|button|textarea|select|meta|link|base)[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, 'blocked:')
    .replace(/vbscript\s*:/gi, 'blocked:')
    .replace(/data\s*:\s*text\/html/gi, 'blocked:')
    .trim();
}

function htmlToPlain(html: string): string {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h2|h3|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDigits(raw: string): string {
  const map: Record<string, string> = {
    '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
    '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
  };
  return String(raw ?? '').replace(/[০-৯]/g, (c) => map[c] ?? c).trim();
}

function normalizeMobile(raw: string): string {
  const digits = normalizeDigits(raw).replace(/\D/g, '');
  if (digits.startsWith('008801') && digits.length === 15) return `01${digits.slice(6)}`;
  if (digits.startsWith('8801') && digits.length === 13) return `01${digits.slice(4)}`;
  if (digits.startsWith('1') && digits.length === 10) return `0${digits}`;
  return digits;
}

const BUCKET_ALLOWED_MIME: Record<string, string[]> = {
  'souvenir-images': ['image/webp', 'image/jpeg', 'image/png'],
  'souvenir-thumbnails': ['image/webp', 'image/jpeg', 'image/png'],
  'souvenir-audio': [
    'audio/webm',
    'audio/ogg',
    'audio/mpeg',
    'audio/mp4',
    'audio/wav',
    'audio/aac',
    'video/webm',
  ],
  'souvenir-documents': [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
  ],
  'souvenir-exports': [
    'application/pdf',
    'text/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
};

async function verifySuperAdmin(supabase: any, authHeader: string | null) {
  const match = (authHeader ?? '').match(/^Bearer\s+(\S+)$/i);
  if (!match) return { ok: false, error: 'Missing authentication bearer token' };
  const { data: userRes, error: authErr } = await supabase.auth.getUser(match[1]);
  if (authErr || !userRes?.user) {
    return { ok: false, error: 'Invalid or expired authentication session' };
  }
  const { data: adminRow } = await supabase
    .from('admin_accounts')
    .select('id, role, full_name, username, status, is_locked')
    .eq('auth_user_id', userRes.user.id)
    .maybeSingle();

  if (
    !adminRow ||
    adminRow.role !== 'super_admin' ||
    (adminRow.status && adminRow.status !== 'ACTIVE') ||
    adminRow.is_locked === true
  ) {
    return { ok: false, error: 'Super Admin authority required' };
  }
  return { ok: true, user: userRes.user, admin: adminRow };
}

async function getAuthenticatedUser(supabase: any, authHeader: string | null) {
  const match = (authHeader ?? '').match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const { data } = await supabase.auth.getUser(match[1]);
  return data?.user || null;
}

async function checkRateLimit(supabase: any, key: string, maxHits: number, windowSeconds: number): Promise<boolean> {
  const now = new Date();
  const { data: existing } = await supabase
    .from('souvenir_rate_limits')
    .select('*')
    .eq('rate_key', key)
    .maybeSingle();

  if (!existing) {
    await supabase.from('souvenir_rate_limits').upsert({
      rate_key: key,
      hits: 1,
      window_start: now.toISOString(),
    });
    return true;
  }

  const elapsed = (now.getTime() - new Date(existing.window_start).getTime()) / 1000;
  if (elapsed > windowSeconds) {
    await supabase
      .from('souvenir_rate_limits')
      .update({ hits: 1, window_start: now.toISOString() })
      .eq('rate_key', key);
    return true;
  }

  if (existing.hits >= maxHits) {
    return false;
  }

  await supabase
    .from('souvenir_rate_limits')
    .update({ hits: existing.hits + 1 })
    .eq('rate_key', key);
  return true;
}

async function buildSignedAttachmentMap(supabase: any, attachments: any[], expiresInSec = 300) {
  const signedMap: Record<string, { url?: string; thumbUrl?: string }> = {};
  for (const att of attachments) {
    const entry: { url?: string; thumbUrl?: string } = {};
    if (att.storagePath && att.bucketName) {
      const { data } = await supabase.storage
        .from(att.bucketName)
        .createSignedUrl(att.storagePath, expiresInSec);
      if (data?.signedUrl) entry.url = data.signedUrl;
    }
    if (att.thumbnailPath) {
      const { data } = await supabase.storage
        .from('souvenir-thumbnails')
        .createSignedUrl(att.thumbnailPath, expiresInSec);
      if (data?.signedUrl) entry.thumbUrl = data.signedUrl;
    }
    signedMap[att.id] = entry;
  }
  return signedMap;
}

serve(async (req) => {
  const origin = req.headers.get('origin');
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };

  if (origin) {
    if (isOriginAllowed(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
    } else {
      return jsonResponse({ error: 'Origin not allowed' }, 403, headers);
    }
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, headers);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Souvenir service is not configured.' }, 503, headers);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const payload = await req.json();
    const action = String(payload?.action ?? '');
    const clientIp =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'unknown';
    const ipHash = await sha256Hex(`ip:${clientIp}`);
    const authHeader = req.headers.get('authorization');

    // 1. Public Config & Captcha Challenge
    if (action === 'get_public_config') {
      const [{ data: settingsRows }, { data: cats }] = await Promise.all([
        supabase
          .from('souvenir_settings')
          .select('key, value')
          .in('key', ['souvenir_feature_flags', 'souvenir_media_policy']),
        supabase
          .from('souvenir_categories')
          .select('*')
          .eq('is_enabled', true)
          .order('sort_order', { ascending: true }),
      ]);

      const settingsMap = Object.fromEntries((settingsRows || []).map((r: any) => [r.key, r.value]));
      const a = 2 + Math.floor(Math.random() * 8);
      const b = 1 + Math.floor(Math.random() * 9);
      const issuedAt = Date.now();
      const signature = await hmacHex(serviceRoleKey, `${a + b}:${issuedAt}`);

      return jsonResponse(
        {
          success: true,
          featureFlags: { require_registered_mobile: false, ...(settingsMap.souvenir_feature_flags || {}) },
          mediaPolicy: settingsMap.souvenir_media_policy || {},
          categories: cats || [],
          captcha: {
            question: `${a} + ${b} = ?`,
            token: `${issuedAt}.${signature}`,
            issuedAtMs: issuedAt,
            expiresAtMs: issuedAt + 1800000,
            ttlMs: 1800000,
          },
        },
        200,
        headers
      );
    }

    // 1b. Lightweight verification challenge refresh (preserves form content)
    if (action === 'refresh_captcha') {
      const a = 2 + Math.floor(Math.random() * 8);
      const b = 1 + Math.floor(Math.random() * 9);
      const issuedAt = Date.now();
      const signature = await hmacHex(serviceRoleKey, `${a + b}:${issuedAt}`);
      return jsonResponse(
        {
          success: true,
          captcha: {
            question: `${a} + ${b} = ?`,
            token: `${issuedAt}.${signature}`,
            issuedAtMs: issuedAt,
            expiresAtMs: issuedAt + 1800000,
            ttlMs: 1800000,
          },
        },
        200,
        headers
      );
    }

    // 1c. Read-only, rate-limited registration eligibility lookup
    if (action === 'lookup_registration') {
      const { data, error } = await supabase.rpc('rpc_souvenir_lookup_eligible_registration', {
        p_mobile: String(payload.mobileNumber ?? ''),
        p_client_key: ipHash.slice(0, 48),
      });
      if (error) {
        return jsonResponse({ error: error.message }, 400, headers);
      }
      return jsonResponse({ success: true, ...(data || {}) }, 200, headers);
    }

    // 2. Public Approved & Published Catalog with Short-Lived Signed URLs
    if (action === 'get_public_catalog') {
      const { data: catalog, error } = await supabase.rpc('rpc_souvenir_public_catalog', {
        p_page: Number(payload.page || 1),
        p_page_size: Number(payload.pageSize || 100),
        p_category_id: payload.categoryId || null,
        p_batch: payload.batch || null,
        p_search: payload.search || null,
        p_page_id: payload.pageId || null,
      });

      if (error) {
        return jsonResponse({ error: error.message }, 400, headers);
      }

      const items = Array.isArray(catalog?.items) ? catalog.items : [];
      const allAtts = items.flatMap((it: any) => it.attachments || []);
      const signedMap = await buildSignedAttachmentMap(supabase, allAtts, 600);

      const enrichedItems = items.map((it: any) => ({
        ...it,
        attachments: (it.attachments || []).map((a: any) => ({
          ...a,
          signedUrl: signedMap[a.id]?.url || null,
          signedThumbnailUrl: signedMap[a.id]?.thumbUrl || null,
        })),
      }));

      return jsonResponse(
        {
          success: true,
          ...catalog,
          items: enrichedItems,
        },
        200,
        headers
      );
    }

    // 3. Create Signed Upload URL for Private Souvenir Buckets
    if (action === 'create_signed_upload') {
      const allowed = await checkRateLimit(supabase, `upload:${ipHash}`, 40, 3600);
      if (!allowed) {
        return jsonResponse({ error: 'Upload rate limit exceeded. Please try again later.' }, 429, headers);
      }

      const bucket = String(payload.bucket || '');
      const mimeType = String(payload.mimeType || '').toLowerCase();
      const fileName = sanitizePlainText(payload.fileName || 'file', 140).replace(/[^a-zA-Z0-9._-]/g, '_');
      const allowedMimes = BUCKET_ALLOWED_MIME[bucket];
      if (!allowedMimes || bucket === 'souvenir-exports' || !allowedMimes.includes(mimeType)) {
        return jsonResponse({ error: 'Unsupported bucket or MIME type for upload.' }, 400, headers);
      }

      const { data: flagsRow } = await supabase
        .from('souvenir_settings')
        .select('value')
        .eq('key', 'souvenir_feature_flags')
        .maybeSingle();

      if (flagsRow?.value?.souvenir_enabled === false || flagsRow?.value?.public_submissions_enabled === false) {
        return jsonResponse({ error: 'Souvenir submissions are currently disabled.' }, 403, headers);
      }

      const now = new Date();
      const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const objectPath = `${folder}/${crypto.randomUUID()}-${fileName}`;
      const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(objectPath);
      if (error || !data) {
        return jsonResponse({ error: error?.message || 'Could not issue upload URL' }, 400, headers);
      }

      return jsonResponse(
        {
          success: true,
          bucket,
          storagePath: objectPath,
          signedUrl: data.signedUrl,
          token: data.token,
        },
        200,
        headers
      );
    }

    // 4. Public Contribution Submission (Global PostgreSQL + Token Credential + Duplicate Protection)
    if (action === 'submit_contribution') {
      const allowed = await checkRateLimit(supabase, `submit:${ipHash}`, 12, 3600);
      if (!allowed) {
        return jsonResponse(
          { error: 'Too many submissions from this network recently. Please wait before trying again.' },
          429,
          headers
        );
      }

      const { data: flagsRow } = await supabase
        .from('souvenir_settings')
        .select('value')
        .eq('key', 'souvenir_feature_flags')
        .maybeSingle();
      const flags = flagsRow?.value || {};
      if (flags.souvenir_enabled === false || flags.public_submissions_enabled === false) {
        return jsonResponse({ error: 'Souvenir submissions are currently closed.' }, 403, headers);
      }

      const clientSubmissionId = sanitizePlainText(payload.clientSubmissionId, 120);
      if (clientSubmissionId) {
        const { data: idempRow } = await supabase
          .from('souvenir_submissions')
          .select('id, tracking_id, created_at')
          .eq('client_submission_id', clientSubmissionId)
          .eq('is_deleted', false)
          .maybeSingle();
        if (idempRow) {
          return jsonResponse(
            {
              success: true,
              id: idempRow.id,
              trackingId: idempRow.tracking_id,
              editToken: null,
              recoveredDuplicate: true,
              createdAt: idempRow.created_at,
            },
            200,
            headers
          );
        }
      }

      // Lightweight spam honeypot & math captcha verification (30m TTL + Bangla numeral normalization)
      if (sanitizePlainText(payload.honeypot, 50) !== '') {
        return jsonResponse({ error: 'Invalid submission detected.' }, 400, headers);
      }
      if (flags.require_captcha_challenge !== false) {
        const rawAnswer = normalizeDigits(sanitizePlainText(payload.captchaAnswer, 12));
        const tokenParts = String(payload.captchaToken || '').split('.');
        const issuedAt = Number(tokenParts[0] || 0);
        const sig = tokenParts[1] || '';
        if (!rawAnswer || !sig || !Number.isFinite(issuedAt) || issuedAt <= 0) {
          return jsonResponse({ error: 'CAPTCHA_MISSING: Verification challenge answer is required.' }, 400, headers);
        }
        if (Date.now() - issuedAt > 30 * 60 * 1000) {
          return jsonResponse({ error: 'CAPTCHA_EXPIRED: Verification challenge expired.' }, 400, headers);
        }
        if (!/^\d{1,4}$/.test(rawAnswer)) {
          return jsonResponse({ error: 'CAPTCHA_INCORRECT: Please enter a valid numeric answer.' }, 400, headers);
        }
        const expectedSig = await hmacHex(serviceRoleKey, `${rawAnswer}:${issuedAt}`);
        if (sig !== expectedSig) {
          return jsonResponse({ error: 'CAPTCHA_INCORRECT: Verification answer is incorrect.' }, 400, headers);
        }
      }

      let contributorName = sanitizePlainText(payload.contributorName, 120);
      let contributorType = sanitizePlainText(payload.contributorType, 40);
      let sscBatch = sanitizePlainText(payload.sscBatch, 40);
      const mobileNumber = normalizeMobile(payload.mobileNumber || '');
      let email = sanitizePlainText(payload.email, 140);
      let registeredRecordId: string | null = sanitizePlainText(payload.registrationId, 80) || null;

      if (flags.require_registered_mobile === true) {
        if (!/^01[3-9]\d{8}$/.test(mobileNumber)) {
          return jsonResponse({ error: 'REGISTRATION_REQUIRED: Valid registered mobile number is required.' }, 403, headers);
        }
        const { data: lookupData, error: lookupErr } = await supabase.rpc(
          'rpc_souvenir_lookup_eligible_registration',
          { p_mobile: mobileNumber, p_client_key: ipHash.slice(0, 48) }
        );
        const matches = Array.isArray(lookupData?.matches) ? lookupData.matches : [];
        const chosen = registeredRecordId
          ? matches.find((m: any) => m.registrationId === registeredRecordId)
          : matches[0];
        if (lookupErr || !chosen) {
          return jsonResponse(
            { error: 'REGISTRATION_REQUIRED: No eligible registration found for this mobile number.' },
            403,
            headers
          );
        }
        registeredRecordId = chosen.registrationId;
        contributorName = sanitizePlainText(chosen.fullName, 120);
        sscBatch = sanitizePlainText(chosen.sscBatch, 40);
        email = sanitizePlainText(chosen.email || email, 140);
        if (chosen.contributorType) contributorType = chosen.contributorType;
      } else {
        registeredRecordId = null;
      }
      const title = sanitizePlainText(payload.title, 200);
      const categoryId = sanitizePlainText(payload.categoryId, 60);
      const language = payload.language === 'en' ? 'en' : 'bn';
      const consent = payload.publicationConsent === true;
      const contentHtml = stripDangerousHtml(String(payload.contentHtml || ''));
      const contentPlain = htmlToPlain(contentHtml).slice(0, 25000);
      const excerpt = contentPlain.slice(0, 220);

      if (!contributorName || !title || !contentPlain || !mobileNumber || !consent) {
        return jsonResponse({ error: 'Required contributor fields or consent missing.' }, 400, headers);
      }
      if (!['current_student', 'alumni', 'current_teacher', 'former_teacher', 'guardian', 'other'].includes(contributorType)) {
        return jsonResponse({ error: 'Invalid contributor type.' }, 400, headers);
      }

      // Verify category exists & enabled
      const { data: catRow } = await supabase
        .from('souvenir_categories')
        .select('id, is_enabled')
        .eq('id', categoryId)
        .maybeSingle();
      if (!catRow || !catRow.is_enabled) {
        return jsonResponse({ error: 'Selected souvenir category is invalid or disabled.' }, 400, headers);
      }

      // Prevent duplicate submissions within 24 hours
      const fingerprint = await sha256Hex(
        `${contributorName.toLowerCase()}|${mobileNumber}|${title.toLowerCase()}|${contentPlain.slice(0, 300).toLowerCase()}`
      );
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { data: dupRow } = await supabase
        .from('souvenir_submissions')
        .select('id, tracking_id')
        .eq('submission_fingerprint', fingerprint)
        .eq('is_deleted', false)
        .gte('created_at', dayAgo)
        .maybeSingle();

      if (dupRow) {
        return jsonResponse(
          {
            error: `Duplicate submission detected. Your existing tracking ID is ${dupRow.tracking_id}.`,
            duplicateTrackingId: dupRow.tracking_id,
          },
          409,
          headers
        );
      }

      const authUser = await getAuthenticatedUser(supabase, authHeader);
      const trackingId = `SUV-2027-${randomCode(6)}`;
      const editToken = `SUV-EDIT-${randomCode(4)}-${randomCode(4)}-${randomCode(4)}`;
      const tokenHash = await sha256Hex(editToken);

      const { data: inserted, error: insErr } = await supabase
        .from('souvenir_submissions')
        .insert({
          tracking_id: trackingId,
          contributor_name: contributorName,
          contributor_type: contributorType,
          ssc_batch: sscBatch,
          mobile_number: mobileNumber,
          email,
          auth_user_id: authUser?.id || null,
          title,
          category_id: categoryId,
          content_html: contentHtml,
          content_plain: contentPlain,
          excerpt,
          language,
          publication_consent: true,
          moderation_status: 'pending',
          publication_status: 'unpublished',
          current_revision_number: 1,
          submission_fingerprint: fingerprint,
          client_submission_id: clientSubmissionId || null,
          registered_record_id: registeredRecordId,
          created_by_ip_hash: ipHash,
        })
        .select('*')
        .single();

      if (insErr || !inserted) {
        return jsonResponse({ error: insErr?.message || 'Could not save souvenir submission.' }, 500, headers);
      }

      // Insert initial attachments (marked is_approved = false until Super Admin approves)
      const incomingAtts = Array.isArray(payload.attachments) ? payload.attachments : [];
      const insertedAttIds: string[] = [];
      if (incomingAtts.length > 0) {
        const attRows = incomingAtts.map((a: any, idx: number) => ({
          submission_id: inserted.id,
          revision_number: 1,
          attachment_role: sanitizePlainText(a.attachmentRole, 32),
          bucket_name: sanitizePlainText(a.bucketName, 40),
          storage_path: sanitizePlainText(a.storagePath, 300),
          thumbnail_path: a.thumbnailPath ? sanitizePlainText(a.thumbnailPath, 300) : null,
          print_original_path: a.printOriginalPath ? sanitizePlainText(a.printOriginalPath, 300) : null,
          file_name: sanitizePlainText(a.fileName || 'attachment', 180),
          file_ext: sanitizePlainText(a.fileExt || '', 16),
          mime_type: sanitizePlainText(a.mimeType || 'application/octet-stream', 120),
          original_size_bytes: Math.max(0, Number(a.originalSizeBytes || 0)),
          compressed_size_bytes: Math.max(0, Number(a.compressedSizeBytes || 0)),
          compression_status: ['pending', 'compressed', 'already_optimized', 'original_retained', 'failed'].includes(a.compressionStatus)
            ? a.compressionStatus
            : 'compressed',
          width: a.width ? Number(a.width) : null,
          height: a.height ? Number(a.height) : null,
          audio_duration_seconds: a.audioDurationSeconds ? Number(a.audioDurationSeconds) : null,
          checksum_sha256: a.checksumSha256 ? sanitizePlainText(a.checksumSha256, 80) : null,
          display_order: idx,
          is_approved: false,
        }));

        const { data: savedAtts, error: attErr } = await supabase
          .from('souvenir_attachments')
          .insert(attRows)
          .select('id');
        if (attErr) {
          // Clean up orphan submission row if attachment persistence failed
          await supabase.from('souvenir_submissions').delete().eq('id', inserted.id);
          return jsonResponse({ error: `Attachment registration failed: ${attErr.message}` }, 500, headers);
        }
        for (const row of savedAtts || []) insertedAttIds.push(row.id);
      }

      // Insert revision 1, edit credential hash, and audit log
      await Promise.all([
        supabase.from('souvenir_revisions').insert({
          submission_id: inserted.id,
          revision_number: 1,
          editor_role: 'contributor',
          editor_name: contributorName,
          editor_id: authUser?.id || null,
          title,
          category_id: categoryId,
          contributor_name: contributorName,
          contributor_type: contributorType,
          ssc_batch: sscBatch,
          content_html: contentHtml,
          content_plain: contentPlain,
          attachment_ids: insertedAttIds,
          revision_status: 'pending',
          change_summary: 'Initial public submission',
        }),
        supabase.from('souvenir_edit_tokens').insert({
          submission_id: inserted.id,
          token_hash: tokenHash,
          mobile_last4: mobileNumber.slice(-4),
          expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        }),
        supabase.from('souvenir_audit_logs').insert({
          actor_type: 'contributor',
          actor_id: authUser?.id || trackingId,
          actor_name: contributorName,
          action: 'SUBMISSION_CREATED',
          resource_type: 'souvenir_submission',
          resource_id: inserted.id,
          new_state: { trackingId, categoryId, attachmentCount: insertedAttIds.length },
        }),
      ]);

      return jsonResponse(
        {
          success: true,
          id: inserted.id,
          trackingId,
          editToken,
          createdAt: inserted.created_at,
          moderationStatus: inserted.moderation_status,
        },
        201,
        headers
      );
    }

    // 5. Status Check by Tracking ID ONLY (Read-Only, Zero Private Data / Zero Edit Access)
    if (action === 'track_status') {
      const allowed = await checkRateLimit(supabase, `track:${ipHash}`, 60, 3600);
      if (!allowed) {
        return jsonResponse({ error: 'Too many lookup requests. Please wait a moment.' }, 429, headers);
      }
      const trackingId = sanitizePlainText(payload.trackingId, 40).toUpperCase();
      if (!trackingId) {
        return jsonResponse({ error: 'Tracking ID is required.' }, 400, headers);
      }

      const { data: row } = await supabase
        .from('souvenir_submissions')
        .select('id, tracking_id, title, category_id, moderation_status, publication_status, correction_message, rejection_reason, current_revision_number, created_at, updated_at, approved_at, published_at')
        .eq('tracking_id', trackingId)
        .eq('is_deleted', false)
        .maybeSingle();

      if (!row) {
        return jsonResponse({ error: 'No submission found for this tracking ID.' }, 404, headers);
      }

      return jsonResponse({ success: true, statusRecord: row }, 200, headers);
    }

    // 6. Verify Ownership & Load Full Submission for Contributor Editing
    if (action === 'verify_edit_access' || action === 'contributor_update') {
      const trackingId = sanitizePlainText(payload.trackingId, 40).toUpperCase();
      const rawToken = sanitizePlainText(payload.editToken, 80).toUpperCase();
      const authUser = await getAuthenticatedUser(supabase, authHeader);

      if (!trackingId) {
        return jsonResponse({ error: 'Tracking ID is required.' }, 400, headers);
      }

      const { data: sub } = await supabase
        .from('souvenir_submissions')
        .select('*')
        .eq('tracking_id', trackingId)
        .eq('is_deleted', false)
        .maybeSingle();

      if (!sub) {
        return jsonResponse({ error: 'Submission not found.' }, 404, headers);
      }

      let authorized = false;
      if (authUser?.id && sub.auth_user_id && sub.auth_user_id === authUser.id) {
        authorized = true;
      } else if (rawToken) {
        const tokenHash = await sha256Hex(rawToken);
        const { data: tokenRow } = await supabase
          .from('souvenir_edit_tokens')
          .select('*')
          .eq('submission_id', sub.id)
          .eq('is_revoked', false)
          .maybeSingle();

        if (tokenRow) {
          if (tokenRow.locked_until && new Date(tokenRow.locked_until) > new Date()) {
            return jsonResponse({ error: 'Too many incorrect tokens. Please try again later.' }, 429, headers);
          }
          if (tokenRow.expires_at && new Date(tokenRow.expires_at) < new Date()) {
            return jsonResponse({ error: 'Edit credential has expired.' }, 403, headers);
          }
          if (tokenRow.token_hash === tokenHash) {
            authorized = true;
            await supabase
              .from('souvenir_edit_tokens')
              .update({ failed_attempts: 0, locked_until: null, last_used_at: new Date().toISOString() })
              .eq('id', tokenRow.id);
          } else {
            const nextFails = (tokenRow.failed_attempts || 0) + 1;
            const lockUntil = nextFails >= 8 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
            await supabase
              .from('souvenir_edit_tokens')
              .update({ failed_attempts: nextFails, locked_until: lockUntil })
              .eq('id', tokenRow.id);
          }
        }
      }

      if (!authorized) {
        return jsonResponse(
          { error: 'Valid private editing credential or signed-in owner account is required.' },
          403,
          headers
        );
      }

      if (action === 'verify_edit_access') {
        const [{ data: atts }, { data: revs }] = await Promise.all([
          supabase
            .from('souvenir_attachments')
            .select('*')
            .eq('submission_id', sub.id)
            .eq('is_deleted', false)
            .order('display_order', { ascending: true }),
          supabase
            .from('souvenir_revisions')
            .select('*')
            .eq('submission_id', sub.id)
            .order('revision_number', { ascending: false }),
        ]);

        const mappedAtts = (atts || []).map((a: any) => ({
          id: a.id,
          attachmentRole: a.attachment_role,
          bucketName: a.bucket_name,
          storagePath: a.storage_path,
          thumbnailPath: a.thumbnail_path,
          fileName: a.file_name,
          mimeType: a.mime_type,
          originalSizeBytes: a.original_size_bytes,
          compressedSizeBytes: a.compressed_size_bytes,
          compressionStatus: a.compression_status,
          audioDurationSeconds: a.audio_duration_seconds,
        }));
        const signedMap = await buildSignedAttachmentMap(supabase, mappedAtts, 600);

        return jsonResponse(
          {
            success: true,
            submission: {
              ...sub,
              attachments: mappedAtts.map((a: any) => ({
                ...a,
                signedUrl: signedMap[a.id]?.url || null,
                signedThumbnailUrl: signedMap[a.id]?.thumbUrl || null,
              })),
              revisions: revs || [],
            },
          },
          200,
          headers
        );
      }

      // action === 'contributor_update'
      const contributorName = sanitizePlainText(payload.contributorName ?? sub.contributor_name, 120);
      const contributorType = sanitizePlainText(payload.contributorType ?? sub.contributor_type, 40);
      const sscBatch = sanitizePlainText(payload.sscBatch ?? sub.ssc_batch, 40);
      const mobileNumber = normalizeMobile(payload.mobileNumber ?? sub.mobile_number);
      const email = sanitizePlainText(payload.email ?? sub.email, 140);
      const title = sanitizePlainText(payload.title ?? sub.title, 200);
      const categoryId = sanitizePlainText(payload.categoryId ?? sub.category_id, 60);
      const contentHtml = stripDangerousHtml(String(payload.contentHtml ?? sub.content_html));
      const contentPlain = htmlToPlain(contentHtml).slice(0, 25000);
      const excerpt = contentPlain.slice(0, 220);

      if (!contributorName || !title || !contentPlain || !mobileNumber) {
        return jsonResponse({ error: 'Contributor name, title, content, and mobile are required.' }, 400, headers);
      }

      const nextRevision = (sub.current_revision_number || 1) + 1;

      // Mark removed attachments as soft-deleted if removeAttachmentIds provided
      const removeIds: string[] = Array.isArray(payload.removeAttachmentIds) ? payload.removeAttachmentIds : [];
      if (removeIds.length > 0) {
        await supabase
          .from('souvenir_attachments')
          .update({ is_deleted: true })
          .eq('submission_id', sub.id)
          .in('id', removeIds);
      }

      // Insert newly added attachments (unapproved until admin approves)
      const newAtts = Array.isArray(payload.newAttachments) ? payload.newAttachments : [];
      if (newAtts.length > 0) {
        await supabase.from('souvenir_attachments').insert(
          newAtts.map((a: any, idx: number) => ({
            submission_id: sub.id,
            revision_number: nextRevision,
            attachment_role: sanitizePlainText(a.attachmentRole, 32),
            bucket_name: sanitizePlainText(a.bucketName, 40),
            storage_path: sanitizePlainText(a.storagePath, 300),
            thumbnail_path: a.thumbnailPath ? sanitizePlainText(a.thumbnailPath, 300) : null,
            file_name: sanitizePlainText(a.fileName || 'attachment', 180),
            file_ext: sanitizePlainText(a.fileExt || '', 16),
            mime_type: sanitizePlainText(a.mimeType || 'application/octet-stream', 120),
            original_size_bytes: Math.max(0, Number(a.originalSizeBytes || 0)),
            compressed_size_bytes: Math.max(0, Number(a.compressedSizeBytes || 0)),
            compression_status: a.compressionStatus || 'compressed',
            width: a.width ? Number(a.width) : null,
            height: a.height ? Number(a.height) : null,
            audio_duration_seconds: a.audioDurationSeconds ? Number(a.audioDurationSeconds) : null,
            display_order: 100 + idx,
            is_approved: false,
          }))
        );
      }

      const { data: activeAtts } = await supabase
        .from('souvenir_attachments')
        .select('id')
        .eq('submission_id', sub.id)
        .eq('is_deleted', false);

      const wasPublishedOrApproved = sub.moderation_status === 'approved' || sub.publication_status === 'published';

      // IMPORTANT RULE: Existing published snapshot stays intact if already published until admin re-approves!
      await supabase
        .from('souvenir_submissions')
        .update({
          contributor_name: contributorName,
          contributor_type: contributorType,
          ssc_batch: sscBatch,
          mobile_number: mobileNumber,
          email,
          title,
          category_id: categoryId,
          content_html: contentHtml,
          content_plain: contentPlain,
          excerpt,
          current_revision_number: nextRevision,
          moderation_status: 'pending',
          // Keep publication_status untouched if already published (live uses approved_content_snapshot!)
          publication_status: wasPublishedOrApproved ? sub.publication_status : 'unpublished',
        })
        .eq('id', sub.id);

      await Promise.all([
        supabase.from('souvenir_revisions').insert({
          submission_id: sub.id,
          revision_number: nextRevision,
          editor_role: 'contributor',
          editor_name: contributorName,
          editor_id: authUser?.id || null,
          title,
          category_id: categoryId,
          contributor_name: contributorName,
          contributor_type: contributorType,
          ssc_batch: sscBatch,
          content_html: contentHtml,
          content_plain: contentPlain,
          attachment_ids: (activeAtts || []).map((r: any) => r.id),
          revision_status: 'pending',
          change_summary: sanitizePlainText(payload.changeSummary || 'Contributor revision submitted', 240),
        }),
        supabase.from('souvenir_audit_logs').insert({
          actor_type: 'contributor',
          actor_id: authUser?.id || trackingId,
          actor_name: contributorName,
          action: wasPublishedOrApproved ? 'CONTRIBUTOR_REVISION_QUEUED' : 'CONTRIBUTOR_PENDING_UPDATED',
          resource_type: 'souvenir_submission',
          resource_id: sub.id,
          new_state: { revisionNumber: nextRevision, keptLivePublished: wasPublishedOrApproved },
        }),
      ]);

      return jsonResponse(
        {
          success: true,
          revisionNumber: nextRevision,
          keptLivePublished: wasPublishedOrApproved,
        },
        200,
        headers
      );
    }

    // 7. Public Signed Read URL (STRICTLY fails closed unless approved + published + approved attachment)
    if (action === 'sign_public_attachment') {
      const attachmentId = sanitizePlainText(payload.attachmentId, 60);
      if (!attachmentId) return jsonResponse({ error: 'Attachment ID required' }, 400, headers);

      const { data: att } = await supabase
        .from('souvenir_attachments')
        .select('*, souvenir_submissions!inner(moderation_status, publication_status, is_deleted)')
        .eq('id', attachmentId)
        .eq('is_deleted', false)
        .eq('is_approved', true)
        .neq('attachment_role', 'print_original')
        .maybeSingle();

      if (
        !att ||
        att.souvenir_submissions?.moderation_status !== 'approved' ||
        att.souvenir_submissions?.publication_status !== 'published' ||
        att.souvenir_submissions?.is_deleted === true
      ) {
        return jsonResponse({ error: 'Attachment is not publicly published.' }, 403, headers);
      }

      const { data: signed } = await supabase.storage
        .from(att.bucket_name)
        .createSignedUrl(att.storage_path, 300);

      let signedThumbUrl = null;
      if (att.thumbnail_path) {
        const { data: thumbSigned } = await supabase.storage
          .from('souvenir-thumbnails')
          .createSignedUrl(att.thumbnail_path, 300);
        signedThumbUrl = thumbSigned?.signedUrl || null;
      }

      return jsonResponse(
        {
          success: true,
          signedUrl: signed?.signedUrl || null,
          signedThumbnailUrl: signedThumbUrl,
        },
        200,
        headers
      );
    }

    // 7b. Dedicated Souvenir Staff Login (Login ID or Email -> Supabase Auth signInWithPassword)
    if (action === 'staff_login') {
      const rawLoginId = sanitizePlainText(payload.loginId, 120).trim();
      const rawPassword = String(payload.password ?? '');
      if (!rawLoginId || !rawPassword) {
        return jsonResponse({ error: 'Login ID and password are required.' }, 400, headers);
      }

      const clientIp = req.headers.get('x-forwarded-for') || 'unknown';
      const allowedIp = await checkRateLimit(supabase, `staff_login_ip:${clientIp}`, 30, 600);
      if (!allowedIp) {
        return jsonResponse({ error: 'Too many login attempts. Please wait a few minutes.' }, 429, headers);
      }

      const lowerLogin = rawLoginId.toLowerCase();
      const { data: staffRow } = await supabase
        .from('souvenir_staff')
        .select('*')
        .or(`login_id.ilike.${lowerLogin},display_email.ilike.${lowerLogin},auth_email.ilike.${lowerLogin}`)
        .maybeSingle();

      if (!staffRow) {
        return jsonResponse({ error: 'Invalid Login ID or password.' }, 401, headers);
      }
      if (staffRow.locked_until && new Date(staffRow.locked_until).getTime() > Date.now()) {
        return jsonResponse({ error: 'Account temporarily locked due to failed attempts. Try again in 15 minutes.' }, 423, headers);
      }
      if (staffRow.status !== 'active') {
        return jsonResponse({ error: `Your staff account is ${staffRow.status}. Please contact Super Admin.` }, 403, headers);
      }
      if (staffRow.expires_at && new Date(staffRow.expires_at).getTime() <= Date.now()) {
        return jsonResponse({ error: 'Your staff account access has expired. Contact Super Admin.' }, 403, headers);
      }

      const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY') || serviceKey;
      const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
      const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
        email: staffRow.auth_email,
        password: rawPassword,
      });

      if (signInErr || !signInData?.session) {
        const nextFails = Number(staffRow.failed_login_attempts || 0) + 1;
        await supabase
          .from('souvenir_staff')
          .update({
            failed_login_attempts: nextFails,
            locked_until: nextFails >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null,
          })
          .eq('id', staffRow.id);
        return jsonResponse({ error: 'Invalid Login ID or password.' }, 401, headers);
      }

      await Promise.all([
        supabase
          .from('souvenir_staff')
          .update({
            failed_login_attempts: 0,
            locked_until: null,
            last_login_at: new Date().toISOString(),
            last_activity_at: new Date().toISOString(),
          })
          .eq('id', staffRow.id),
        supabase.from('souvenir_staff_activity').insert({
          staff_id: staffRow.id,
          staff_name: staffRow.full_name,
          classification: staffRow.classification,
          designation: staffRow.designation,
          action: 'STAFF_LOGIN',
          notes: 'Signed in via Souvenir Staff Portal',
        }),
      ]);

      return jsonResponse(
        {
          success: true,
          session: {
            access_token: signInData.session.access_token,
            refresh_token: signInData.session.refresh_token,
          },
          mustChangePassword: Boolean(staffRow.must_change_password),
        },
        200,
        headers
      );
    }

    // 7c. Authenticated Staff Own Password Change (Mandatory on First Login)
    if (action === 'staff_change_own_password') {
      const callerUser = await getAuthenticatedUser(supabase, authHeader);
      if (!callerUser) {
        return jsonResponse({ error: 'Authentication required.' }, 401, headers);
      }
      const newPassword = String(payload.newPassword ?? '');
      if (newPassword.length < 8) {
        return jsonResponse({ error: 'New password must be at least 8 characters long.' }, 400, headers);
      }

      const { data: staffRow } = await supabase
        .from('souvenir_staff')
        .select('*')
        .eq('auth_user_id', callerUser.id)
        .maybeSingle();

      if (!staffRow || staffRow.status !== 'active') {
        return jsonResponse({ error: 'Active Souvenir Staff account required.' }, 403, headers);
      }
      if (staffRow.expires_at && new Date(staffRow.expires_at).getTime() <= Date.now()) {
        return jsonResponse({ error: 'Account access expired.' }, 403, headers);
      }

      const { error: pwErr } = await supabase.auth.admin.updateUserById(callerUser.id, {
        password: newPassword,
      });
      if (pwErr) {
        return jsonResponse({ error: pwErr.message || 'Could not update password.' }, 500, headers);
      }

      await Promise.all([
        supabase
          .from('souvenir_staff')
          .update({ must_change_password: false, last_activity_at: new Date().toISOString() })
          .eq('id', staffRow.id),
        supabase.from('souvenir_staff_activity').insert({
          staff_id: staffRow.id,
          staff_name: staffRow.full_name,
          classification: staffRow.classification,
          designation: staffRow.designation,
          action: 'STAFF_PASSWORD_CHANGED',
          notes: 'Staff completed password update',
        }),
      ]);

      return jsonResponse({ success: true }, 200, headers);
    }

    // ── STRICT SUPER ADMIN ONLY ENDPOINTS ───────────────────────────────────────
    const adminCheck = await verifySuperAdmin(supabase, authHeader);
    if (!adminCheck.ok) {
      return jsonResponse({ error: adminCheck.error || 'Super Admin authorization required' }, 403, headers);
    }
    const adminName = adminCheck.admin.full_name || adminCheck.admin.username || 'Super Admin';

    if (action === 'admin_get_submission_detail') {
      const subId = sanitizePlainText(payload.submissionId, 60);
      const [{ data: sub }, { data: atts }, { data: revs }] = await Promise.all([
        supabase.from('souvenir_submissions').select('*').eq('id', subId).maybeSingle(),
        supabase.from('souvenir_attachments').select('*').eq('submission_id', subId).eq('is_deleted', false).order('display_order'),
        supabase.from('souvenir_revisions').select('*').eq('submission_id', subId).order('revision_number', { ascending: false }),
      ]);

      if (!sub) return jsonResponse({ error: 'Submission not found' }, 404, headers);

      const mappedAtts = (atts || []).map((a: any) => ({
        ...a,
        attachmentRole: a.attachment_role,
        bucketName: a.bucket_name,
        storagePath: a.storage_path,
        thumbnailPath: a.thumbnail_path,
        printOriginalPath: a.print_original_path,
      }));
      const signedMap = await buildSignedAttachmentMap(supabase, mappedAtts, 600);

      return jsonResponse(
        {
          success: true,
          submission: sub,
          attachments: mappedAtts.map((a: any) => ({
            ...a,
            signedUrl: signedMap[a.id]?.url || null,
            signedThumbnailUrl: signedMap[a.id]?.thumbUrl || null,
          })),
          revisions: revs || [],
        },
        200,
        headers
      );
    }

    if (action === 'admin_update_submission') {
      const subId = sanitizePlainText(payload.submissionId, 60);
      const { data: sub } = await supabase.from('souvenir_submissions').select('*').eq('id', subId).maybeSingle();
      if (!sub) return jsonResponse({ error: 'Submission not found' }, 404, headers);

      const nextRev = (sub.current_revision_number || 1) + 1;
      const contentHtml = stripDangerousHtml(String(payload.contentHtml ?? sub.content_html));
      const contentPlain = htmlToPlain(contentHtml).slice(0, 25000);
      const excerpt = contentPlain.slice(0, 220);

      const updates = {
        contributor_name: sanitizePlainText(payload.contributorName ?? sub.contributor_name, 120),
        contributor_type: sanitizePlainText(payload.contributorType ?? sub.contributor_type, 40),
        ssc_batch: sanitizePlainText(payload.sscBatch ?? sub.ssc_batch, 40),
        mobile_number: normalizeMobile(payload.mobileNumber ?? sub.mobile_number),
        email: sanitizePlainText(payload.email ?? sub.email, 140),
        title: sanitizePlainText(payload.title ?? sub.title, 200),
        category_id: sanitizePlainText(payload.categoryId ?? sub.category_id, 60),
        content_html: contentHtml,
        content_plain: contentPlain,
        excerpt,
        is_featured: typeof payload.isFeatured === 'boolean' ? payload.isFeatured : sub.is_featured,
        admin_notes: sanitizePlainText(payload.adminNotes ?? sub.admin_notes, 2000),
        current_revision_number: nextRev,
      };

      await supabase.from('souvenir_submissions').update(updates).eq('id', subId);
      await Promise.all([
        supabase.from('souvenir_revisions').insert({
          submission_id: subId,
          revision_number: nextRev,
          editor_role: 'super_admin',
          editor_name: adminName,
          editor_id: adminCheck.user.id,
          title: updates.title,
          category_id: updates.category_id,
          contributor_name: updates.contributor_name,
          contributor_type: updates.contributor_type,
          ssc_batch: updates.ssc_batch,
          content_html: updates.content_html,
          content_plain: updates.content_plain,
          revision_status: 'pending',
          change_summary: sanitizePlainText(payload.changeSummary || 'Editorial edit by Super Admin', 240),
        }),
        supabase.from('souvenir_audit_logs').insert({
          actor_type: 'super_admin',
          actor_id: adminCheck.user.id,
          actor_name: adminName,
          action: 'ADMIN_EDITED_SUBMISSION',
          resource_type: 'souvenir_submission',
          resource_id: subId,
          previous_state: { title: sub.title, categoryId: sub.category_id },
          new_state: { title: updates.title, categoryId: updates.category_id, revisionNumber: nextRev },
        }),
      ]);

      return jsonResponse({ success: true, revisionNumber: nextRev }, 200, headers);
    }

    if (action === 'admin_bulk_action') {
      const ids: string[] = Array.isArray(payload.submissionIds) ? payload.submissionIds.slice(0, 200) : [];
      const bulkAction = String(payload.bulkAction || '');
      if (!ids.length) return jsonResponse({ error: 'No submissions selected.' }, 400, headers);

      let processed = 0;
      const errors: string[] = [];

      if (bulkAction === 'change_category' && payload.categoryId) {
        const { error } = await supabase
          .from('souvenir_submissions')
          .update({ category_id: sanitizePlainText(payload.categoryId, 60) })
          .in('id', ids);
        if (error) errors.push(error.message);
        else processed = ids.length;
      } else {
        for (const id of ids) {
          const res = await supabase.rpc('rpc_souvenir_admin_moderate_publish', {
            p_submission_id: id,
            p_action: bulkAction,
            p_page_id: payload.pageId || null,
            p_reason: sanitizePlainText(payload.reason || '', 500),
            p_admin_notes: null,
            p_admin_name: adminName,
          });
          if (res.error) errors.push(`${id}: ${res.error.message}`);
          else processed++;
        }
      }

      return jsonResponse({ success: errors.length === 0, processed, errors }, 200, headers);
    }

    if (action === 'admin_storage_audit') {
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
          .select('id, submission_id, bucket_name, storage_path, thumbnail_path, print_original_path, original_size_bytes, compressed_size_bytes, compression_status, file_name')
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
      const orphans: { bucket: string; path: string; sizeBytes: number; createdAt: string }[] = [];
      let totalFiles = 0;
      let totalBytes = 0;
      const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;

      const listRecursive = async (bucket: string, prefix = '') => {
        const { data: items } = await supabase.storage.from(bucket).list(prefix, { limit: 500 });
        for (const item of items || []) {
          const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
          if (!item.id) {
            await listRecursive(bucket, fullPath);
          } else {
            const size = Number(item.metadata?.size || 0);
            bucketBreakdown[bucket].files += 1;
            bucketBreakdown[bucket].bytes += size;
            totalFiles += 1;
            totalBytes += size;
            const createdMs = item.created_at ? new Date(item.created_at).getTime() : Date.now();
            if (bucket !== 'souvenir-exports' && !referencedSet.has(`${bucket}:${fullPath}`) && createdMs < cutoffMs) {
              orphans.push({ bucket, path: fullPath, sizeBytes: size, createdAt: item.created_at });
            }
          }
        }
      };

      for (const b of buckets) {
        bucketBreakdown[b] = { files: 0, bytes: 0 };
        await listRecursive(b);
      }

      const originalBytes = (activeAtts || []).reduce((acc: number, a: any) => acc + Number(a.original_size_bytes || 0), 0);
      const compressedBytes = (activeAtts || []).reduce((acc: number, a: any) => acc + Number(a.compressed_size_bytes || 0), 0);
      const largestFiles = [...(activeAtts || [])]
        .sort((a: any, b: any) => Number(b.compressed_size_bytes || 0) - Number(a.compressed_size_bytes || 0))
        .slice(0, 12);

      await supabase.from('souvenir_storage_metrics').insert({
        total_files: totalFiles,
        total_bytes: totalBytes,
        original_bytes: originalBytes,
        compressed_bytes: compressedBytes,
        bucket_breakdown: bucketBreakdown,
      });

      return jsonResponse(
        {
          success: true,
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
        },
        200,
        headers
      );
    }

    if (action === 'admin_cleanup_orphans') {
      const requested: { bucket: string; path: string }[] = Array.isArray(payload.orphans) ? payload.orphans.slice(0, 200) : [];
      const { data: activeAtts } = await supabase
        .from('souvenir_attachments')
        .select('bucket_name, storage_path, thumbnail_path, print_original_path')
        .eq('is_deleted', false);

      const referencedSet = new Set<string>();
      for (const a of activeAtts || []) {
        if (a.bucket_name && a.storage_path) referencedSet.add(`${a.bucket_name}:${a.storage_path}`);
        if (a.thumbnail_path) referencedSet.add(`souvenir-thumbnails:${a.thumbnail_path}`);
        if (a.print_original_path) referencedSet.add(`souvenir-images:${a.print_original_path}`);
      }

      let removed = 0;
      const byBucket: Record<string, string[]> = {};
      for (const item of requested) {
        if (!item?.bucket?.startsWith('souvenir-')) continue;
        if (referencedSet.has(`${item.bucket}:${item.path}`)) continue; // Double-guard: NEVER delete referenced file!
        byBucket[item.bucket] ??= [];
        byBucket[item.bucket].push(item.path);
      }

      for (const [b, paths] of Object.entries(byBucket)) {
        if (paths.length) {
          await supabase.storage.from(b).remove(paths);
          removed += paths.length;
        }
      }

      await supabase.from('souvenir_audit_logs').insert({
        actor_type: 'super_admin',
        actor_id: adminCheck.user.id,
        actor_name: adminName,
        action: 'STORAGE_ORPHAN_CLEANUP',
        resource_type: 'souvenir_storage',
        resource_id: 'souvenir-buckets',
        new_state: { removedCount: removed },
      });

      return jsonResponse({ success: true, removed }, 200, headers);
    }

    // ── SUPER ADMIN EXCLUSIVE SOUVENIR STAFF ACCOUNT PROVISIONING ─────────────
    if (action === 'admin_create_staff') {
      const fullName = sanitizePlainText(payload.fullName, 120);
      const rawLoginId = sanitizePlainText(payload.loginId, 40).toLowerCase().replace(/[^a-z0-9._-]/g, '');
      const displayEmail = sanitizePlainText(payload.email, 140).toLowerCase();
      const mobileNumber = normalizeMobile(payload.mobileNumber || '');
      const designation = sanitizePlainText(payload.designation, 120);
      const classification = payload.classification === 'student' ? 'student' : 'teacher';
      const roleId = sanitizePlainText(payload.roleId || (classification === 'student' ? 'student_editor' : 'teacher_editor'), 60);
      const status = ['active', 'inactive', 'suspended'].includes(payload.status) ? payload.status : 'active';
      const expiresAt = payload.expiresAt ? new Date(payload.expiresAt).toISOString() : null;
      const initialPassword = String(payload.initialPassword ?? '');
      const customPerms: string[] | null = Array.isArray(payload.permissions) ? payload.permissions : null;

      if (!fullName || rawLoginId.length < 3) {
        return jsonResponse({ error: 'Full name and Login ID (min 3 chars) are required.' }, 400, headers);
      }
      if (initialPassword.length < 8) {
        return jsonResponse({ error: 'Initial password must be at least 8 characters.' }, 400, headers);
      }

      const authEmail =
        displayEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(displayEmail)
          ? displayEmail
          : `${rawLoginId}.souvenir@staff.plscf65.online`;

      // Guard: never collide with existing admin_accounts or staff_accounts!
      const [{ data: existingAdmin }, { data: existingGateStaff }, { data: existingDup }] = await Promise.all([
        supabase.from('admin_accounts').select('id').eq('email', authEmail).maybeSingle(),
        supabase.from('staff_accounts').select('id').eq('email', authEmail).maybeSingle(),
        supabase.from('souvenir_staff').select('id').or(`login_id.eq.${rawLoginId},auth_email.eq.${authEmail}`).maybeSingle(),
      ]);
      if (existingAdmin || existingGateStaff) {
        return jsonResponse({ error: 'This email belongs to an existing system admin/gate staff account. Use a separate email or Souvenir Login ID.' }, 409, headers);
      }
      if (existingDup) {
        return jsonResponse({ error: 'A Souvenir Staff account with this Login ID or Email already exists.' }, 409, headers);
      }

      const { data: createdAuth, error: authCreateErr } = await supabase.auth.admin.createUser({
        email: authEmail,
        password: initialPassword,
        email_confirm: true,
        ban_duration: status === 'active' ? 'none' : '876000h',
        user_metadata: {
          full_name: fullName,
          souvenir_staff: true,
          login_id: rawLoginId,
          must_change_password: true,
        },
      });
      if (authCreateErr || !createdAuth?.user) {
        return jsonResponse({ error: authCreateErr?.message || 'Failed to create Auth user.' }, 500, headers);
      }

      const staffCode = `SUV-STF-${randomCode(5)}`;
      const { data: staffRow, error: staffInsErr } = await supabase
        .from('souvenir_staff')
        .insert({
          staff_code: staffCode,
          auth_user_id: createdAuth.user.id,
          full_name: fullName,
          login_id: rawLoginId,
          auth_email: authEmail,
          display_email: displayEmail || authEmail,
          mobile_number: mobileNumber,
          designation: designation || (classification === 'teacher' ? 'Teacher Editor' : 'Student Editor'),
          classification,
          role_id: roleId,
          status,
          must_change_password: true,
          expires_at: expiresAt,
          created_by: adminCheck.user.id,
          created_by_name: adminName,
        })
        .select('*')
        .single();

      if (staffInsErr || !staffRow) {
        await supabase.auth.admin.deleteUser(createdAuth.user.id);
        return jsonResponse({ error: staffInsErr?.message || 'Could not create staff profile.' }, 500, headers);
      }

      if (customPerms) {
        const { data: allPerms } = await supabase.from('souvenir_permissions').select('key');
        const permSet = new Set(customPerms);
        const rows = (allPerms || []).map((p: any) => ({
          staff_id: staffRow.id,
          permission_key: p.key,
          granted: permSet.has(p.key),
          updated_by: adminCheck.user.id,
        }));
        if (rows.length) await supabase.from('souvenir_staff_permissions').insert(rows);
      }

      await Promise.all([
        supabase.from('souvenir_notifications').insert({
          recipient_type: 'staff',
          recipient_staff_id: staffRow.id,
          event_type: 'ACCOUNT_CREATED',
          title_bn: 'স্মরণিকা সম্পাদনা পোর্টালে স্বাগতম',
          title_en: 'Welcome to Souvenir Editorial Portal',
          message_bn: `${adminName} আপনার জন্য (${staffCode}) অ্যাকাউন্ট তৈরি করেছেন। প্রথম লগইনে পাসওয়ার্ড পরিবর্তন করুন।`,
          message_en: `${adminName} created your editorial staff account (${staffCode}). Please change your temporary password on first login.`,
          created_by_name: adminName,
        }),
        supabase.from('souvenir_audit_logs').insert({
          actor_type: 'super_admin',
          actor_id: adminCheck.user.id,
          actor_name: adminName,
          action: 'CREATE_SOUVENIR_STAFF',
          resource_type: 'souvenir_staff',
          resource_id: staffRow.id,
          new_state: {
            staffCode,
            fullName,
            loginId: rawLoginId,
            classification,
            roleId,
            status,
          },
        }),
      ]);

      return jsonResponse({ success: true, staff: staffRow }, 201, headers);
    }

    if (action === 'admin_update_staff') {
      const staffId = sanitizePlainText(payload.staffId, 60);
      const { data: existing } = await supabase.from('souvenir_staff').select('*').eq('id', staffId).maybeSingle();
      if (!existing) return jsonResponse({ error: 'Staff account not found.' }, 404, headers);

      const fullName = sanitizePlainText(payload.fullName || existing.full_name, 120);
      const displayEmail = sanitizePlainText(payload.email ?? existing.display_email, 140).toLowerCase();
      const mobileNumber = normalizeMobile(payload.mobileNumber ?? existing.mobile_number);
      const designation = sanitizePlainText(payload.designation ?? existing.designation, 120);
      const classification = payload.classification === 'student' ? 'student' : 'teacher';
      const expiresAt = payload.expiresAt ? new Date(payload.expiresAt).toISOString() : null;

      await supabase
        .from('souvenir_staff')
        .update({
          full_name: fullName,
          display_email: displayEmail,
          mobile_number: mobileNumber,
          designation,
          classification,
          expires_at: expiresAt,
        })
        .eq('id', staffId);

      await supabase.from('souvenir_audit_logs').insert({
        actor_type: 'super_admin',
        actor_id: adminCheck.user.id,
        actor_name: adminName,
        action: 'UPDATE_SOUVENIR_STAFF',
        resource_type: 'souvenir_staff',
        resource_id: staffId,
        previous_state: { fullName: existing.full_name, designation: existing.designation, classification: existing.classification },
        new_state: { fullName, designation, classification },
      });

      return jsonResponse({ success: true }, 200, headers);
    }

    if (action === 'admin_reset_staff_password') {
      const staffId = sanitizePlainText(payload.staffId, 60);
      const newPassword = String(payload.newPassword ?? '');
      if (newPassword.length < 8) {
        return jsonResponse({ error: 'New password must be at least 8 characters.' }, 400, headers);
      }

      const { data: st } = await supabase.from('souvenir_staff').select('*').eq('id', staffId).maybeSingle();
      if (!st) return jsonResponse({ error: 'Staff account not found.' }, 404, headers);

      const { error: pwErr } = await supabase.auth.admin.updateUserById(st.auth_user_id, {
        password: newPassword,
      });
      if (pwErr) return jsonResponse({ error: pwErr.message }, 500, headers);

      await supabase.auth.admin.signOut(st.auth_user_id).catch(() => undefined);
      await Promise.all([
        supabase.from('souvenir_staff').update({ must_change_password: true }).eq('id', staffId),
        supabase.from('souvenir_audit_logs').insert({
          actor_type: 'super_admin',
          actor_id: adminCheck.user.id,
          actor_name: adminName,
          action: 'RESET_SOUVENIR_STAFF_PASSWORD',
          resource_type: 'souvenir_staff',
          resource_id: staffId,
          new_state: { mustChangePassword: true },
        }),
      ]);

      return jsonResponse({ success: true }, 200, headers);
    }

    if (action === 'admin_set_staff_status') {
      const staffId = sanitizePlainText(payload.staffId, 60);
      const nextStatus = ['active', 'inactive', 'suspended'].includes(payload.status) ? payload.status : null;
      if (!nextStatus) return jsonResponse({ error: 'Invalid status' }, 400, headers);

      const { data: st } = await supabase.from('souvenir_staff').select('*').eq('id', staffId).maybeSingle();
      if (!st) return jsonResponse({ error: 'Staff account not found.' }, 404, headers);

      await supabase.auth.admin.updateUserById(st.auth_user_id, {
        ban_duration: nextStatus === 'active' ? 'none' : '876000h',
      });
      if (nextStatus !== 'active') {
        await supabase.auth.admin.signOut(st.auth_user_id).catch(() => undefined);
      }

      await Promise.all([
        supabase.from('souvenir_staff').update({ status: nextStatus }).eq('id', staffId),
        supabase.from('souvenir_audit_logs').insert({
          actor_type: 'super_admin',
          actor_id: adminCheck.user.id,
          actor_name: adminName,
          action: 'SET_SOUVENIR_STAFF_STATUS',
          resource_type: 'souvenir_staff',
          resource_id: staffId,
          previous_state: { status: st.status },
          new_state: { status: nextStatus },
        }),
      ]);

      return jsonResponse({ success: true }, 200, headers);
    }

    if (action === 'admin_revoke_staff_sessions') {
      const staffId = sanitizePlainText(payload.staffId, 60);
      const { data: st } = await supabase.from('souvenir_staff').select('auth_user_id, full_name').eq('id', staffId).maybeSingle();
      if (!st) return jsonResponse({ error: 'Staff account not found.' }, 404, headers);

      await supabase.auth.admin.signOut(st.auth_user_id).catch(() => undefined);
      await supabase.from('souvenir_audit_logs').insert({
        actor_type: 'super_admin',
        actor_id: adminCheck.user.id,
        actor_name: adminName,
        action: 'REVOKE_SOUVENIR_STAFF_SESSIONS',
        resource_type: 'souvenir_staff',
        resource_id: staffId,
        new_state: { fullName: st.full_name },
      });

      return jsonResponse({ success: true }, 200, headers);
    }

    return jsonResponse({ error: `Unknown action: ${action}` }, 400, headers);
  } catch (err: any) {
    console.error('[souvenir-api] unhandled error:', err);
    return jsonResponse({ error: err?.message || 'Unexpected error in souvenir-api' }, 500, headers);
  }
});
