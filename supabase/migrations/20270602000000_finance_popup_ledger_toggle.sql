-- ============================================================================
-- Migration: 20270602000000_finance_popup_ledger_toggle.sql
-- Purpose:
--   Separate Super Admin visibility control for:
--     1. Approved Individual Expense Ledger on Homepage (`transactionHistory`)
--     2. Popup Approved Individual Expense Ledger (`popupTransactionHistory`)
--   so each can be enabled/disabled independently in `rpc_finance_public_transparency`.
-- ============================================================================

BEGIN;

ALTER TABLE public.finance_publication_settings
  ALTER COLUMN visibility_toggles SET DEFAULT '{
    "registrationCollection": true,
    "donationCollection": true,
    "bankSettlement": true,
    "totalExpenses": true,
    "availableBankBalance": true,
    "categoryCards": true,
    "charts": true,
    "transactionHistory": true,
    "popupTransactionHistory": true,
    "receiptPreviews": false,
    "responsiblePersonNames": false,
    "lastUpdatedDate": true
  }'::jsonb;

UPDATE public.finance_publication_settings
SET visibility_toggles = jsonb_set(
  COALESCE(visibility_toggles, '{}'::jsonb),
  '{popupTransactionHistory}',
  'true'::jsonb,
  true
)
WHERE NOT (COALESCE(visibility_toggles, '{}'::jsonb) ? 'popupTransactionHistory');

CREATE OR REPLACE FUNCTION public.rpc_finance_public_transparency(
  p_category_id UUID DEFAULT NULL,
  p_subcategory_id UUID DEFAULT NULL,
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 10,
  p_preview BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_pub RECORD;
  v_layout RECORD;
  v_metrics JSONB;
  v_toggles JSONB;
  v_now_dhaka TIMESTAMP;
  v_start_dhaka TIMESTAMP;
  v_end_dhaka TIMESTAMP;
  v_is_live BOOLEAN := false;
  v_is_preview BOOLEAN := false;
  v_categories JSONB;
  v_transactions JSONB;
  v_tx_total BIGINT := 0;
  v_page INTEGER := GREATEST(1, COALESCE(p_page, 1));
  v_size INTEGER := LEAST(40, GREATEST(5, COALESCE(p_page_size, 10)));
  v_offset INTEGER := (v_page - 1) * v_size;
  v_mode TEXT;
  v_ledger_visible BOOLEAN := true;
BEGIN
  IF p_preview IS TRUE THEN
    IF NOT public.finance_is_super_admin() THEN
      RAISE EXCEPTION 'Preview mode requires Super Admin authorization.' USING ERRCODE = '42501';
    END IF;
    v_is_preview := true;
  END IF;

  SELECT * INTO v_pub FROM public.finance_publication_settings WHERE id = 'default';
  SELECT * INTO v_layout FROM public.finance_homepage_layouts WHERE id = 'default';
  v_toggles := COALESCE(v_pub.visibility_toggles, '{}'::jsonb);

  -- Evaluate Asia/Dhaka schedule window
  v_now_dhaka := (NOW() AT TIME ZONE 'Asia/Dhaka')::timestamp;
  IF NULLIF(trim(COALESCE(v_pub.publish_start_at_dhaka, '')), '') IS NOT NULL THEN
    BEGIN
      v_start_dhaka := replace(trim(v_pub.publish_start_at_dhaka), 'T', ' ')::timestamp;
    EXCEPTION WHEN OTHERS THEN
      v_start_dhaka := NULL;
    END;
  END IF;
  IF NULLIF(trim(COALESCE(v_pub.unpublish_at_dhaka, '')), '') IS NOT NULL THEN
    BEGIN
      v_end_dhaka := replace(trim(v_pub.unpublish_at_dhaka), 'T', ' ')::timestamp;
    EXCEPTION WHEN OTHERS THEN
      v_end_dhaka := NULL;
    END;
  END IF;

  v_is_live :=
    COALESCE(v_pub.is_enabled, false) = true
    AND COALESCE(v_pub.is_published, false) = true
    AND (v_start_dhaka IS NULL OR v_now_dhaka >= v_start_dhaka)
    AND (v_end_dhaka IS NULL OR v_now_dhaka <= v_end_dhaka);

  IF NOT v_is_live AND NOT v_is_preview THEN
    RETURN jsonb_build_object(
      'visible', false,
      'homepagePosition', COALESCE(v_pub.homepage_position, 'REPLACE_FINANCIALS_SLOT')
    );
  END IF;

  v_metrics := public.fn_finance_compute_metrics();
  v_mode := COALESCE(v_metrics->>'operatingMode', 'HYBRID');

  -- Public category cards (only ACTIVE + homepage_visible, zero private info)
  SELECT COALESCE(jsonb_agg(cat_row ORDER BY (cat_row->>'sortOrder')::int), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'nameEn', c.name_en,
      'nameBn', c.name_bn,
      'icon', c.icon,
      'color', c.color,
      'sortOrder', c.sort_order,
      'totalSpent', (
        CASE v_mode
          WHEN 'AUTO_SYNC' THEN COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0)
          WHEN 'MANUAL_ADJUSTMENT' THEN (
            COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION'), 0)
            - COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION'), 0)
          )
          ELSE (
            COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0)
            + COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION'), 0)
            - COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION'), 0)
          )
        END
      ),
      'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED' AND e.public_visibility = true), 0),
      'subcategories', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', s.id,
          'nameEn', s.name_en,
          'nameBn', s.name_bn,
          'sortOrder', s.sort_order,
          'totalSpent', COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED'), 0),
          'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED' AND e.public_visibility = true), 0)
        ) ORDER BY s.sort_order ASC)
        FROM public.finance_expense_subcategories s
        WHERE s.category_id = c.id AND s.status = 'ACTIVE' AND s.homepage_visible = true
      ), '[]'::jsonb)
    ) AS cat_row
    FROM public.finance_expense_categories c
    WHERE c.status = 'ACTIVE' AND c.homepage_visible = true
  ) cats;

  -- Check homepage ledger toggle vs popup ledger toggle independently
  IF p_category_id IS NOT NULL OR p_subcategory_id IS NOT NULL THEN
    v_ledger_visible := COALESCE((v_toggles->>'popupTransactionHistory')::boolean, true);
  ELSE
    v_ledger_visible := COALESCE((v_toggles->>'transactionHistory')::boolean, true);
  END IF;

  -- Approved & explicitly public transactions ONLY (no mobile numbers, no private bucket paths)
  IF v_ledger_visible THEN
    SELECT COUNT(*) INTO v_tx_total
    FROM public.finance_expenses e
    WHERE e.status = 'APPROVED'
      AND e.public_visibility = true
      AND (p_category_id IS NULL OR e.category_id = p_category_id)
      AND (p_subcategory_id IS NULL OR e.subcategory_id = p_subcategory_id);

    SELECT COALESCE(jsonb_agg(row_to_json(tx)), '[]'::jsonb)
    INTO v_transactions
    FROM (
      SELECT
        e.id,
        e.expense_code,
        e.category_id,
        c.name_en AS category_name_en,
        c.name_bn AS category_name_bn,
        e.subcategory_id,
        s.name_en AS subcategory_name_en,
        s.name_bn AS subcategory_name_bn,
        e.title,
        e.title_bn,
        e.description,
        e.description_bn,
        e.amount,
        e.expense_date,
        CASE WHEN COALESCE((v_toggles->>'responsiblePersonNames')::boolean, false) AND e.show_responsible_person THEN e.responsible_name ELSE NULL END AS responsible_name,
        CASE WHEN e.show_vendor THEN e.vendor_name ELSE NULL END AS vendor_name,
        e.receipt_missing,
        CASE WHEN COALESCE((v_toggles->>'receiptPreviews')::boolean, false) THEN (
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', d.id,
            'documentCode', d.document_code,
            'documentType', d.document_type,
            'fileFormat', d.file_format,
            'publicVisibility', d.public_visibility
          ) ORDER BY d.uploaded_at ASC), '[]'::jsonb)
          FROM public.finance_expense_documents d
          WHERE d.expense_id = e.id
            AND d.is_current = true
            AND d.public_visibility IN ('PUBLIC', 'APPROVED_PUBLIC_PREVIEW')
        ) ELSE '[]'::jsonb END AS approved_documents
      FROM public.finance_expenses e
      JOIN public.finance_expense_categories c ON c.id = e.category_id
      LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
      WHERE e.status = 'APPROVED'
        AND e.public_visibility = true
        AND (p_category_id IS NULL OR e.category_id = p_category_id)
        AND (p_subcategory_id IS NULL OR e.subcategory_id = p_subcategory_id)
      ORDER BY e.expense_date DESC, e.created_at DESC
      LIMIT v_size OFFSET v_offset
    ) tx;
  ELSE
    v_transactions := '[]'::jsonb;
  END IF;

  RETURN jsonb_build_object(
    'visible', true,
    'isPreview', v_is_preview,
    'homepagePosition', COALESCE(v_pub.homepage_position, 'REPLACE_FINANCIALS_SLOT'),
    'visibilityToggles', v_toggles,
    'layout', to_jsonb(v_layout),
    'kpis', jsonb_build_object(
      'registrationCollection', CASE WHEN COALESCE((v_toggles->>'registrationCollection')::boolean, true) THEN (v_metrics->>'totalRegistrationCollection')::numeric ELSE NULL END,
      'donationCollection', CASE WHEN COALESCE((v_toggles->>'donationCollection')::boolean, true) THEN (v_metrics->>'totalDonationCollection')::numeric ELSE NULL END,
      'bankSettlement', CASE WHEN COALESCE((v_toggles->>'bankSettlement')::boolean, true) THEN (v_metrics->>'totalBankSettlement')::numeric ELSE NULL END,
      'totalExpenses', CASE WHEN COALESCE((v_toggles->>'totalExpenses')::boolean, true) THEN (v_metrics->>'totalApprovedExpenses')::numeric ELSE NULL END,
      'availableBankBalance', CASE WHEN COALESCE((v_toggles->>'availableBankBalance')::boolean, true) THEN (v_metrics->>'availableBankBalance')::numeric ELSE NULL END,
      'lastUpdatedAt', CASE WHEN COALESCE((v_toggles->>'lastUpdatedDate')::boolean, true) THEN COALESCE(v_pub.published_at, v_pub.updated_at, NOW()) ELSE NULL END
    ),
    'categories', CASE WHEN COALESCE((v_toggles->>'categoryCards')::boolean, true) THEN v_categories ELSE '[]'::jsonb END,
    'transactions', v_transactions,
    'transactionsTotal', v_tx_total,
    'page', v_page,
    'pageSize', v_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_public_transparency(UUID, UUID, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_finance_public_transparency(UUID, UUID, INTEGER, INTEGER, BOOLEAN) TO anon, authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
