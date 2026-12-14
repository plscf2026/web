-- ============================================================================
-- Migration: 20270515010000_unified_donor_search_and_identity_link.sql
-- Purpose:
--   1. Add canonical Bangladeshi mobile normalization helper & phone/reg_id
--      indexes on `donations` and `donations_2027` for fast unified lookup.
--   2. Create `rpc_finance_unified_donor_search(p_query, p_limit)` (Super Admin only)
--      searching BOTH `registrations_2027` AND verified `donations` / `donations_2027`:
--      - Registered Donors (both registration + donation history)
--      - Standalone Donors (donation history, no registration)
--      - Registered Participants Without Previous Donation
--      - Deduplicated per person (reg_id first, normalized BD mobile fallback)
--      - Never falsely merges different people by similar name
--      - Preserves anonymous previous donors for Super Admin lookup
--   3. Keep `rpc_finance_search_registrations_for_cash` backward-compatible.
--   4. Upgrade `rpc_finance_preview_hand_cash` to return live per-person
--      `donorAggregationPreview` (before/after total personal donations & count).
--   5. Normalize BD mobile numbers cleanly in `rpc_finance_record_hand_cash` so
--      repeated donations under 019/+88019/88019 always unify automatically.
--   6. Add `rpc_finance_link_donor_to_registration(p_donation_id, p_registration_id, p_reason)`
--      with full immutable `finance_audit_logs` entry for safe Super Admin identity linking.
--   7. Update `rpc_get_financial_transparency_summary` minor BD normalization edge case
--      while preserving all existing calculations and privacy rules.
-- ============================================================================

-- 1. Canonical BD mobile normalizer (immutable for indexing & matching)
CREATE OR REPLACE FUNCTION public.fn_finance_normalize_bd_mobile(p_mobile TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  WITH d AS (
    SELECT regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN digits = '' THEN NULL
    WHEN digits ~ '^(00)?8801[3-9][0-9]{8}$' THEN '0' || right(digits, 10)
    WHEN digits ~ '^1[3-9][0-9]{8}$' THEN '0' || digits
    WHEN digits ~ '^01[3-9][0-9]{8}$' THEN digits
    ELSE digits
  END
  FROM d;
$$;

-- Helper returning 10-digit BD suffix for matching 019... / +88019... / 88019...
CREATE OR REPLACE FUNCTION public.fn_finance_mobile_match_key(p_mobile TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  WITH d AS (
    SELECT regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE
    WHEN digits = '' THEN NULL
    WHEN digits ~ '^(00)?8801[3-9][0-9]{8}$' OR digits ~ '^0?1[3-9][0-9]{8}$'
      THEN right(digits, 10)
    WHEN length(digits) >= 10
      THEN right(digits, 10)
    ELSE digits
  END
  FROM d;
$$;

-- 2. Indexed lookup support on donations & donations_2027 (safe & additive)
DO $$
BEGIN
  IF to_regclass('public.donations') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_donations_mobile_norm_fn
      ON public.donations (public.fn_finance_normalize_bd_mobile(mobile_number));
    CREATE INDEX IF NOT EXISTS idx_donations_mobile_orig_norm
      ON public.donations (public.normalize_mobile_number(mobile_number));
    CREATE INDEX IF NOT EXISTS idx_donations_reg_id_upper
      ON public.donations (upper(trim(registration_id)))
      WHERE registration_id IS NOT NULL;
  END IF;

  IF to_regclass('public.donations_2027') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_donations_2027_mobile_norm_fn
      ON public.donations_2027 (public.fn_finance_normalize_bd_mobile(mobile_number));
    CREATE INDEX IF NOT EXISTS idx_donations_2027_reg_id_upper
      ON public.donations_2027 (upper(trim(registration_id)))
      WHERE registration_id IS NOT NULL;
  END IF;

  IF to_regclass('public.registrations_2027') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_reg_2027_mobile_bd_fn
      ON public.registrations_2027 (public.fn_finance_normalize_bd_mobile(mobile_number));
  END IF;
END $$;

-- 3. Unified Donor & Registration Search RPC (Super Admin Only)
CREATE OR REPLACE FUNCTION public.rpc_finance_unified_donor_search(
  p_query TEXT DEFAULT '',
  p_limit INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_q TEXT := trim(COALESCE(p_query, ''));
  v_digits TEXT := regexp_replace(trim(COALESCE(p_query, '')), '[^0-9]', '', 'g');
  v_phone_frag TEXT;
  v_phone_key TEXT := NULL;
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 20), 50));
  v_items JSONB;
BEGIN
  PERFORM public.finance_require_super_admin();

  -- Build BD-aware partial fragment (strips leading 0088 / 880 / 88 so "+880185" matches "0185...")
  v_phone_frag := CASE
    WHEN v_digits LIKE '00880%' THEN substr(v_digits, 5)
    WHEN v_digits LIKE '880%' THEN substr(v_digits, 3)
    WHEN v_digits LIKE '88%' AND length(v_digits) >= 4 THEN substr(v_digits, 3)
    ELSE v_digits
  END;

  IF length(v_digits) >= 10 THEN
    v_phone_key := public.fn_finance_mobile_match_key(v_digits);
  END IF;

  WITH all_verified_donations AS (
    -- 1A. Registration-embedded donations not duplicated in `donations`
    SELECT
      'DON-REG-' || r.id AS id,
      r.id AS raw_registration_id,
      r.full_name AS donor_name,
      r.mobile_number,
      r.email,
      r.batch_name,
      COALESCE(r.donation_amount, 0) AS amount,
      COALESCE(r.payment_method, 'bkash') AS payment_method,
      CASE
        WHEN lower(COALESCE(r.payment_method, '')) = 'cash'
          OR upper(COALESCE(r.gateway_provider, '')) = 'HAND_CASH'
          THEN 'Cash'
        ELSE 'Online'
      END AS channel_label,
      COALESCE(r.registered_at::date, CURRENT_DATE) AS donation_date,
      r.registered_at AS created_at,
      false AS is_anonymous,
      'REGISTRATION_EMBEDDED'::text AS source_table
    FROM public.registrations_2027 r
    WHERE lower(COALESCE(r.payment_status, 'pending')) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id
          AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      )

    UNION ALL

    -- 1B. Canonical `public.donations` (online + hand cash + separate donations)
    SELECT
      d.id,
      NULLIF(upper(trim(d.registration_id)), '') AS raw_registration_id,
      d.donor_name,
      d.mobile_number,
      NULLIF(trim(COALESCE(d.email, '')), '') AS email,
      NULLIF(trim(COALESCE(d.batch_name, '')), '') AS batch_name,
      d.amount,
      COALESCE(d.payment_method, 'bkash') AS payment_method,
      CASE
        WHEN lower(COALESCE(d.payment_method, '')) = 'cash'
          OR upper(COALESCE(d.gateway_provider, '')) = 'HAND_CASH'
          THEN 'Cash'
        ELSE 'Online'
      END AS channel_label,
      COALESCE(d.donation_date, d.date, d.created_at::date, CURRENT_DATE) AS donation_date,
      d.created_at,
      COALESCE(d.is_anonymous, false) OR d.donor_name ILIKE '%Anonymous%' AS is_anonymous,
      'DONATIONS'::text AS source_table
    FROM public.donations d
    WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND COALESCE(d.amount, 0) > 0

    UNION ALL

    -- 1C. Fallback for any `public.donations_2027` row not yet synced to `public.donations`
    SELECT
      d2.id,
      NULLIF(upper(trim(d2.registration_id)), '') AS raw_registration_id,
      d2.donor_name,
      d2.mobile_number,
      NULLIF(trim(COALESCE(d2.email, '')), '') AS email,
      NULL::text AS batch_name,
      d2.amount,
      COALESCE(d2.payment_method, 'bkash') AS payment_method,
      CASE
        WHEN lower(COALESCE(d2.payment_method, '')) = 'cash'
          OR upper(COALESCE(d2.gateway_provider, '')) = 'HAND_CASH'
          THEN 'Cash'
        ELSE 'Online'
      END AS channel_label,
      COALESCE(d2.donation_date, d2.date, d2.created_at::date, CURRENT_DATE) AS donation_date,
      d2.created_at,
      d2.donor_name ILIKE '%Anonymous%' AS is_anonymous,
      'DONATIONS_2027'::text AS source_table
    FROM public.donations_2027 d2
    WHERE lower(trim(COALESCE(d2.payment_status, ''))) = 'paid'
      AND COALESCE(d2.gateway_environment, 'production') = 'production'
      AND COALESCE(d2.amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d WHERE d.id = d2.id
      )
  ),
  -- Count registrations sharing the same normalized mobile so we ONLY auto-associate
  -- unlinked donations when there is an unambiguous 1-to-1 phone match (never across siblings)
  reg_phone_counts AS (
    SELECT
      public.fn_finance_mobile_match_key(mobile_number) AS phone_key,
      COUNT(*)::int AS cnt,
      MAX(id) AS sole_reg_id
    FROM public.registrations_2027
    WHERE public.fn_finance_mobile_match_key(mobile_number) IS NOT NULL
    GROUP BY 1
  ),
  resolved_donations AS (
    SELECT
      d.*,
      COALESCE(
        d.raw_registration_id,
        CASE WHEN rpc.cnt = 1 THEN rpc.sole_reg_id ELSE NULL END
      ) AS effective_reg_id,
      public.fn_finance_mobile_match_key(d.mobile_number) AS mobile_key,
      CASE
        WHEN COALESCE(d.raw_registration_id, CASE WHEN rpc.cnt = 1 THEN rpc.sole_reg_id ELSE NULL END) IS NOT NULL
          THEN 'reg:' || upper(trim(COALESCE(d.raw_registration_id, rpc.sole_reg_id)))
        WHEN public.fn_finance_mobile_match_key(d.mobile_number) IS NOT NULL
          THEN 'phone:' || public.fn_finance_mobile_match_key(d.mobile_number)
        ELSE 'don:' || d.id
      END AS person_key
    FROM all_verified_donations d
    LEFT JOIN reg_phone_counts rpc
      ON d.raw_registration_id IS NULL
      AND rpc.phone_key = public.fn_finance_mobile_match_key(d.mobile_number)
  ),
  donation_agg AS (
    SELECT
      person_key,
      MAX(effective_reg_id) AS reg_id,
      MAX(CASE WHEN NOT is_anonymous AND donor_name NOT ILIKE '%Anonymous%' THEN donor_name ELSE NULL END) AS clean_name,
      MAX(donor_name) AS any_name,
      MAX(mobile_number) AS mobile_number,
      MAX(public.fn_finance_normalize_bd_mobile(mobile_number)) AS normalized_mobile,
      MAX(email) AS email,
      MAX(batch_name) AS batch_name,
      SUM(amount) AS total_donated,
      COUNT(*)::int AS donation_count,
      ARRAY_AGG(DISTINCT channel_label) AS payment_channels,
      ARRAY_AGG(DISTINCT payment_method) AS raw_payment_methods,
      MAX(donation_date) AS last_donation_date,
      MAX(created_at) AS latest_tx_at,
      BOOL_OR(is_anonymous) AS has_anonymous_history,
      BOOL_AND(is_anonymous) AS all_anonymous,
      (
        SELECT jsonb_agg(tx_row)
        FROM (
          SELECT
            rd2.id,
            rd2.amount,
            rd2.channel_label AS channel,
            rd2.payment_method,
            rd2.donation_date::text AS donation_date,
            rd2.raw_registration_id AS registration_id,
            rd2.is_anonymous,
            rd2.source_table
          FROM resolved_donations rd2
          WHERE rd2.person_key = resolved_donations.person_key
          ORDER BY rd2.donation_date DESC NULLS LAST, rd2.created_at DESC NULLS LAST
          LIMIT 5
        ) tx_row
      ) AS recent_donations
    FROM resolved_donations
    GROUP BY person_key
  ),
  -- A) Registered candidates (with or without donations)
  registered_results AS (
    SELECT
      'REG:' || r.id AS result_key,
      CASE
        WHEN COALESCE(da.donation_count, 0) > 0 THEN 'REGISTERED_DONOR'
        ELSE 'REGISTERED_NO_DONATION'
      END AS donor_category,
      r.id AS id,
      r.id AS registration_id,
      r.full_name AS full_name,
      r.mobile_number AS mobile_number,
      public.fn_finance_normalize_bd_mobile(r.mobile_number) AS normalized_mobile,
      r.email AS email,
      r.batch_name AS batch_name,
      r.category AS category,
      COALESCE(r.registration_fee, 0) AS registration_fee,
      COALESCE(r.parent_fee, 0) AS parent_fee,
      COALESCE(r.donation_amount, 0) AS donation_amount,
      COALESCE(r.total_paid, 0) AS total_paid,
      lower(COALESCE(r.payment_status, 'pending')) AS payment_status,
      r.payment_method AS payment_method,
      r.gateway_provider AS gateway_provider,
      r.registered_at AS registered_at,
      COALESCE(da.total_donated, 0) AS existing_donation_total,
      COALESCE(da.donation_count, 0) AS donation_count,
      COALESCE(to_jsonb(da.payment_channels), '[]'::jsonb) AS previous_payment_methods,
      COALESCE(to_jsonb(da.raw_payment_methods), '[]'::jsonb) AS raw_payment_methods,
      da.last_donation_date::text AS last_donation_date,
      COALESCE(da.has_anonymous_history, false) AS has_anonymous_history,
      COALESCE(da.all_anonymous, false) AS all_anonymous,
      COALESCE(da.recent_donations, '[]'::jsonb) AS recent_donations,
      NULL::jsonb AS suggested_registration,
      -- Relevance rank for sorting
      CASE
        WHEN v_q = '' AND lower(COALESCE(r.payment_status, 'pending')) <> 'paid' THEN 0
        WHEN v_q <> '' AND upper(r.id) = upper(v_q) THEN 0
        WHEN v_phone_key IS NOT NULL AND public.fn_finance_mobile_match_key(r.mobile_number) = v_phone_key THEN 1
        WHEN COALESCE(da.donation_count, 0) > 0 THEN 2
        ELSE 3
      END AS sort_rank,
      GREATEST(COALESCE(da.latest_tx_at, r.registered_at), r.registered_at) AS recency_at
    FROM public.registrations_2027 r
    LEFT JOIN donation_agg da
      ON da.person_key = 'reg:' || upper(trim(r.id))
    WHERE
      v_q = ''
      OR r.id ILIKE ('%' || v_q || '%')
      OR r.full_name ILIKE ('%' || v_q || '%')
      OR COALESCE(r.full_name_bn, '') ILIKE ('%' || v_q || '%')
      OR r.mobile_number ILIKE ('%' || v_q || '%')
      OR (v_phone_key IS NOT NULL AND public.fn_finance_mobile_match_key(r.mobile_number) = v_phone_key)
      OR (v_phone_frag <> '' AND length(v_phone_frag) >= 3 AND regexp_replace(COALESCE(r.mobile_number, ''), '[^0-9]', '', 'g') LIKE ('%' || v_phone_frag || '%'))
      OR EXISTS (
        SELECT 1 FROM resolved_donations rd3
        WHERE rd3.person_key = 'reg:' || upper(trim(r.id))
          AND (
            rd3.id ILIKE ('%' || v_q || '%')
            OR rd3.donor_name ILIKE ('%' || v_q || '%')
          )
      )
  ),
  -- B) Standalone donors (have donation history, no linked registration)
  standalone_results AS (
    SELECT
      'DONOR:' || da.person_key AS result_key,
      'STANDALONE_DONOR'::text AS donor_category,
      NULL::text AS id,
      NULL::text AS registration_id,
      COALESCE(
        NULLIF(regexp_replace(COALESCE(da.clean_name, da.any_name), '\s*\[Anonymous\]\s*$', '', 'i'), ''),
        'Anonymous Well-Wisher'
      ) AS full_name,
      COALESCE(da.mobile_number, '') AS mobile_number,
      da.normalized_mobile,
      da.email,
      da.batch_name,
      'donor'::text AS category,
      0::numeric AS registration_fee,
      0::numeric AS parent_fee,
      0::numeric AS donation_amount,
      0::numeric AS total_paid,
      'unregistered'::text AS payment_status,
      COALESCE(da.raw_payment_methods[1], 'bkash') AS payment_method,
      NULL::text AS gateway_provider,
      da.latest_tx_at AS registered_at,
      da.total_donated AS existing_donation_total,
      da.donation_count,
      COALESCE(to_jsonb(da.payment_channels), '[]'::jsonb) AS previous_payment_methods,
      COALESCE(to_jsonb(da.raw_payment_methods), '[]'::jsonb) AS raw_payment_methods,
      da.last_donation_date::text AS last_donation_date,
      da.has_anonymous_history,
      da.all_anonymous,
      COALESCE(da.recent_donations, '[]'::jsonb) AS recent_donations,
      -- Candidate registrations sharing phone (in case multiple family members share a phone and admin wants to manually link)
      (
        SELECT jsonb_build_object(
          'id', r2.id,
          'full_name', r2.full_name,
          'batch_name', r2.batch_name,
          'payment_status', r2.payment_status
        )
        FROM public.registrations_2027 r2
        WHERE da.person_key LIKE 'phone:%'
          AND public.fn_finance_mobile_match_key(r2.mobile_number) = substr(da.person_key, 7)
        ORDER BY r2.registered_at DESC
        LIMIT 1
      ) AS suggested_registration,
      CASE
        WHEN v_phone_key IS NOT NULL AND da.person_key = 'phone:' || v_phone_key THEN 0
        WHEN da.person_key = 'don:' || v_q THEN 0
        ELSE 1
      END AS sort_rank,
      da.latest_tx_at AS recency_at
    FROM donation_agg da
    WHERE da.reg_id IS NULL
      AND (
        v_q = ''
        OR COALESCE(da.clean_name, '') ILIKE ('%' || v_q || '%')
        OR COALESCE(da.any_name, '') ILIKE ('%' || v_q || '%')
        OR COALESCE(da.mobile_number, '') ILIKE ('%' || v_q || '%')
        OR (v_phone_key IS NOT NULL AND public.fn_finance_mobile_match_key(da.mobile_number) = v_phone_key)
        OR (v_phone_frag <> '' AND length(v_phone_frag) >= 3 AND regexp_replace(COALESCE(da.mobile_number, ''), '[^0-9]', '', 'g') LIKE ('%' || v_phone_frag || '%'))
        OR EXISTS (
          SELECT 1 FROM resolved_donations rd4
          WHERE rd4.person_key = da.person_key
            AND rd4.id ILIKE ('%' || v_q || '%')
        )
      )
  ),
  combined AS (
    SELECT * FROM registered_results
    UNION ALL
    SELECT * FROM standalone_results
  )
  SELECT COALESCE(jsonb_agg(row_to_json(final_rows)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      result_key,
      donor_category,
      id,
      registration_id,
      full_name,
      mobile_number,
      normalized_mobile,
      email,
      batch_name,
      category,
      registration_fee,
      parent_fee,
      donation_amount,
      total_paid,
      payment_status,
      payment_method,
      gateway_provider,
      registered_at,
      existing_donation_total,
      donation_count,
      previous_payment_methods,
      raw_payment_methods,
      last_donation_date,
      has_anonymous_history,
      all_anonymous,
      recent_donations,
      suggested_registration
    FROM combined
    ORDER BY
      sort_rank ASC,
      CASE donor_category
        WHEN 'STANDALONE_DONOR' THEN 0
        WHEN 'REGISTERED_DONOR' THEN 1
        ELSE 2
      END ASC,
      recency_at DESC NULLS LAST
    LIMIT v_limit
  ) final_rows;

  RETURN jsonb_build_object(
    'success', true,
    'query', v_q,
    'normalizedPhoneKey', v_phone_key,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_unified_donor_search(TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_unified_donor_search(TEXT, INTEGER) TO authenticated, service_role;

-- 4. Keep rpc_finance_search_registrations_for_cash delegated cleanly to the unified search
CREATE OR REPLACE FUNCTION public.rpc_finance_search_registrations_for_cash(p_query TEXT DEFAULT '')
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.rpc_finance_unified_donor_search(p_query, 20);
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_search_registrations_for_cash(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_search_registrations_for_cash(TEXT) TO authenticated, service_role;

-- 5. Enhance rpc_finance_preview_hand_cash to include live per-person donor aggregation preview
CREATE OR REPLACE FUNCTION public.rpc_finance_preview_hand_cash(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'collectionType', 'CASH_DONATION')));
  v_reg_amt NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(NULLIF(p_payload->>'registrationAmount', '')::numeric, 0)), 2);
  v_don_amt NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(NULLIF(p_payload->>'donationAmount', '')::numeric, 0)), 2);
  v_reg_id TEXT := NULLIF(upper(trim(COALESCE(p_payload->>'registrationId', ''))), '');
  v_phone_key TEXT := public.fn_finance_mobile_match_key(NULLIF(trim(COALESCE(p_payload->>'mobileNumber', '')), ''));
  v_before JSONB;
  v_reg RECORD;
  v_reg_preview JSONB := NULL;
  v_required_fee NUMERIC(14,2) := 0;
  v_existing_paid NUMERIC(14,2) := 0;
  v_projected_paid NUMERIC(14,2) := 0;
  v_will_mark_paid BOOLEAN := false;

  v_person_don_total NUMERIC(14,2) := 0;
  v_person_don_count INTEGER := 0;
  v_reg_phone_count INTEGER := 0;
  v_effective_reg_id TEXT := NULL;
BEGIN
  PERFORM public.finance_require_super_admin();

  v_before := public.fn_finance_compute_metrics();

  IF v_reg_id IS NOT NULL THEN
    SELECT id, full_name, mobile_number, registration_fee, parent_fee, total_paid, payment_status
    INTO v_reg
    FROM public.registrations_2027
    WHERE upper(id) = v_reg_id
    LIMIT 1;
    IF FOUND THEN
      v_effective_reg_id := upper(trim(v_reg.id));
      IF v_phone_key IS NULL THEN
        v_phone_key := public.fn_finance_mobile_match_key(v_reg.mobile_number);
      END IF;
      v_required_fee := COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0);
      v_existing_paid := COALESCE(v_reg.total_paid, 0);
      v_projected_paid := v_existing_paid + v_reg_amt;
      v_will_mark_paid := (
        v_type IN ('CASH_REGISTRATION', 'CASH_REG_AND_DONATION')
        AND v_reg_amt > 0
        AND lower(COALESCE(v_reg.payment_status, 'pending')) <> 'paid'
        AND v_projected_paid >= v_required_fee
      );
      v_reg_preview := jsonb_build_object(
        'id', v_reg.id,
        'fullName', v_reg.full_name,
        'currentStatus', v_reg.payment_status,
        'requiredFee', v_required_fee,
        'currentPaid', v_existing_paid,
        'projectedPaid', v_projected_paid,
        'willMarkPaid', v_will_mark_paid,
        'projectedStatus', CASE WHEN v_will_mark_paid THEN 'paid' ELSE v_reg.payment_status END
      );
    END IF;
  ELSIF v_phone_key IS NOT NULL THEN
    SELECT COUNT(*)::int, MAX(upper(trim(id)))
    INTO v_reg_phone_count, v_effective_reg_id
    FROM public.registrations_2027
    WHERE public.fn_finance_mobile_match_key(mobile_number) = v_phone_key;
    IF v_reg_phone_count <> 1 THEN
      v_effective_reg_id := NULL;
    END IF;
  END IF;

  -- Compute per-person existing cumulative verified donation total & tx count
  IF v_effective_reg_id IS NOT NULL OR v_phone_key IS NOT NULL THEN
    WITH person_txs AS (
      SELECT COALESCE(r.donation_amount, 0) AS amt
      FROM public.registrations_2027 r
      WHERE lower(COALESCE(r.payment_status, 'pending')) = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND COALESCE(r.donation_amount, 0) > 0
        AND (
          (v_effective_reg_id IS NOT NULL AND upper(trim(r.id)) = v_effective_reg_id)
          OR (v_effective_reg_id IS NULL AND v_phone_key IS NOT NULL AND public.fn_finance_mobile_match_key(r.mobile_number) = v_phone_key)
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
      UNION ALL
      SELECT d.amount AS amt
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND COALESCE(d.amount, 0) > 0
        AND (
          (v_effective_reg_id IS NOT NULL AND upper(trim(COALESCE(d.registration_id, ''))) = v_effective_reg_id)
          OR (
            NULLIF(trim(COALESCE(d.registration_id, '')), '') IS NULL
            AND v_phone_key IS NOT NULL
            AND public.fn_finance_mobile_match_key(d.mobile_number) = v_phone_key
          )
        )
    )
    SELECT COALESCE(SUM(amt), 0), COUNT(*)::int
    INTO v_person_don_total, v_person_don_count
    FROM person_txs;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'collectionType', v_type,
    'gatewayCharge', 0,
    'totalCashInflow', v_reg_amt + v_don_amt,
    'before', jsonb_build_object(
      'availableCashBalance', (v_before->>'availableCashBalance')::numeric,
      'availableBankBalance', (v_before->>'availableBankBalance')::numeric,
      'totalRegistrationCollection', (v_before->>'totalRegistrationCollection')::numeric,
      'totalDonationCollection', (v_before->>'totalDonationCollection')::numeric,
      'pendingGatewaySettlement', (v_before->>'pendingSettlement')::numeric
    ),
    'after', jsonb_build_object(
      'availableCashBalance', (v_before->>'availableCashBalance')::numeric + v_reg_amt + v_don_amt,
      'availableBankBalance', (v_before->>'availableBankBalance')::numeric,
      'totalRegistrationCollection', (v_before->>'totalRegistrationCollection')::numeric + v_reg_amt,
      'totalDonationCollection', (v_before->>'totalDonationCollection')::numeric + v_don_amt,
      'pendingGatewaySettlement', (v_before->>'pendingSettlement')::numeric
    ),
    'registrationPreview', v_reg_preview,
    'donorAggregationPreview', jsonb_build_object(
      'currentDonationTotal', v_person_don_total,
      'currentDonationCount', v_person_don_count,
      'projectedDonationTotal', v_person_don_total + v_don_amt,
      'projectedDonationCount', v_person_don_count + CASE WHEN v_don_amt > 0 THEN 1 ELSE 0 END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_preview_hand_cash(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_preview_hand_cash(JSONB) TO authenticated, service_role;

-- 6. Normalize BD mobile cleanly when recording Hand Cash so 019/+88019/88019 always unify
CREATE OR REPLACE FUNCTION public.rpc_finance_record_hand_cash(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'collectionType', '')));
  v_payer_name TEXT := trim(COALESCE(p_payload->>'payerName', ''));
  v_raw_mobile TEXT := trim(COALESCE(p_payload->>'mobileNumber', ''));
  v_mobile TEXT;
  v_email TEXT := NULLIF(trim(COALESCE(p_payload->>'email', '')), '');
  v_batch TEXT := NULLIF(trim(COALESCE(p_payload->>'batchName', '')), '');
  v_reg_id TEXT := NULLIF(upper(trim(COALESCE(p_payload->>'registrationId', ''))), '');
  v_reg_amt NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'registrationAmount', '')::numeric, 0), 2);
  v_don_amt NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'donationAmount', '')::numeric, 0), 2);
  v_total NUMERIC(14,2);
  v_purpose TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'purpose', '')), ''), 'Reunion Patronage & Welfare Fund');
  v_col_date DATE := COALESCE(NULLIF(p_payload->>'collectionDate', '')::date, CURRENT_DATE);
  v_notes TEXT := NULLIF(trim(COALESCE(p_payload->>'notes', '')), '');
  v_is_anon BOOLEAN := COALESCE((p_payload->>'isAnonymous')::boolean, false);

  v_reg RECORD;
  v_linked_existing_reg BOOLEAN := false;
  v_linked_reg_id TEXT := NULL;
  v_reg_email TEXT := NULL;
  v_reg_batch_name TEXT := NULL;
  v_marked_reg_paid BOOLEAN := false;
  v_required_fee NUMERIC(14,2) := 0;

  v_collection_id UUID := gen_random_uuid();
  v_receipt_code TEXT;
  v_cash_tx RECORD;
  v_donation_id TEXT := NULL;
  v_token TEXT;
  v_donor_display_name TEXT;
  v_saved RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  v_mobile := COALESCE(public.fn_finance_normalize_bd_mobile(v_raw_mobile), v_raw_mobile);

  IF v_type NOT IN ('CASH_REGISTRATION', 'CASH_DONATION', 'CASH_REG_AND_DONATION') THEN
    RAISE EXCEPTION 'Invalid collectionType: %', v_type USING ERRCODE = '22023';
  END IF;

  IF length(v_payer_name) < 2 THEN
    RAISE EXCEPTION 'Payer / donor name is required.' USING ERRCODE = '22023';
  END IF;

  IF length(regexp_replace(v_mobile, '[^0-9]', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'A valid mobile number (at least 10 digits) is required for person-level aggregation.' USING ERRCODE = '22023';
  END IF;

  IF v_reg_amt < 0 OR v_don_amt < 0 THEN
    RAISE EXCEPTION 'Amounts cannot be negative.' USING ERRCODE = '22023';
  END IF;

  IF v_type = 'CASH_REGISTRATION' THEN
    IF v_reg_amt <= 0 OR v_don_amt <> 0 THEN
      RAISE EXCEPTION 'CASH_REGISTRATION requires registrationAmount > 0 and donationAmount = 0.' USING ERRCODE = '22023';
    END IF;
  ELSIF v_type = 'CASH_DONATION' THEN
    IF v_don_amt <= 0 OR v_reg_amt <> 0 THEN
      RAISE EXCEPTION 'CASH_DONATION requires donationAmount > 0 and registrationAmount = 0.' USING ERRCODE = '22023';
    END IF;
  ELSIF v_type = 'CASH_REG_AND_DONATION' THEN
    IF v_reg_amt <= 0 OR v_don_amt <= 0 THEN
      RAISE EXCEPTION 'CASH_REG_AND_DONATION requires both registrationAmount > 0 and donationAmount > 0.' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_total := v_reg_amt + v_don_amt;
  v_receipt_code := 'HCS-' || lpad(nextval('seq_finance_hand_cash_code')::text, 5, '0');

  -- 1. Handle optional Registration link / status update to Paid (without creating any gateway settlement)
  IF v_reg_id IS NOT NULL THEN
    SELECT * INTO v_reg
    FROM public.registrations_2027
    WHERE upper(id) = v_reg_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Registration ID "%" not found in registrations_2027.', v_reg_id USING ERRCODE = 'P0002';
    END IF;

    v_linked_existing_reg := true;
    v_linked_reg_id := v_reg.id;
    v_reg_email := v_reg.email;
    v_reg_batch_name := v_reg.batch_name;
    v_required_fee := COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0);

    IF v_reg_amt > 0 THEN
      IF lower(COALESCE(v_reg.payment_status, 'pending')) = 'paid' THEN
        RAISE EXCEPTION 'Registration "%" is already marked PAID. Use Cash Donation instead to avoid double payment.', v_reg.id
          USING ERRCODE = '22023';
      END IF;

      IF (COALESCE(v_reg.total_paid, 0) + v_reg_amt) >= v_required_fee THEN
        v_marked_reg_paid := true;
        UPDATE public.registrations_2027
        SET
          payment_status = 'paid',
          payment_method = 'cash',
          gateway_provider = 'HAND_CASH',
          transaction_id = COALESCE(NULLIF(transaction_id, ''), v_receipt_code),
          total_paid = COALESCE(total_paid, 0) + v_reg_amt,
          gateway_charge = COALESCE(gateway_charge, 0),
          verified_by = v_actor.admin_id,
          verification_timestamp = NOW(),
          notes = CASE
            WHEN COALESCE(notes, '') = '' THEN 'Hand Cash confirmed: ' || v_receipt_code
            ELSE notes || ' | Hand Cash confirmed: ' || v_receipt_code
          END
        WHERE id = v_reg.id;
      ELSE
        UPDATE public.registrations_2027
        SET
          total_paid = COALESCE(total_paid, 0) + v_reg_amt,
          notes = CASE
            WHEN COALESCE(notes, '') = '' THEN 'Partial Hand Cash (' || v_receipt_code || '): BDT ' || v_reg_amt
            ELSE notes || ' | Partial Hand Cash (' || v_receipt_code || '): BDT ' || v_reg_amt
          END
        WHERE id = v_reg.id;
      END IF;
    END IF;
  END IF;

  -- 2. Create individual verified Donation & separate receipt if donation_amount > 0
  IF v_don_amt > 0 THEN
    v_donation_id := 'DON-HC-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
    v_token := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    v_donor_display_name := CASE
      WHEN v_is_anon THEN regexp_replace(v_payer_name, '\s*\[Anonymous\]\s*$', '', 'i') || ' [Anonymous]'
      WHEN v_batch IS NOT NULL THEN v_payer_name || ' (' || v_batch || ')'
      ELSE v_payer_name
    END;

    INSERT INTO public.donations (
      id, registration_id, donor_name, mobile_number, email, batch_name,
      amount, purpose, payment_method, transaction_id, gateway_invoice_number,
      payment_status, donation_date, is_anonymous, created_at, date, year,
      token, qr_token, gateway_provider, gateway_environment
    ) VALUES (
      v_donation_id,
      v_linked_reg_id,
      v_donor_display_name,
      v_mobile,
      COALESCE(v_email, COALESCE(v_reg_email, '')),
      COALESCE(v_batch, v_reg_batch_name),
      v_don_amt,
      v_purpose,
      'cash',
      v_receipt_code,
      v_receipt_code,
      'paid',
      v_col_date,
      v_is_anon,
      NOW(),
      v_col_date,
      2027,
      v_token,
      v_token,
      'HAND_CASH',
      'production'
    );

    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      INSERT INTO public.donations_2027 (
        id, registration_id, donor_name, mobile_number, email, amount, purpose,
        payment_method, transaction_id, gateway_invoice_number,
        token, qr_token, date, donation_date, year, payment_status, gateway_provider, gateway_environment, created_at
      ) VALUES (
        v_donation_id,
        v_linked_reg_id,
        v_donor_display_name,
        v_mobile,
        COALESCE(v_email, COALESCE(v_reg_email, '')),
        v_don_amt,
        v_purpose,
        'cash',
        v_receipt_code,
        v_receipt_code,
        v_token,
        v_token,
        v_col_date,
        v_col_date,
        2027,
        'paid',
        'HAND_CASH',
        'production',
        NOW()
      )
      ON CONFLICT (id) DO NOTHING;
    END IF;
  END IF;

  -- 3. Insert verified Hand Cash Collection record first (FK target)
  INSERT INTO public.finance_hand_cash_collections (
    id, receipt_code, collection_type, payer_name, mobile_number, email, batch_name,
    registration_id, linked_existing_registration, marked_registration_paid,
    registration_amount, donation_amount, total_amount, gateway_charge,
    donation_id, purpose, collection_date, notes, is_anonymous, status,
    created_by, created_by_name
  ) VALUES (
    v_collection_id, v_receipt_code, v_type, v_payer_name, v_mobile, v_email, v_batch,
    v_linked_reg_id,
    v_linked_existing_reg, v_marked_reg_paid,
    v_reg_amt, v_don_amt, v_total, 0,
    v_donation_id, v_purpose, v_col_date, v_notes, v_is_anon, 'VERIFIED',
    v_actor.admin_id, v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  -- 4. Immediately increase Available Cash Balance via verified CASH_RECEIVED ledger entry
  INSERT INTO public.finance_cash_transactions (
    transaction_type, amount, transaction_date, hand_cash_collection_id,
    reference_no, description, status, created_by, created_by_name
  ) VALUES (
    'CASH_RECEIVED',
    v_total,
    v_col_date,
    v_collection_id,
    v_receipt_code,
    format('Hand Cash (%s) from %s%s',
      replace(v_type, '_', ' '),
      v_payer_name,
      CASE WHEN v_linked_reg_id IS NOT NULL THEN ' [' || v_linked_reg_id || ']' ELSE '' END
    ),
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_cash_tx;

  UPDATE public.finance_hand_cash_collections
  SET cash_transaction_id = v_cash_tx.id
  WHERE id = v_collection_id
  RETURNING * INTO v_saved;

  -- 5. Append immutable audit log
  PERFORM public.fn_finance_write_audit(
    'CASH',
    v_collection_id::text,
    'HAND_CASH_RECORDED',
    NULL,
    to_jsonb(v_saved),
    format('Hand Cash %s confirmed (%s BDT, 0%% fee)', v_receipt_code, v_total),
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'collection', to_jsonb(v_saved),
    'cashTransaction', to_jsonb(v_cash_tx),
    'donationId', v_donation_id,
    'donationToken', v_token,
    'markedRegistrationPaid', v_marked_reg_paid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_record_hand_cash(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_record_hand_cash(JSONB) TO authenticated, service_role;

-- 7. Safe Super Admin manual identity-linking RPC (for cases where donor reg/donation cannot auto-match)
CREATE OR REPLACE FUNCTION public.rpc_finance_link_donor_to_registration(
  p_donation_id TEXT,
  p_registration_id TEXT,
  p_reason TEXT DEFAULT 'Super Admin identity reconciliation'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_don RECORD;
  v_reg RECORD;
  v_target_reg_id TEXT := NULLIF(upper(trim(COALESCE(p_registration_id, ''))), '');
  v_reason TEXT := trim(COALESCE(p_reason, ''));
  v_prev_reg_id TEXT;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Audit reason (min 5 chars) is required for donor identity linking.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_don
  FROM public.donations
  WHERE id = trim(COALESCE(p_donation_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Donation ID "%" not found.', p_donation_id USING ERRCODE = 'P0002';
  END IF;

  IF v_target_reg_id IS NOT NULL THEN
    SELECT id, full_name, mobile_number, batch_name
    INTO v_reg
    FROM public.registrations_2027
    WHERE upper(trim(id)) = v_target_reg_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Registration ID "%" not found.', v_target_reg_id USING ERRCODE = 'P0002';
    END IF;
    v_target_reg_id := v_reg.id;
  END IF;

  v_prev_reg_id := v_don.registration_id;

  -- Link only identity reference fields; NEVER mutate amount, gateway charges, payment status, or receipt ID
  UPDATE public.donations
  SET registration_id = v_target_reg_id
  WHERE id = v_don.id;

  IF to_regclass('public.donations_2027') IS NOT NULL THEN
    UPDATE public.donations_2027
    SET registration_id = v_target_reg_id
    WHERE id = v_don.id;
  END IF;

  UPDATE public.finance_hand_cash_collections
  SET
    registration_id = v_target_reg_id,
    linked_existing_registration = (v_target_reg_id IS NOT NULL),
    updated_at = NOW()
  WHERE donation_id = v_don.id;

  PERFORM public.fn_finance_write_audit(
    'CASH',
    v_don.id,
    'DONOR_IDENTITY_LINKED',
    jsonb_build_object('registration_id', v_prev_reg_id, 'donor_name', v_don.donor_name, 'mobile_number', v_don.mobile_number),
    jsonb_build_object('registration_id', v_target_reg_id, 'linked_by', v_actor.admin_id),
    v_reason,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'donationId', v_don.id,
    'previousRegistrationId', v_prev_reg_id,
    'registrationId', v_target_reg_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_link_donor_to_registration(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_link_donor_to_registration(TEXT, TEXT, TEXT) TO authenticated, service_role;

-- 8. Update rpc_get_financial_transparency_summary() so canonical BD phone normalization
--    and unambiguous 1-to-1 phone-to-registration matching stay 100% consistent with Unified Search
CREATE OR REPLACE FUNCTION public.rpc_get_financial_transparency_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_total_reg_fee numeric := 0;
    v_total_reg_donations numeric := 0;
    v_total_standalone_donations numeric := 0;
    v_total_donations numeric := 0;
    v_total_collected numeric := 0;
    v_total_direct_expenses numeric := 0;
    v_total_staff_approved_expenses numeric := 0;
    v_total_expenses numeric := 0;
    v_remaining_balance numeric := 0;
    v_paid_student_count integer := 0;
    v_donor_count integer := 0;
    v_categories jsonb := '[]'::jsonb;
    v_recent_expenses jsonb := '[]'::jsonb;
    v_recent_donations jsonb := '[]'::jsonb;
BEGIN
    SELECT
        COALESCE(SUM(r.registration_fee), 0),
        COALESCE(SUM(r.donation_amount) FILTER (
          WHERE COALESCE(r.donation_amount, 0) > 0
            AND NOT EXISTS (
              SELECT 1 FROM public.donations d
              WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
            )
        ), 0),
        COUNT(*)
    INTO
        v_total_reg_fee,
        v_total_reg_donations,
        v_paid_student_count
    FROM public.registrations_2027 r
    WHERE r.payment_status = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production';

    v_total_reg_fee := v_total_reg_fee + COALESCE((
      SELECT SUM(hc.registration_amount)
      FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND hc.registration_amount > 0
        AND hc.linked_existing_registration = false
    ), 0);

    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_standalone_donations
    FROM public.donations
    WHERE payment_status = 'paid'
      AND COALESCE(gateway_environment, 'production') = 'production';

    v_total_donations := v_total_reg_donations + v_total_standalone_donations;
    v_total_collected := v_total_reg_fee + v_total_donations;

    WITH reg_phone_counts AS (
      SELECT
        public.fn_finance_mobile_match_key(mobile_number) AS phone_key,
        COUNT(*)::int AS cnt,
        MAX(id) AS sole_reg_id
      FROM public.registrations_2027
      WHERE public.fn_finance_mobile_match_key(mobile_number) IS NOT NULL
      GROUP BY 1
    ),
    eligible_donations AS (
      SELECT
        'DON-REG-' || r.id AS source_id,
        r.id AS raw_registration_id,
        r.full_name AS donor_name,
        r.mobile_number AS raw_mobile,
        r.batch_name,
        r.passing_year,
        r.donation_amount AS amount,
        'Reunion Registration Donation'::text AS purpose,
        COALESCE(r.payment_method, 'bkash') AS payment_method,
        COALESCE(r.registered_at::date, CURRENT_DATE) AS donation_date,
        false AS is_anonymous,
        r.registered_at AS created_at
      FROM public.registrations_2027 r
      WHERE r.payment_status = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
      UNION ALL
      SELECT
        d.id AS source_id,
        COALESCE(
          NULLIF(upper(trim(d.registration_id)), ''),
          CASE WHEN rpc.cnt = 1 THEN rpc.sole_reg_id ELSE NULL END
        ) AS raw_registration_id,
        d.donor_name,
        d.mobile_number AS raw_mobile,
        d.batch_name,
        d.passing_year,
        d.amount,
        COALESCE(d.purpose, 'Reunion Patronage & Welfare Fund') AS purpose,
        COALESCE(d.payment_method, 'bkash') AS payment_method,
        COALESCE(d.donation_date, d.date, d.created_at::date, CURRENT_DATE) AS donation_date,
        COALESCE(d.is_anonymous, false) OR d.donor_name ILIKE '%Anonymous%' AS is_anonymous,
        d.created_at
      FROM public.donations d
      LEFT JOIN reg_phone_counts rpc
        ON NULLIF(trim(COALESCE(d.registration_id, '')), '') IS NULL
        AND rpc.phone_key = public.fn_finance_mobile_match_key(d.mobile_number)
      WHERE d.payment_status = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND d.amount > 0
    ),
    keyed_donations AS (
      SELECT
        *,
        CASE
          WHEN raw_registration_id IS NOT NULL AND trim(raw_registration_id) <> ''
            THEN 'reg:' || upper(trim(raw_registration_id))
          WHEN public.fn_finance_mobile_match_key(raw_mobile) IS NOT NULL
            THEN 'phone:' || public.fn_finance_mobile_match_key(raw_mobile)
          ELSE 'don:' || source_id
        END AS person_key
      FROM eligible_donations
    ),
    aggregated_people AS (
      SELECT
        person_key,
        MIN(source_id) AS id,
        MAX(CASE WHEN NOT is_anonymous AND donor_name NOT ILIKE '%Anonymous%' THEN donor_name ELSE NULL END) AS clean_name,
        MAX(donor_name) AS fallback_name,
        BOOL_AND(is_anonymous) AS all_anonymous,
        MAX(raw_registration_id) AS reg_id,
        MAX(raw_mobile) AS any_mobile,
        MAX(batch_name) AS batch_name,
        MAX(passing_year) AS passing_year,
        SUM(amount) AS total_amount,
        COUNT(*)::int AS donation_count,
        MAX(purpose) AS purpose,
        MAX(payment_method) AS payment_method,
        MAX(donation_date)::text AS donation_date,
        MAX(created_at) AS created_at
      FROM keyed_donations
      GROUP BY person_key
    )
    SELECT
      COUNT(*)::int,
      COALESCE(
        (
          SELECT jsonb_agg(row_to_json(top_row))
          FROM (
            SELECT
              ap.id,
              CASE
                WHEN ap.all_anonymous THEN 'Anonymous Well-Wisher'
                ELSE COALESCE(ap.clean_name, ap.fallback_name)
              END AS donor_name,
              CASE
                WHEN ap.reg_id IS NOT NULL AND length(ap.reg_id) > 6
                  THEN substr(ap.reg_id, 1, length(ap.reg_id) - 4) || '****'
                ELSE ap.reg_id
              END AS masked_registration_id,
              CASE
                WHEN length(regexp_replace(COALESCE(ap.any_mobile, ''), '\D', '', 'g')) >= 10
                  THEN substr('0' || right(regexp_replace(ap.any_mobile, '\D', '', 'g'), 10), 1, 3) || '****' || right(regexp_replace(ap.any_mobile, '\D', '', 'g'), 4)
                ELSE NULL
              END AS masked_mobile,
              ap.batch_name,
              ap.passing_year,
              ap.total_amount AS amount,
              ap.donation_count,
              ap.purpose,
              ap.payment_method,
              ap.donation_date,
              ap.all_anonymous AS is_anonymous,
              ap.created_at
            FROM aggregated_people ap
            ORDER BY ap.total_amount DESC, ap.created_at ASC
            LIMIT 20
          ) top_row
        ),
        '[]'::jsonb
      )
    INTO v_donor_count, v_recent_donations
    FROM aggregated_people;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_direct_expenses
    FROM public.expenses
    WHERE status = 'approved';

    SELECT COALESCE(SUM(se.amount), 0)
    INTO v_total_staff_approved_expenses
    FROM public.staff_expenses se
    WHERE se.status = 'APPROVED'
      AND NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = se.id);

    v_total_expenses := v_total_direct_expenses + v_total_staff_approved_expenses;
    v_remaining_balance := v_total_collected - v_total_expenses;

    SELECT COALESCE(jsonb_agg(cat_row), '[]'::jsonb)
    INTO v_categories
    FROM (
        SELECT
            c.id, c.name_en, c.name_bn, c.icon, c.color, c.budget_allocated,
            COALESCE((
                SELECT SUM(amount) FROM (
                    SELECT e.amount FROM public.expenses e WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                    UNION ALL
                    SELECT se.amount FROM public.staff_expenses se
                    WHERE se.status = 'APPROVED'
                      AND (
                        se.category ILIKE '%' || c.name_en || '%'
                        OR (c.id = 'cat-food' AND se.category ILIKE '%Food%')
                        OR (c.id = 'cat-stage' AND (se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%'))
                        OR (c.id = 'cat-souvenir' AND (se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%'))
                        OR (c.id = 'cat-security' AND (se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%'))
                        OR (c.id = 'cat-tshirt' AND se.category ILIKE '%Uniform%')
                        OR (c.id = 'cat-other' AND se.category ILIKE '%Supplies%')
                      )
                      AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
                ) combined_exp
            ), 0) AS total_spent,
            COALESCE((
                SELECT COUNT(*) FROM (
                    SELECT e.id FROM public.expenses e WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                    UNION ALL
                    SELECT se.id FROM public.staff_expenses se
                    WHERE se.status = 'APPROVED'
                      AND (
                        se.category ILIKE '%' || c.name_en || '%'
                        OR (c.id = 'cat-food' AND se.category ILIKE '%Food%')
                        OR (c.id = 'cat-stage' AND (se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%'))
                        OR (c.id = 'cat-souvenir' AND (se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%'))
                        OR (c.id = 'cat-security' AND (se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%'))
                        OR (c.id = 'cat-tshirt' AND se.category ILIKE '%Uniform%')
                        OR (c.id = 'cat-other' AND se.category ILIKE '%Supplies%')
                      )
                      AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
                ) combined_cnt
            ), 0) AS expense_count
        FROM public.expense_categories c
        ORDER BY c.display_order ASC
    ) cat_row;

    SELECT COALESCE(jsonb_agg(exp_row), '[]'::jsonb)
    INTO v_recent_expenses
    FROM (
        SELECT * FROM (
            SELECT e.id, e.category_id, e.category, e.amount, e.expense_date::text AS expense_date,
                   e.description, e.description_bn, e.vendor_name, e.responsible_person,
                   e.voucher_number, e.receipt_url, e.receipt_filename, e.status, e.created_at
            FROM public.expenses e WHERE e.status = 'approved'
            UNION ALL
            SELECT se.id,
                   CASE
                     WHEN se.category ILIKE '%Food%' THEN 'cat-food'
                     WHEN se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%' THEN 'cat-stage'
                     WHEN se.category ILIKE '%Sound%' THEN 'cat-sound'
                     WHEN se.category ILIKE '%Photo%' THEN 'cat-photo'
                     WHEN se.category ILIKE '%Marketing%' THEN 'cat-marketing'
                     WHEN se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%' THEN 'cat-security'
                     WHEN se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%' THEN 'cat-souvenir'
                     WHEN se.category ILIKE '%Uniform%' THEN 'cat-tshirt'
                     ELSE 'cat-other'
                   END AS category_id,
                   se.category, se.amount, se.expense_date::text AS expense_date, se.description,
                   NULL::text AS description_bn, se.vendor_name, se.staff_name AS responsible_person,
                   se.id AS voucher_number, se.receipt_url, NULL::text AS receipt_filename,
                   'approved'::text AS status, se.created_at
            FROM public.staff_expenses se
            WHERE se.status = 'APPROVED'
              AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
        ) all_exp
        ORDER BY created_at DESC
        LIMIT 15
    ) exp_row;

    RETURN jsonb_build_object(
        'total_collected', v_total_collected,
        'total_registration_fees', v_total_reg_fee,
        'total_donations', v_total_donations,
        'total_expenses', v_total_expenses,
        'remaining_balance', v_remaining_balance,
        'paid_student_count', v_paid_student_count,
        'donor_count', v_donor_count,
        'categories', v_categories,
        'recent_expenses', v_recent_expenses,
        'recent_donations', v_recent_donations,
        'updated_at', now()
    );
END;
$$;

NOTIFY pgrst, 'reload schema';
