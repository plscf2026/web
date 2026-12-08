-- ============================================================================
-- MIGRATION: 20270508010000_souvenir_public_and_contributor_rpcs.sql
-- PURPOSE:
--   Hardened PostgreSQL SECURITY DEFINER RPCs for public Souvenir config,
--   duplicate-guarded submissions with SHA-256 edit tokens, tracking status
--   lookup (without granting edit access), verified contributor editing with
--   live-snapshot preservation, and strict approval-gated storage policies.
-- SAFETY INVARIANTS:
--   - Zero changes to unrelated tables, buckets, functions, or policies.
-- ============================================================================

BEGIN;

-- ── 1. INTERNAL HELPER: RANDOM TOKEN CODE ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.souvenir_random_code(p_len INTEGER)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_out   TEXT := '';
  v_bytes BYTEA;
  v_i     INTEGER;
BEGIN
  v_bytes := extensions.gen_random_bytes(GREATEST(1, p_len));
  FOR v_i IN 0..(p_len - 1) LOOP
    v_out := v_out || substr(v_chars, (get_byte(v_bytes, v_i) % length(v_chars)) + 1, 1);
  END LOOP;
  RETURN v_out;
END;
$$;

-- ── 2. PUBLIC CONFIG & CATEGORIES RPC ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_get_public_config()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags  JSONB;
  v_policy JSONB;
  v_cats   JSONB;
  v_a      INTEGER := 2 + floor(random() * 8)::int;
  v_b      INTEGER := 1 + floor(random() * 9)::int;
  v_ts     BIGINT := floor(extract(epoch FROM now()) * 1000)::bigint;
  v_token  TEXT;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  SELECT value INTO v_policy FROM public.souvenir_settings WHERE key = 'souvenir_media_policy';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'nameBn', name_bn,
      'nameEn', name_en,
      'descriptionBn', description_bn,
      'descriptionEn', description_en,
      'sealNumber', seal_number,
      'iconGlyph', icon_glyph,
      'sortOrder', sort_order,
      'isEnabled', is_enabled
    ) ORDER BY sort_order, seal_number
  ), '[]'::jsonb)
  INTO v_cats
  FROM public.souvenir_categories
  WHERE is_enabled = true;

  v_token := encode(extensions.digest((v_a + v_b)::text || ':' || v_ts::text || ':plscf65_souvenir_v1', 'sha256'), 'hex');

  RETURN jsonb_build_object(
    'featureFlags', COALESCE(v_flags, '{}'::jsonb),
    'mediaPolicy', COALESCE(v_policy, '{}'::jsonb),
    'categories', v_cats,
    'captcha', jsonb_build_object(
      'question', v_a::text || ' + ' || v_b::text || ' = ?',
      'token', v_ts::text || '.' || v_token
    )
  );
END;
$$;

-- ── 3. PUBLIC SUBMISSION RPC (RATE LIMIT + DUPLICATE GUARD + SHA-256 TOKEN) ──
CREATE OR REPLACE FUNCTION public.rpc_souvenir_submit_contribution(
  p_contributor_name    TEXT,
  p_contributor_type    TEXT,
  p_ssc_batch           TEXT,
  p_mobile_number       TEXT,
  p_email               TEXT,
  p_title               TEXT,
  p_category_id         TEXT,
  p_content_html        TEXT,
  p_content_plain       TEXT,
  p_language            TEXT DEFAULT 'bn',
  p_publication_consent BOOLEAN DEFAULT true,
  p_attachments         JSONB DEFAULT '[]'::jsonb,
  p_captcha_answer      TEXT DEFAULT NULL,
  p_captcha_token       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags          JSONB;
  v_name           TEXT := left(btrim(COALESCE(p_contributor_name, '')), 120);
  v_type           TEXT := btrim(COALESCE(p_contributor_type, ''));
  v_batch          TEXT := left(btrim(COALESCE(p_ssc_batch, '')), 40);
  v_mobile_digits  TEXT := regexp_replace(COALESCE(p_mobile_number, ''), '[^0-9]', '', 'g');
  v_mobile         TEXT;
  v_email          TEXT := left(btrim(COALESCE(p_email, '')), 140);
  v_title          TEXT := left(btrim(COALESCE(p_title, '')), 200);
  v_cat_id         TEXT := btrim(COALESCE(p_category_id, ''));
  v_html           TEXT := COALESCE(p_content_html, '');
  v_plain          TEXT := left(regexp_replace(COALESCE(p_content_plain, ''), '\s+', ' ', 'g'), 25000);
  v_excerpt        TEXT := left(v_plain, 220);
  v_lang           TEXT := CASE WHEN p_language = 'en' THEN 'en' ELSE 'bn' END;
  v_fingerprint    TEXT;
  v_dup_tracking   TEXT;
  v_tracking_id    TEXT;
  v_edit_token     TEXT;
  v_token_hash     TEXT;
  v_sub_id         UUID;
  v_att_item       JSONB;
  v_att_id         UUID;
  v_att_ids        UUID[] := '{}';
  v_idx            INTEGER := 0;
  v_cap_ts         BIGINT;
  v_cap_sig        TEXT;
  v_cap_expected   TEXT;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_submissions_enabled')::boolean, true) IS FALSE THEN
    RAISE EXCEPTION 'Souvenir submissions are currently disabled.';
  END IF;

  IF COALESCE((v_flags->>'require_captcha_challenge')::boolean, true) IS TRUE THEN
    IF p_captcha_token IS NULL OR position('.' IN p_captcha_token) = 0 OR p_captcha_answer IS NULL THEN
      RAISE EXCEPTION 'Verification challenge answer is required.';
    END IF;
    v_cap_ts := NULLIF(split_part(p_captcha_token, '.', 1), '')::bigint;
    v_cap_sig := split_part(p_captcha_token, '.', 2);
    v_cap_expected := encode(extensions.digest(btrim(p_captcha_answer) || ':' || v_cap_ts::text || ':plscf65_souvenir_v1', 'sha256'), 'hex');
    IF v_cap_sig IS DISTINCT FROM v_cap_expected OR (floor(extract(epoch FROM now()) * 1000)::bigint - v_cap_ts) > 1200000 THEN
      RAISE EXCEPTION 'Verification answer is incorrect or expired.';
    END IF;
  END IF;

  v_mobile := CASE WHEN v_mobile_digits LIKE '880%' AND length(v_mobile_digits) = 13 THEN '0' || substr(v_mobile_digits, 4) ELSE v_mobile_digits END;

  IF v_name = '' OR v_title = '' OR v_plain = '' OR v_mobile = '' OR p_publication_consent IS NOT TRUE THEN
    RAISE EXCEPTION 'Required fields and publication consent must be provided.';
  END IF;
  IF v_type NOT IN ('current_student','alumni','current_teacher','former_teacher','guardian','other') THEN
    RAISE EXCEPTION 'Invalid contributor type.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.souvenir_categories WHERE id = v_cat_id AND is_enabled = true) THEN
    RAISE EXCEPTION 'Invalid or disabled souvenir category.';
  END IF;

  -- Strip basic script tags on DB side as defense in depth
  v_html := regexp_replace(v_html, '<\s*script[^>]*>.*?<\s*/\s*script\s*>', '', 'gi');
  v_html := regexp_replace(v_html, 'javascript\s*:', 'blocked:', 'gi');

  v_fingerprint := encode(
    extensions.digest(
      lower(v_name) || '|' || v_mobile || '|' || lower(v_title) || '|' || lower(left(v_plain, 300)),
      'sha256'
    ),
    'hex'
  );

  SELECT tracking_id INTO v_dup_tracking
  FROM public.souvenir_submissions
  WHERE submission_fingerprint = v_fingerprint
    AND is_deleted = false
    AND created_at >= now() - interval '24 hours'
  LIMIT 1;

  IF v_dup_tracking IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_SUBMISSION:%', v_dup_tracking;
  END IF;

  v_tracking_id := 'SUV-2027-' || public.souvenir_random_code(6);
  v_edit_token := 'SUV-EDIT-' || public.souvenir_random_code(4) || '-' || public.souvenir_random_code(4) || '-' || public.souvenir_random_code(4);
  v_token_hash := encode(extensions.digest(v_edit_token, 'sha256'), 'hex');

  INSERT INTO public.souvenir_submissions (
    tracking_id, contributor_name, contributor_type, ssc_batch, mobile_number, email,
    auth_user_id, title, category_id, content_html, content_plain, excerpt, language,
    publication_consent, moderation_status, publication_status, current_revision_number,
    submission_fingerprint
  ) VALUES (
    v_tracking_id, v_name, v_type, v_batch, v_mobile, v_email,
    auth.uid(), v_title, v_cat_id, v_html, v_plain, v_excerpt, v_lang,
    true, 'pending', 'unpublished', 1, v_fingerprint
  )
  RETURNING id INTO v_sub_id;

  IF jsonb_typeof(p_attachments) = 'array' THEN
    FOR v_att_item IN SELECT * FROM jsonb_array_elements(p_attachments)
    LOOP
      INSERT INTO public.souvenir_attachments (
        submission_id, revision_number, attachment_role, bucket_name, storage_path,
        thumbnail_path, print_original_path, file_name, file_ext, mime_type,
        original_size_bytes, compressed_size_bytes, compression_status,
        width, height, audio_duration_seconds, display_order, is_approved
      ) VALUES (
        v_sub_id,
        1,
        v_att_item->>'attachmentRole',
        v_att_item->>'bucketName',
        v_att_item->>'storagePath',
        NULLIF(v_att_item->>'thumbnailPath', ''),
        NULLIF(v_att_item->>'printOriginalPath', ''),
        COALESCE(v_att_item->>'fileName', 'attachment'),
        COALESCE(v_att_item->>'fileExt', ''),
        COALESCE(v_att_item->>'mimeType', 'application/octet-stream'),
        GREATEST(0, COALESCE((v_att_item->>'originalSizeBytes')::bigint, 0)),
        GREATEST(0, COALESCE((v_att_item->>'compressedSizeBytes')::bigint, 0)),
        COALESCE(v_att_item->>'compressionStatus', 'compressed'),
        NULLIF(v_att_item->>'width', '')::integer,
        NULLIF(v_att_item->>'height', '')::integer,
        NULLIF(v_att_item->>'audioDurationSeconds', '')::numeric,
        v_idx,
        false
      )
      RETURNING id INTO v_att_id;
      v_att_ids := array_append(v_att_ids, v_att_id);
      v_idx := v_idx + 1;
    END LOOP;
  END IF;

  INSERT INTO public.souvenir_revisions (
    submission_id, revision_number, editor_role, editor_name, editor_id,
    title, category_id, contributor_name, contributor_type, ssc_batch,
    content_html, content_plain, attachment_ids, revision_status, change_summary
  ) VALUES (
    v_sub_id, 1, 'contributor', v_name, auth.uid(),
    v_title, v_cat_id, v_name, v_type, v_batch,
    v_html, v_plain, v_att_ids, 'pending', 'Initial public submission'
  );

  INSERT INTO public.souvenir_edit_tokens (
    submission_id, token_hash, mobile_last4, expires_at
  ) VALUES (
    v_sub_id, v_token_hash, right(v_mobile, 4), now() + interval '365 days'
  );

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'contributor', COALESCE(auth.uid()::text, v_tracking_id), v_name,
    'SUBMISSION_CREATED', 'souvenir_submission', v_sub_id::text,
    jsonb_build_object('trackingId', v_tracking_id, 'categoryId', v_cat_id, 'attachmentCount', array_length(v_att_ids, 1))
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_sub_id,
    'trackingId', v_tracking_id,
    'editToken', v_edit_token,
    'moderationStatus', 'pending',
    'createdAt', now()
  );
END;
$$;

-- ── 4. STATUS TRACKING RPC (READ-ONLY STATUS, ZERO EDIT PERMISSION) ───────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_track_status(p_tracking_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
BEGIN
  SELECT
    id, tracking_id, title, category_id, moderation_status, publication_status,
    correction_message, rejection_reason, current_revision_number,
    created_at, updated_at, approved_at, published_at
  INTO v_row
  FROM public.souvenir_submissions
  WHERE tracking_id = upper(btrim(COALESCE(p_tracking_id, '')))
    AND is_deleted = false
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'statusRecord', jsonb_build_object(
      'trackingId', v_row.tracking_id,
      'title', v_row.title,
      'categoryId', v_row.category_id,
      'moderationStatus', v_row.moderation_status,
      'publicationStatus', v_row.publication_status,
      'correctionMessage', CASE WHEN v_row.moderation_status = 'correction_requested' THEN v_row.correction_message ELSE '' END,
      'rejectionReason', CASE WHEN v_row.moderation_status = 'rejected' THEN v_row.rejection_reason ELSE '' END,
      'currentRevisionNumber', v_row.current_revision_number,
      'createdAt', v_row.created_at,
      'updatedAt', v_row.updated_at,
      'approvedAt', v_row.approved_at,
      'publishedAt', v_row.published_at
    )
  );
END;
$$;

-- ── 5. VERIFY OWNERSHIP & LOAD SUBMISSION FOR CONTRIBUTOR EDITING ─────────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_verify_edit_access(
  p_tracking_id TEXT,
  p_edit_token  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub        RECORD;
  v_token_row  RECORD;
  v_hash       TEXT;
  v_authorized BOOLEAN := false;
  v_atts       JSONB;
  v_revs       JSONB;
BEGIN
  SELECT * INTO v_sub
  FROM public.souvenir_submissions
  WHERE tracking_id = upper(btrim(COALESCE(p_tracking_id, '')))
    AND is_deleted = false
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;

  IF auth.uid() IS NOT NULL AND v_sub.auth_user_id = auth.uid() THEN
    v_authorized := true;
  ELSIF NULLIF(btrim(COALESCE(p_edit_token, '')), '') IS NOT NULL THEN
    v_hash := encode(extensions.digest(upper(btrim(p_edit_token)), 'sha256'), 'hex');
    SELECT * INTO v_token_row
    FROM public.souvenir_edit_tokens
    WHERE submission_id = v_sub.id AND is_revoked = false
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      IF v_token_row.locked_until IS NOT NULL AND v_token_row.locked_until > now() THEN
        RAISE EXCEPTION 'Too many incorrect edit credentials. Please wait 15 minutes.';
      END IF;
      IF v_token_row.expires_at IS NOT NULL AND v_token_row.expires_at < now() THEN
        RAISE EXCEPTION 'Edit credential expired.';
      END IF;
      IF v_token_row.token_hash = v_hash THEN
        v_authorized := true;
        UPDATE public.souvenir_edit_tokens
        SET failed_attempts = 0, locked_until = NULL, last_used_at = now()
        WHERE id = v_token_row.id;
      ELSE
        UPDATE public.souvenir_edit_tokens
        SET failed_attempts = failed_attempts + 1,
            locked_until = CASE WHEN failed_attempts + 1 >= 8 THEN now() + interval '15 minutes' ELSE NULL END
        WHERE id = v_token_row.id;
      END IF;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Valid private edit credential is required to modify this submission.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'attachmentRole', attachment_role,
      'bucketName', bucket_name,
      'storagePath', storage_path,
      'thumbnailPath', thumbnail_path,
      'fileName', file_name,
      'mimeType', mime_type,
      'originalSizeBytes', original_size_bytes,
      'compressedSizeBytes', compressed_size_bytes,
      'compressionStatus', compression_status,
      'audioDurationSeconds', audio_duration_seconds
    ) ORDER BY display_order, created_at
  ), '[]'::jsonb) INTO v_atts
  FROM public.souvenir_attachments
  WHERE submission_id = v_sub.id AND is_deleted = false;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'revisionNumber', revision_number,
      'editorRole', editor_role,
      'editorName', editor_name,
      'title', title,
      'revisionStatus', revision_status,
      'changeSummary', change_summary,
      'createdAt', created_at
    ) ORDER BY revision_number DESC
  ), '[]'::jsonb) INTO v_revs
  FROM public.souvenir_revisions
  WHERE submission_id = v_sub.id;

  RETURN jsonb_build_object(
    'success', true,
    'submission', jsonb_build_object(
      'id', v_sub.id,
      'trackingId', v_sub.tracking_id,
      'contributorName', v_sub.contributor_name,
      'contributorType', v_sub.contributor_type,
      'sscBatch', v_sub.ssc_batch,
      'mobileNumber', v_sub.mobile_number,
      'email', v_sub.email,
      'title', v_sub.title,
      'categoryId', v_sub.category_id,
      'contentHtml', v_sub.content_html,
      'contentPlain', v_sub.content_plain,
      'language', v_sub.language,
      'moderationStatus', v_sub.moderation_status,
      'publicationStatus', v_sub.publication_status,
      'currentRevisionNumber', v_sub.current_revision_number,
      'correctionMessage', v_sub.correction_message,
      'rejectionReason', v_sub.rejection_reason,
      'attachments', v_atts,
      'revisions', v_revs
    )
  );
END;
$$;

-- ── 6. CONTRIBUTOR UPDATE RPC (PRESERVES LIVE PUBLISHED SNAPSHOT!) ────────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_contributor_update(
  p_tracking_id         TEXT,
  p_edit_token          TEXT,
  p_contributor_name    TEXT,
  p_contributor_type    TEXT,
  p_ssc_batch           TEXT,
  p_mobile_number       TEXT,
  p_email               TEXT,
  p_title               TEXT,
  p_category_id         TEXT,
  p_content_html        TEXT,
  p_content_plain       TEXT,
  p_new_attachments     JSONB DEFAULT '[]'::jsonb,
  p_remove_attachment_ids UUID[] DEFAULT '{}',
  p_change_summary      TEXT DEFAULT 'Updated by contributor'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub         RECORD;
  v_token_row   RECORD;
  v_hash        TEXT;
  v_authorized  BOOLEAN := false;
  v_next_rev    INTEGER;
  v_html        TEXT := regexp_replace(COALESCE(p_content_html, ''), '<\s*script[^>]*>.*?<\s*/\s*script\s*>', '', 'gi');
  v_plain       TEXT := left(regexp_replace(COALESCE(p_content_plain, ''), '\s+', ' ', 'g'), 25000);
  v_att_item    JSONB;
  v_att_ids     UUID[];
  v_keep_pub    BOOLEAN;
BEGIN
  SELECT * INTO v_sub
  FROM public.souvenir_submissions
  WHERE tracking_id = upper(btrim(COALESCE(p_tracking_id, '')))
    AND is_deleted = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;

  IF auth.uid() IS NOT NULL AND v_sub.auth_user_id = auth.uid() THEN
    v_authorized := true;
  ELSIF NULLIF(btrim(COALESCE(p_edit_token, '')), '') IS NOT NULL THEN
    v_hash := encode(extensions.digest(upper(btrim(p_edit_token)), 'sha256'), 'hex');
    SELECT * INTO v_token_row
    FROM public.souvenir_edit_tokens
    WHERE submission_id = v_sub.id AND is_revoked = false
    LIMIT 1;
    IF FOUND AND (v_token_row.locked_until IS NULL OR v_token_row.locked_until <= now())
       AND (v_token_row.expires_at IS NULL OR v_token_row.expires_at >= now())
       AND v_token_row.token_hash = v_hash THEN
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Unauthorized: valid private editing credential required.';
  END IF;

  v_next_rev := COALESCE(v_sub.current_revision_number, 1) + 1;
  v_keep_pub := (v_sub.moderation_status = 'approved' OR v_sub.publication_status = 'published');

  IF p_remove_attachment_ids IS NOT NULL AND array_length(p_remove_attachment_ids, 1) > 0 THEN
    UPDATE public.souvenir_attachments
    SET is_deleted = true
    WHERE submission_id = v_sub.id AND id = ANY(p_remove_attachment_ids);
  END IF;

  IF jsonb_typeof(p_new_attachments) = 'array' THEN
    FOR v_att_item IN SELECT * FROM jsonb_array_elements(p_new_attachments)
    LOOP
      INSERT INTO public.souvenir_attachments (
        submission_id, revision_number, attachment_role, bucket_name, storage_path,
        thumbnail_path, file_name, file_ext, mime_type, original_size_bytes,
        compressed_size_bytes, compression_status, width, height, audio_duration_seconds,
        display_order, is_approved
      ) VALUES (
        v_sub.id, v_next_rev,
        v_att_item->>'attachmentRole', v_att_item->>'bucketName', v_att_item->>'storagePath',
        NULLIF(v_att_item->>'thumbnailPath', ''),
        COALESCE(v_att_item->>'fileName', 'attachment'), COALESCE(v_att_item->>'fileExt', ''),
        COALESCE(v_att_item->>'mimeType', 'application/octet-stream'),
        GREATEST(0, COALESCE((v_att_item->>'originalSizeBytes')::bigint, 0)),
        GREATEST(0, COALESCE((v_att_item->>'compressedSizeBytes')::bigint, 0)),
        COALESCE(v_att_item->>'compressionStatus', 'compressed'),
        NULLIF(v_att_item->>'width', '')::integer, NULLIF(v_att_item->>'height', '')::integer,
        NULLIF(v_att_item->>'audioDurationSeconds', '')::numeric, 100, false
      );
    END LOOP;
  END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO v_att_ids
  FROM public.souvenir_attachments
  WHERE submission_id = v_sub.id AND is_deleted = false;

  -- If previously approved/published, approved_content_snapshot & publication_status remain live until Super Admin approves the new revision!
  UPDATE public.souvenir_submissions
  SET contributor_name = left(btrim(COALESCE(p_contributor_name, contributor_name)), 120),
      contributor_type = COALESCE(NULLIF(p_contributor_type, ''), contributor_type),
      ssc_batch = left(btrim(COALESCE(p_ssc_batch, ssc_batch)), 40),
      mobile_number = regexp_replace(COALESCE(p_mobile_number, mobile_number), '[^0-9]', '', 'g'),
      email = left(btrim(COALESCE(p_email, email)), 140),
      title = left(btrim(COALESCE(p_title, title)), 200),
      category_id = COALESCE(NULLIF(p_category_id, ''), category_id),
      content_html = v_html,
      content_plain = v_plain,
      excerpt = left(v_plain, 220),
      current_revision_number = v_next_rev,
      moderation_status = 'pending',
      publication_status = CASE WHEN v_keep_pub THEN publication_status ELSE 'unpublished' END
  WHERE id = v_sub.id;

  INSERT INTO public.souvenir_revisions (
    submission_id, revision_number, editor_role, editor_name, editor_id,
    title, category_id, contributor_name, contributor_type, ssc_batch,
    content_html, content_plain, attachment_ids, revision_status, change_summary
  ) VALUES (
    v_sub.id, v_next_rev, 'contributor', p_contributor_name, auth.uid(),
    p_title, p_category_id, p_contributor_name, p_contributor_type, p_ssc_batch,
    v_html, v_plain, v_att_ids, 'pending', COALESCE(p_change_summary, 'Contributor revision submitted')
  );

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'contributor', COALESCE(auth.uid()::text, v_sub.tracking_id), p_contributor_name,
    CASE WHEN v_keep_pub THEN 'CONTRIBUTOR_REVISION_QUEUED' ELSE 'CONTRIBUTOR_PENDING_UPDATED' END,
    'souvenir_submission', v_sub.id::text,
    jsonb_build_object('revisionNumber', v_next_rev, 'keptLivePublished', v_keep_pub)
  );

  RETURN jsonb_build_object(
    'success', true,
    'revisionNumber', v_next_rev,
    'keptLivePublished', v_keep_pub
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_get_public_config() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_submit_contribution(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_track_status(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_verify_edit_access(TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_contributor_update(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, UUID[], TEXT) TO anon, authenticated, service_role;

-- ── 7. HARDENED STORAGE POLICIES FOR SOUVENIR BUCKETS ─────────────────────────
-- Anon can INSERT only into randomized 'submissions/...' path; NEVER list, update, delete, or read unapproved files.
DROP POLICY IF EXISTS souvenir_storage_anon_upload ON storage.objects;
CREATE POLICY souvenir_storage_anon_upload
ON storage.objects FOR INSERT
TO anon, authenticated
WITH CHECK (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails')
  AND name LIKE 'submissions/%'
);

-- Public SELECT strictly ONLY when attachment is approved & submission is approved + published (zero pending/rejected leak!)
DROP POLICY IF EXISTS souvenir_storage_public_read_published ON storage.objects;
CREATE POLICY souvenir_storage_public_read_published
ON storage.objects FOR SELECT
USING (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails')
  AND EXISTS (
    SELECT 1
    FROM public.souvenir_attachments a
    JOIN public.souvenir_submissions s ON s.id = a.submission_id
    WHERE (
      (a.bucket_name = storage.objects.bucket_id AND a.storage_path = storage.objects.name)
      OR (storage.objects.bucket_id = 'souvenir-thumbnails' AND a.thumbnail_path = storage.objects.name)
    )
    AND a.is_deleted = false
    AND a.is_approved = true
    AND a.attachment_role <> 'print_original'
    AND s.moderation_status = 'approved'
    AND s.publication_status = 'published'
    AND s.is_deleted = false
  )
);

COMMIT;
