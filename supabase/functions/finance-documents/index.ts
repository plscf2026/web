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
  if (/^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return false;
}

function buildCorsHeaders(origin: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin && isOriginAllowed(origin) ? origin : 'https://plscf65.online',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

function jsonResponse(body: Record<string, unknown>, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function isWithinDhakaSchedule(startDhaka?: string | null, endDhaka?: string | null): boolean {
  const nowDhakaMs = Date.now() + 6 * 60 * 60 * 1000;
  const parseDhaka = (raw?: string | null): number | null => {
    if (!raw || !raw.trim()) return null;
    const normalized = raw.trim().replace(' ', 'T');
    const ms = Date.parse(`${normalized}+06:00`);
    return Number.isFinite(ms) ? ms : null;
  };
  const startMs = parseDhaka(startDhaka);
  const endMs = parseDhaka(endDhaka);
  if (startMs !== null && nowDhakaMs < startMs) return false;
  if (endMs !== null && nowDhakaMs > endMs) return false;
  return true;
}

serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  const cors = buildCorsHeaders(origin);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (!isOriginAllowed(origin)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, cors);
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, cors);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return jsonResponse({ error: 'Server configuration error' }, 500, cors);
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').toLowerCase();
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    let callerIsSuperAdmin = false;
    if (token) {
      const { data: userData } = await adminClient.auth.getUser(token);
      const uid = userData?.user?.id;
      if (uid) {
        const { data: adminRow } = await adminClient
          .from('admin_accounts')
          .select('id, role, status, is_locked')
          .eq('auth_user_id', uid)
          .limit(1)
          .maybeSingle();

        if (
          adminRow &&
          String(adminRow.role || '').trim().toLowerCase() === 'super_admin' &&
          !adminRow.is_locked &&
          String(adminRow.status || 'ACTIVE').toUpperCase() === 'ACTIVE'
        ) {
          callerIsSuperAdmin = true;
        }
      }
    }

    if (action === 'admin_signed_url') {
      if (!callerIsSuperAdmin) {
        return jsonResponse({ error: 'Unauthorized: Super Admin required' }, 403, cors);
      }

      const bucket = String(body?.bucket || 'finance-documents');
      const path = String(body?.path || '').trim();
      if (bucket !== 'finance-documents' || !path || path.includes('..')) {
        return jsonResponse({ error: 'Invalid storage path' }, 400, cors);
      }

      const { data: signed, error } = await adminClient.storage
        .from(bucket)
        .createSignedUrl(path, 300);

      if (error || !signed?.signedUrl) {
        return jsonResponse({ error: error?.message || 'Unable to generate signed URL' }, 404, cors);
      }

      return jsonResponse({ signedUrl: signed.signedUrl, expiresIn: 300 }, 200, cors);
    }

    if (action === 'public_document_signed_url') {
      const documentId = String(body?.documentId || '').trim();
      if (!documentId) {
        return jsonResponse({ error: 'documentId is required' }, 400, cors);
      }

      const { data: pubSettings } = await adminClient
        .from('finance_publication_settings')
        .select('is_enabled, is_published, visibility_toggles, publish_start_at_dhaka, unpublish_at_dhaka')
        .eq('id', 'default')
        .maybeSingle();

      const receiptPreviewsEnabled = Boolean(pubSettings?.visibility_toggles?.receiptPreviews);
      const isPublishedLive =
        Boolean(pubSettings?.is_enabled) &&
        Boolean(pubSettings?.is_published) &&
        isWithinDhakaSchedule(pubSettings?.publish_start_at_dhaka, pubSettings?.unpublish_at_dhaka);

      if (!callerIsSuperAdmin && (!isPublishedLive || !receiptPreviewsEnabled)) {
        return jsonResponse({ error: 'Public receipt previews are currently disabled' }, 403, cors);
      }

      const { data: doc } = await adminClient
        .from('finance_expense_documents')
        .select('id, bucket_name, storage_path, public_visibility, is_current, expense_id, original_filename, mime_type')
        .eq('id', documentId)
        .maybeSingle();

      if (!doc || !doc.is_current) {
        return jsonResponse({ error: 'Document not found' }, 404, cors);
      }

      if (!callerIsSuperAdmin && !['PUBLIC', 'APPROVED_PUBLIC_PREVIEW'].includes(doc.public_visibility)) {
        return jsonResponse({ error: 'Document is private' }, 403, cors);
      }

      const { data: exp } = await adminClient
        .from('finance_expenses')
        .select('id, status, public_visibility')
        .eq('id', doc.expense_id)
        .maybeSingle();

      if (!callerIsSuperAdmin && (!exp || exp.status !== 'APPROVED' || !exp.public_visibility)) {
        return jsonResponse({ error: 'Parent expense is not publicly approved' }, 403, cors);
      }

      const { data: signed, error } = await adminClient.storage
        .from(doc.bucket_name || 'finance-documents')
        .createSignedUrl(doc.storage_path, 120);

      if (error || !signed?.signedUrl) {
        return jsonResponse({ error: 'Unable to sign document' }, 404, cors);
      }

      return jsonResponse(
        {
          signedUrl: signed.signedUrl,
          expiresIn: 120,
          filename: doc.original_filename,
          mimeType: doc.mime_type,
        },
        200,
        cors
      );
    }

    return jsonResponse({ error: 'Unknown action' }, 400, cors);
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Internal error' }, 500, cors);
  }
});
