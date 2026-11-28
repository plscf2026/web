-- ============================================================================
-- Migration: 20270403000000_production_gateway_isolation.sql
-- Purpose:
--   1. Add non-mutating `gateway_environment` metadata ('production' | 'sandbox')
--      to payment, ledger, registration, and donation tables.
--      Pre-cutover rows receive 'sandbox' via PostgreSQL fast ADD COLUMN default
--      without firing UPDATE/DELETE immutability triggers on financial_ledger,
--      and future rows default to 'production'.
--   2. Isolate sandbox records from public & admin live financial summaries
--      (`rpc_get_financial_transparency_summary` and `rpc_get_public_reunion_stats`).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'financial_ledger',
    'pending_orders',
    'registrations_2027',
    'donations',
    'donations_2027'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = tbl
          AND column_name = 'gateway_environment'
      ) THEN
        EXECUTE format(
          'ALTER TABLE public.%I ADD COLUMN gateway_environment TEXT NOT NULL DEFAULT %L',
          tbl,
          'sandbox'
        );
      END IF;

      EXECUTE format(
        'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
        tbl,
        tbl || '_gateway_env_check'
      );

      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (gateway_environment IN (%L, %L))',
        tbl,
        tbl || '_gateway_env_check',
        'production',
        'sandbox'
      );

      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN gateway_environment SET DEFAULT %L',
        tbl,
        'production'
      );
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.rpc_get_financial_transparency_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    -- 1. Money from live paid registrations (isolated from sandbox)
    SELECT
        COALESCE(SUM(registration_fee), 0),
        COALESCE(SUM(donation_amount), 0),
        COUNT(*)
    INTO
        v_total_reg_fee,
        v_total_reg_donations,
        v_paid_student_count
    FROM public.registrations_2027
    WHERE payment_status = 'paid'
      AND COALESCE(gateway_environment, 'production') = 'production';

    -- 2. Money from live standalone donations (isolated from sandbox)
    SELECT COALESCE(SUM(amount), 0), COUNT(*)
    INTO v_total_standalone_donations, v_donor_count
    FROM public.donations
    WHERE payment_status = 'paid'
      AND (registration_id IS NULL OR registration_id = '')
      AND COALESCE(gateway_environment, 'production') = 'production';

    v_total_donations := v_total_reg_donations + v_total_standalone_donations;
    v_total_collected := v_total_reg_fee + v_total_donations;

    -- 3. Direct approved expense vouchers
    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_direct_expenses
    FROM public.expenses
    WHERE status = 'approved';

    -- 4. Approved staff expenses ONLY (excludes SUBMITTED, REJECTED, VOIDED, and deduplicates against expenses)
    SELECT COALESCE(SUM(se.amount), 0)
    INTO v_total_staff_approved_expenses
    FROM public.staff_expenses se
    WHERE se.status = 'APPROVED'
      AND NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = se.id);

    v_total_expenses := v_total_direct_expenses + v_total_staff_approved_expenses;
    v_remaining_balance := v_total_collected - v_total_expenses;

    -- Category breakdown with live approved spend
    SELECT COALESCE(jsonb_agg(cat_row), '[]'::jsonb)
    INTO v_categories
    FROM (
        SELECT
            c.id,
            c.name_en,
            c.name_bn,
            c.icon,
            c.color,
            c.budget_allocated,
            COALESCE(
                (
                    SELECT SUM(amount)
                    FROM (
                        SELECT e.amount
                        FROM public.expenses e
                        WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                        UNION ALL
                        SELECT se.amount
                        FROM public.staff_expenses se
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
                ),
                0
            ) AS total_spent,
            COALESCE(
                (
                    SELECT COUNT(*)
                    FROM (
                        SELECT e.id
                        FROM public.expenses e
                        WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                        UNION ALL
                        SELECT se.id
                        FROM public.staff_expenses se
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
                ),
                0
            ) AS expense_count
        FROM public.expense_categories c
        ORDER BY c.display_order ASC
    ) cat_row;

    -- Recent verified expenses
    SELECT COALESCE(jsonb_agg(exp_row), '[]'::jsonb)
    INTO v_recent_expenses
    FROM (
        SELECT * FROM (
            SELECT
                e.id,
                e.category_id,
                e.category,
                e.amount,
                e.expense_date::text AS expense_date,
                e.description,
                e.description_bn,
                e.vendor_name,
                e.responsible_person,
                e.voucher_number,
                e.receipt_url,
                e.receipt_filename,
                e.status,
                e.created_at
            FROM public.expenses e
            WHERE e.status = 'approved'
            UNION ALL
            SELECT
                se.id,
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
                se.category,
                se.amount,
                se.expense_date::text AS expense_date,
                se.description,
                NULL::text AS description_bn,
                se.vendor_name,
                se.staff_name AS responsible_person,
                se.id AS voucher_number,
                se.receipt_url,
                NULL::text AS receipt_filename,
                'approved'::text AS status,
                se.created_at
            FROM public.staff_expenses se
            WHERE se.status = 'APPROVED'
              AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
        ) all_exp
        ORDER BY created_at DESC
        LIMIT 15
    ) exp_row;

    -- Recent confirmed live donations (isolated from sandbox)
    SELECT COALESCE(jsonb_agg(don_row), '[]'::jsonb)
    INTO v_recent_donations
    FROM (
        SELECT
            d.id,
            d.donor_name,
            CASE
                WHEN d.registration_id IS NOT NULL AND length(d.registration_id) > 6
                THEN substr(d.registration_id, 1, length(d.registration_id) - 4) || '****'
                ELSE d.registration_id
            END AS masked_registration_id,
            d.batch_name,
            d.passing_year,
            d.amount,
            d.purpose,
            d.payment_method,
            d.donation_date::text AS donation_date,
            d.is_anonymous,
            d.created_at
        FROM public.donations d
        WHERE d.payment_status = 'paid'
          AND COALESCE(d.gateway_environment, 'production') = 'production'
        ORDER BY d.amount DESC
        LIMIT 20
    ) don_row;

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
$function$;

CREATE OR REPLACE FUNCTION public.rpc_get_public_reunion_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total_students      INTEGER := 0;
  v_former_students     INTEGER := 0;
  v_current_students    INTEGER := 0;
  v_guardians           INTEGER := 0;
  v_total_registered    INTEGER := 0;
  v_batches_represented INTEGER := 0;
BEGIN
  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(category, ''))) = 'former')::integer,
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(category, ''))) = 'current')::integer,
    COUNT(DISTINCT batch_key)::integer
  INTO
    v_total_students,
    v_former_students,
    v_current_students,
    v_batches_represented
  FROM (
    SELECT
      category,
      COALESCE(
        NULLIF(regexp_replace(upper(trim(COALESCE(passing_year, ''))), '^SSC\s+', ''), ''),
        CASE
          WHEN lower(trim(COALESCE(category, ''))) = 'current'
            THEN NULLIF(upper(trim(COALESCE(current_class, ''))), '')
          ELSE NULL
        END,
        NULLIF(regexp_replace(upper(trim(COALESCE(batch_name, ''))), '^SSC\s+', ''), '')
      ) AS batch_key
    FROM public.registrations_2027
    WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
      AND COALESCE(gateway_environment, 'production') = 'production'
  ) paid_regs;

  SELECT COUNT(*)::integer
  INTO v_guardians
  FROM public.guardian_registrations_2027 g
  WHERE lower(trim(COALESCE(g.payment_status, ''))) = 'paid'
    AND EXISTS (
      SELECT 1
      FROM public.registrations_2027 r
      WHERE r.id = g.student_registration_id
        AND COALESCE(r.gateway_environment, 'production') = 'production'
    );

  v_total_registered := COALESCE(v_total_students, 0) + COALESCE(v_guardians, 0);

  RETURN jsonb_build_object(
    'total_registered', v_total_registered,
    'total_students', COALESCE(v_total_students, 0),
    'former_students', COALESCE(v_former_students, 0),
    'current_students', COALESCE(v_current_students, 0),
    'guardians', COALESCE(v_guardians, 0),
    'batches_represented', COALESCE(v_batches_represented, 0),
    'updated_at', NOW()
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_get_financial_transparency_summary() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_reunion_stats() TO anon, authenticated, service_role;

COMMIT;
