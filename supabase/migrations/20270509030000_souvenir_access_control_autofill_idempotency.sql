-- ============================================================================
-- MIGRATION: 20270509030000_souvenir_access_control_autofill_idempotency.sql
-- ISOLATED SOUVENIR FEATURE UPDATE & BUG FIXES:
--   1. Registered Mobile Number access toggle (`require_registered_mobile`, default OFF)
--   2. Rate-limited, read-only eligible registration lookup & minimal auto-fill RPC
--   3. Bangla/English digit normalization & Bangladesh mobile normalization
--   4. Explicit verification error differentiation (expired vs incorrect vs missing)
--      + 30-min token TTL + lightweight rpc_souvenir_refresh_captcha()
--   5. Client idempotency key (`client_submission_id`) preventing duplicate submissions
--      on network retries / lost HTTP responses
-- SAFETY: Zero modifications to registrations_2027, guardian_registrations_2027,
--         payment_transactions, donations_2027, auth, or non-souvenir tables.
-- ============================================================================

BEGIN;

-- ── 1. ADDITIVE COLUMNS ON souvenir_submissions ───────────────────────────────
ALTER TABLE public.souvenir_submissions
  ADD COLUMN IF NOT EXISTS client_submission_id TEXT,
  ADD COLUMN IF NOT EXISTS registered_record_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_souvenir_submissions_client_sub_id
  ON public.souvenir_submissions(client_submission_id)
  WHERE client_submission_id IS NOT NULL;

-- ── 2. LOOKUP RATE-LIMIT TABLE (INTERNAL ONLY — DENY DIRECT ACCESS) ───────────
CREATE TABLE IF NOT EXISTS public.souvenir_lookup_rate_limits (
  bucket_key        TEXT PRIMARY KEY,
  hit_count         INTEGER NOT NULL DEFAULT 1,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.souvenir_lookup_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.souvenir_lookup_rate_limits FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS souvenir_lookup_rl_deny_all ON public.souvenir_lookup_rate_limits;
CREATE POLICY souvenir_lookup_rl_deny_all
  ON public.souvenir_lookup_rate_limits
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- ── 3. ADDITIVE DEFAULT SETTING (PRESERVE OPEN ACCESS BY DEFAULT) ────────────
UPDATE public.souvenir_settings
SET value = jsonb_build_object('require_registered_mobile', false) || COALESCE(value, '{}'::jsonb),
    updated_at = now()
WHERE key = 'souvenir_feature_flags';

-- ── 4. BANGLA DIGIT & BANGLADESH MOBILE NORMALIZATION HELPERS ─────────────────
CREATE OR REPLACE FUNCTION public.souvenir_normalize_digits(p_raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT translate(
    btrim(COALESCE(p_raw, '')),
    '০১২৩৪৫৬৭৮৯',
    '0123456789'
  )
$$;

CREATE OR REPLACE FUNCTION public.souvenir_normalize_bd_mobile(p_raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits TEXT;
BEGIN
  v_digits := regexp_replace(public.souvenir_normalize_digits(p_raw), '[^0-9]', '', 'g');
  IF v_digits LIKE '008801%' AND length(v_digits) = 15 THEN
    RETURN '01' || substr(v_digits, 7);
  ELSIF v_digits LIKE '8801%' AND length(v_digits) = 13 THEN
    RETURN '01' || substr(v_digits, 5);
  ELSIF v_digits LIKE '1%' AND length(v_digits) = 10 THEN
    RETURN '0' || v_digits;
  END IF;
  RETURN v_digits;
END;
$$;

GRANT EXECUTE ON FUNCTION public.souvenir_normalize_digits(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.souvenir_normalize_bd_mobile(TEXT) TO anon, authenticated, service_role;

-- ── 5. SLIDING RATE LIMIT HELPER FOR PUBLIC LOOKUP ────────────────────────────
CREATE OR REPLACE FUNCTION public.souvenir_check_lookup_rate_limit(
  p_bucket_key TEXT,
  p_max_hits   INTEGER,
  p_window_sec INTEGER
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now   TIMESTAMPTZ := now();
  v_row   public.souvenir_lookup_rate_limits;
BEGIN
  DELETE FROM public.souvenir_lookup_rate_limits
  WHERE window_started_at < v_now - interval '2 hours';

  INSERT INTO public.souvenir_lookup_rate_limits (bucket_key, hit_count, window_started_at, updated_at)
  VALUES (p_bucket_key, 1, v_now, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET hit_count = CASE
        WHEN souvenir_lookup_rate_limits.window_started_at < v_now - make_interval(secs => p_window_sec)
          THEN 1
        ELSE souvenir_lookup_rate_limits.hit_count + 1
      END,
      window_started_at = CASE
        WHEN souvenir_lookup_rate_limits.window_started_at < v_now - make_interval(secs => p_window_sec)
          THEN v_now
        ELSE souvenir_lookup_rate_limits.window_started_at
      END,
      updated_at = v_now
  RETURNING * INTO v_row;

  RETURN COALESCE(v_row.hit_count, 1) <= p_max_hits;
END;
$$;

REVOKE ALL ON FUNCTION public.souvenir_check_lookup_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.souvenir_check_lookup_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

-- ── 6. LIGHTWEIGHT MATH CHALLENGE GENERATOR & PUBLIC CONFIG RPC ───────────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_refresh_captcha()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a      INTEGER := 2 + floor(random() * 8)::int;
  v_b      INTEGER := 1 + floor(random() * 9)::int;
  v_ts     BIGINT := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  v_token  TEXT;
  v_ttl_ms BIGINT := 1800000; -- 30 minutes
BEGIN
  v_token := encode(extensions.digest((v_a + v_b)::text || ':' || v_ts::text || ':plscf65_souvenir_v1', 'sha256'), 'hex');
  RETURN jsonb_build_object(
    'question', v_a::text || ' + ' || v_b::text || ' = ?',
    'token', v_ts::text || '.' || v_token,
    'issuedAtMs', v_ts,
    'expiresAtMs', v_ts + v_ttl_ms,
    'ttlMs', v_ttl_ms
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_refresh_captcha() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_get_public_config()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags   JSONB;
  v_policy  JSONB;
  v_cats    JSONB;
  v_captcha JSONB;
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

  v_captcha := public.rpc_souvenir_refresh_captcha();

  RETURN jsonb_build_object(
    'featureFlags', jsonb_build_object('require_registered_mobile', false) || COALESCE(v_flags, '{}'::jsonb),
    'mediaPolicy', COALESCE(v_policy, '{}'::jsonb),
    'categories', v_cats,
    'captcha', v_captcha
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_get_public_config() TO anon, authenticated, service_role;

-- ── 7. READ-ONLY, RATE-LIMITED REGISTERED MOBILE LOOKUP RPC ───────────────────
-- Returns ONLY minimal fields needed for Souvenir auto-fill (name, mobile, batch,
-- optional email, contributorType, minimal distinctHint when shared mobile).
-- NEVER exposes fees, transactions, payment details, addresses, or guardian private info.
CREATE OR REPLACE FUNCTION public.rpc_souvenir_lookup_eligible_registration(
  p_mobile     TEXT,
  p_client_key TEXT DEFAULT 'web'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags      JSONB;
  v_mobile     TEXT;
  v_client     TEXT := COALESCE(NULLIF(regexp_replace(btrim(COALESCE(p_client_key, 'web')), '[^A-Za-z0-9_-]', '', 'g'), ''), 'web');
  v_matches    JSONB := '[]'::jsonb;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_submissions_enabled')::boolean, true) IS FALSE THEN
    RAISE EXCEPTION 'SUBMISSIONS_DISABLED: Souvenir submissions are currently disabled.';
  END IF;

  -- Multi-bucket rate limiting to prevent automated enumeration
  IF NOT public.souvenir_check_lookup_rate_limit('client:' || left(v_client, 48), 18, 600) THEN
    RAISE EXCEPTION 'RATE_LIMITED: Too many mobile lookup attempts. Please wait a few minutes before retrying.';
  END IF;
  IF NOT public.souvenir_check_lookup_rate_limit('global_1m', 120, 60) THEN
    RAISE EXCEPTION 'RATE_LIMITED: Verification service is busy. Please try again shortly.';
  END IF;

  v_mobile := public.souvenir_normalize_bd_mobile(p_mobile);
  IF v_mobile !~ '^01[3-9][0-9]{8}$' THEN
    RAISE EXCEPTION 'INVALID_MOBILE: Please enter a valid 11-digit Bangladesh mobile number (01XXXXXXXXX or +8801XXXXXXXXX).';
  END IF;

  IF NOT public.souvenir_check_lookup_rate_limit('mobile:' || v_mobile, 15, 600) THEN
    RAISE EXCEPTION 'RATE_LIMITED: Too many lookup attempts for this number. Please wait a few minutes.';
  END IF;

  WITH eligible_rows AS (
    SELECT
      r.id AS reg_id,
      COALESCE(NULLIF(btrim(r.full_name), ''), NULLIF(btrim(r.full_name_bn), ''), 'Registered Participant') AS full_name,
      v_mobile AS mobile_number,
      COALESCE(
        NULLIF(btrim(r.batch_name), ''),
        CASE
          WHEN NULLIF(btrim(r.passing_year), '') IS NOT NULL THEN 'SSC ' || btrim(r.passing_year)
          WHEN NULLIF(btrim(r.current_class), '') IS NOT NULL THEN btrim(r.current_class)
          ELSE ''
        END
      ) AS ssc_batch,
      COALESCE(NULLIF(btrim(r.email), ''), '') AS email,
      CASE
        WHEN LOWER(COALESCE(r.category, '')) = 'current' THEN 'current_student'
        ELSE 'alumni'
      END AS contributor_type,
      CASE
        WHEN LOWER(COALESCE(r.category, '')) = 'current' THEN 'Current Student'
        ELSE 'Alumni'
      END || COALESCE(' • ' || NULLIF(btrim(r.batch_name), ''), '') AS distinct_hint,
      r.registered_at
    FROM public.registrations_2027 r
    WHERE public.souvenir_normalize_bd_mobile(r.mobile_number) = v_mobile
      AND LOWER(COALESCE(r.registration_approval_status, 'approved')) = 'approved'
      AND (
        LOWER(COALESCE(r.payment_status, '')) = 'paid'
        OR LOWER(COALESCE(r.financial_approval_status, '')) = 'approved'
      )

    UNION ALL

    SELECT
      g.id AS reg_id,
      COALESCE(NULLIF(btrim(g.guardian_name), ''), NULLIF(btrim(g.guardian_name_bn), ''), 'Registered Guardian') AS full_name,
      v_mobile AS mobile_number,
      'Guardian'::text AS ssc_batch,
      ''::text AS email,
      'guardian'::text AS contributor_type,
      'Guardian' || COALESCE(' (' || NULLIF(btrim(g.guardian_relation), '') || ')', '') AS distinct_hint,
      g.registered_at
    FROM public.guardian_registrations_2027 g
    WHERE (
      public.souvenir_normalize_bd_mobile(g.guardian_phone) = v_mobile
      OR public.souvenir_normalize_bd_mobile(g.mobile_number) = v_mobile
    )
      AND LOWER(COALESCE(g.registration_approval_status, 'approved')) = 'approved'
      AND LOWER(COALESCE(g.payment_status, '')) = 'paid'
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'registrationId', reg_id,
      'fullName', full_name,
      'mobileNumber', mobile_number,
      'sscBatch', ssc_batch,
      'email', email,
      'contributorType', contributor_type,
      'distinctHint', distinct_hint
    ) ORDER BY registered_at ASC NULLS LAST
  ), '[]'::jsonb)
  INTO v_matches
  FROM eligible_rows;

  RETURN jsonb_build_object(
    'found', jsonb_array_length(v_matches) > 0,
    'normalizedMobile', v_mobile,
    'count', jsonb_array_length(v_matches),
    'matches', v_matches
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_lookup_eligible_registration(TEXT, TEXT) TO anon, authenticated, service_role;

-- ── 8. UPGRADED PUBLIC SUBMISSION RPC ─────────────────────────────────────────
-- Enforces registered mobile eligibility on backend when toggle ON,
-- normalizes Bangla digits in mobile & captcha answer, distinguishes expiry vs
-- incorrect answer cleanly, and deduplicates network retries via client_submission_id.
DROP FUNCTION IF EXISTS public.rpc_souvenir_submit_contribution(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, TEXT, TEXT
);

CREATE OR REPLACE FUNCTION public.rpc_souvenir_submit_contribution(
  p_contributor_name      TEXT,
  p_contributor_type      TEXT,
  p_ssc_batch             TEXT,
  p_mobile_number         TEXT,
  p_email                 TEXT,
  p_title                 TEXT,
  p_category_id           TEXT,
  p_content_html          TEXT,
  p_content_plain         TEXT,
  p_language              TEXT DEFAULT 'bn',
  p_publication_consent   BOOLEAN DEFAULT true,
  p_attachments           JSONB DEFAULT '[]'::jsonb,
  p_captcha_answer        TEXT DEFAULT NULL,
  p_captcha_token         TEXT DEFAULT NULL,
  p_registration_id       TEXT DEFAULT NULL,
  p_client_submission_id  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags           JSONB;
  v_require_reg     BOOLEAN := false;
  v_client_sub_id   TEXT := NULLIF(left(btrim(COALESCE(p_client_submission_id, '')), 120), '');
  v_existing_rec    RECORD;
  v_reg_id          TEXT := NULLIF(btrim(COALESCE(p_registration_id, '')), '');
  v_matched_reg     RECORD;
  v_name            TEXT := left(btrim(COALESCE(p_contributor_name, '')), 120);
  v_type            TEXT := btrim(COALESCE(p_contributor_type, ''));
  v_batch           TEXT := left(btrim(COALESCE(p_ssc_batch, '')), 40);
  v_mobile          TEXT;
  v_email           TEXT := left(btrim(COALESCE(p_email, '')), 140);
  v_title           TEXT := left(btrim(COALESCE(p_title, '')), 200);
  v_cat_id          TEXT := btrim(COALESCE(p_category_id, ''));
  v_html            TEXT := COALESCE(p_content_html, '');
  v_plain           TEXT := left(regexp_replace(COALESCE(p_content_plain, ''), '\s+', ' ', 'g'), 25000);
  v_excerpt         TEXT := left(v_plain, 220);
  v_lang            TEXT := CASE WHEN p_language = 'en' THEN 'en' ELSE 'bn' END;
  v_fingerprint     TEXT;
  v_dup_tracking    TEXT;
  v_tracking_id     TEXT;
  v_edit_token      TEXT;
  v_token_hash      TEXT;
  v_sub_id          UUID;
  v_att_item        JSONB;
  v_att_id          UUID;
  v_att_ids         UUID[] := '{}';
  v_idx             INTEGER := 0;
  v_cap_ts          BIGINT;
  v_cap_sig         TEXT;
  v_cap_expected    TEXT;
  v_clean_answer    TEXT;
  v_now_ms          BIGINT := floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
BEGIN
  -- 1. Idempotency recovery for retries after network drop / lost response
  IF v_client_sub_id IS NOT NULL THEN
    SELECT id, tracking_id, created_at INTO v_existing_rec
    FROM public.souvenir_submissions
    WHERE client_submission_id = v_client_sub_id
      AND is_deleted = false
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'id', v_existing_rec.id,
        'trackingId', v_existing_rec.tracking_id,
        'editToken', NULL,
        'recoveredDuplicate', true,
        'createdAt', v_existing_rec.created_at
      );
    END IF;
  END IF;

  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_submissions_enabled')::boolean, true) IS FALSE THEN
    RAISE EXCEPTION 'SUBMISSIONS_DISABLED: Souvenir submissions are currently disabled.';
  END IF;

  -- 2. Normalize mobile number (supports Bangla digits, 01XXXXXXXXX, +8801XXXXXXXXX)
  v_mobile := public.souvenir_normalize_bd_mobile(p_mobile_number);

  -- 3. CAPTCHA validation first (blocks automated probing) with Bangla numeral support
  IF COALESCE((v_flags->>'require_captcha_challenge')::boolean, true) IS TRUE THEN
    IF p_captcha_token IS NULL OR position('.' IN p_captcha_token) = 0 OR NULLIF(btrim(COALESCE(p_captcha_answer, '')), '') IS NULL THEN
      RAISE EXCEPTION 'CAPTCHA_MISSING: Verification challenge answer is required.';
    END IF;

    BEGIN
      v_cap_ts := NULLIF(split_part(p_captcha_token, '.', 1), '')::bigint;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'CAPTCHA_EXPIRED: Verification token is invalid or expired. Please refresh.';
    END;
    v_cap_sig := split_part(p_captcha_token, '.', 2);

    IF v_cap_ts IS NULL OR NULLIF(v_cap_sig, '') IS NULL THEN
      RAISE EXCEPTION 'CAPTCHA_EXPIRED: Verification token is missing or expired. Please refresh.';
    END IF;

    IF (v_now_ms - v_cap_ts) > 1800000 OR v_cap_ts > (v_now_ms + 60000) THEN
      RAISE EXCEPTION 'CAPTCHA_EXPIRED: Verification challenge expired. Please answer the refreshed question.';
    END IF;

    v_clean_answer := public.souvenir_normalize_digits(p_captcha_answer);
    IF v_clean_answer !~ '^[0-9]{1,4}$' THEN
      RAISE EXCEPTION 'CAPTCHA_INCORRECT: Please enter a valid numeric answer.';
    END IF;

    v_cap_expected := encode(extensions.digest(v_clean_answer || ':' || v_cap_ts::text || ':plscf65_souvenir_v1', 'sha256'), 'hex');
    IF v_cap_sig IS DISTINCT FROM v_cap_expected THEN
      RAISE EXCEPTION 'CAPTCHA_INCORRECT: Verification answer is incorrect. Please check your calculation.';
    END IF;
  END IF;

  -- 4. Backend enforcement of Registered Mobile Number access toggle
  v_require_reg := COALESCE((v_flags->>'require_registered_mobile')::boolean, false);
  IF v_require_reg THEN
    IF v_mobile !~ '^01[3-9][0-9]{8}$' THEN
      RAISE EXCEPTION 'REGISTRATION_REQUIRED: A valid registered mobile number is required to submit.';
    END IF;

    SELECT
      src.reg_id,
      src.full_name,
      src.ssc_batch,
      src.email,
      src.contributor_type
    INTO v_matched_reg
    FROM (
      SELECT
        r.id AS reg_id,
        COALESCE(NULLIF(btrim(r.full_name), ''), NULLIF(btrim(r.full_name_bn), ''), 'Registered Participant') AS full_name,
        COALESCE(
          NULLIF(btrim(r.batch_name), ''),
          CASE
            WHEN NULLIF(btrim(r.passing_year), '') IS NOT NULL THEN 'SSC ' || btrim(r.passing_year)
            WHEN NULLIF(btrim(r.current_class), '') IS NOT NULL THEN btrim(r.current_class)
            ELSE ''
          END
        ) AS ssc_batch,
        COALESCE(NULLIF(btrim(r.email), ''), '') AS email,
        CASE
          WHEN LOWER(COALESCE(r.category, '')) = 'current' THEN 'current_student'
          ELSE 'alumni'
        END AS contributor_type,
        r.registered_at
      FROM public.registrations_2027 r
      WHERE public.souvenir_normalize_bd_mobile(r.mobile_number) = v_mobile
        AND LOWER(COALESCE(r.registration_approval_status, 'approved')) = 'approved'
        AND (
          LOWER(COALESCE(r.payment_status, '')) = 'paid'
          OR LOWER(COALESCE(r.financial_approval_status, '')) = 'approved'
        )
      UNION ALL
      SELECT
        g.id AS reg_id,
        COALESCE(NULLIF(btrim(g.guardian_name), ''), NULLIF(btrim(g.guardian_name_bn), ''), 'Registered Guardian') AS full_name,
        'Guardian'::text AS ssc_batch,
        ''::text AS email,
        'guardian'::text AS contributor_type,
        g.registered_at
      FROM public.guardian_registrations_2027 g
      WHERE (
        public.souvenir_normalize_bd_mobile(g.guardian_phone) = v_mobile
        OR public.souvenir_normalize_bd_mobile(g.mobile_number) = v_mobile
      )
        AND LOWER(COALESCE(g.registration_approval_status, 'approved')) = 'approved'
        AND LOWER(COALESCE(g.payment_status, '')) = 'paid'
    ) src
    WHERE (v_reg_id IS NULL OR src.reg_id = v_reg_id)
    ORDER BY src.registered_at ASC NULLS LAST
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'REGISTRATION_REQUIRED: No eligible registration found for this mobile number.';
    END IF;

    -- Authoritative contributor fill from read-only registration lookup
    v_reg_id := v_matched_reg.reg_id;
    v_name := left(v_matched_reg.full_name, 120);
    v_batch := left(v_matched_reg.ssc_batch, 40);
    v_email := left(COALESCE(NULLIF(v_matched_reg.email, ''), v_email, ''), 140);
    v_type := CASE
      WHEN v_matched_reg.contributor_type IN ('current_student','alumni','current_teacher','former_teacher','guardian','other')
        THEN v_matched_reg.contributor_type
      ELSE v_type
    END;
  ELSE
    v_reg_id := NULL;
  END IF;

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

  BEGIN
    INSERT INTO public.souvenir_submissions (
      tracking_id, contributor_name, contributor_type, ssc_batch, mobile_number, email,
      auth_user_id, title, category_id, content_html, content_plain, excerpt, language,
      publication_consent, moderation_status, publication_status, current_revision_number,
      submission_fingerprint, client_submission_id, registered_record_id
    ) VALUES (
      v_tracking_id, v_name, v_type, v_batch, v_mobile, v_email,
      auth.uid(), v_title, v_cat_id, v_html, v_plain, v_excerpt, v_lang,
      true, 'pending', 'unpublished', 1, v_fingerprint, v_client_sub_id, v_reg_id
    )
    RETURNING id INTO v_sub_id;
  EXCEPTION WHEN unique_violation THEN
    IF v_client_sub_id IS NOT NULL THEN
      SELECT id, tracking_id, created_at INTO v_existing_rec
      FROM public.souvenir_submissions
      WHERE client_submission_id = v_client_sub_id AND is_deleted = false LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object(
          'id', v_existing_rec.id,
          'trackingId', v_existing_rec.tracking_id,
          'editToken', NULL,
          'recoveredDuplicate', true,
          'createdAt', v_existing_rec.created_at
        );
      END IF;
    END IF;
    RAISE;
  END;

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
    jsonb_build_object(
      'trackingId', v_tracking_id,
      'categoryId', v_cat_id,
      'attachmentCount', COALESCE(array_length(v_att_ids, 1), 0),
      'registeredMatch', (v_reg_id IS NOT NULL)
    )
  );

  RETURN jsonb_build_object(
    'id', v_sub_id,
    'trackingId', v_tracking_id,
    'editToken', v_edit_token,
    'recoveredDuplicate', false,
    'createdAt', now()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_submit_contribution(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, TEXT, TEXT, TEXT, TEXT
) TO anon, authenticated, service_role;

COMMIT;
