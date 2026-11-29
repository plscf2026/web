-- ============================================================================
-- Migration: Uniform 2% Gateway Charge Across All Online Payments
-- Updates portal_fee_settings to flat 2% (0.02) across every payment method
-- and aligns rpc_get_public_governance_settings() fallback to 2.
-- Preserves all historical registration, donation, and ledger records.
-- ============================================================================

BEGIN;

-- 1. Update portal_fee_settings.gatewayChargePercent = 2 and gatewayChargeRates = 0.02
UPDATE public.system_settings
SET value = jsonb_set(
      jsonb_set(
        COALESCE(value, '{}'::jsonb),
        '{gatewayChargePercent}',
        '2'::jsonb,
        true
      ),
      '{gatewayChargeRates}',
      COALESCE(value->'gatewayChargeRates', '{}'::jsonb) || jsonb_build_object(
        'paystation',  0.02,
        'bkash',       0.02,
        'nagad',       0.02,
        'rocket',      0.02,
        'upay',        0.02,
        'card',        0.02,
        'visa',        0.02,
        'mastercard',  0.02,
        'amex',        0.02,
        'cybersource', 0.02,
        'sslcommerz',  0.02,
        'other',       0.02
      ),
      true
    ),
    updated_at = NOW()
WHERE key = 'portal_fee_settings';

-- 2. Align rpc_get_public_governance_settings() fallback gatewayChargePercent to 2
CREATE OR REPLACE FUNCTION public.rpc_get_public_governance_settings()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
  v_val JSONB;
BEGIN
  SELECT value, updated_at, updated_by
  INTO v_row
  FROM public.system_settings
  WHERE key = 'portal_fee_settings';

  IF NOT FOUND OR v_row.value IS NULL OR jsonb_typeof(v_row.value) <> 'object' THEN
    RAISE EXCEPTION 'portal_fee_settings is unavailable' USING ERRCODE = 'P0002';
  END IF;

  v_val := v_row.value;

  RETURN jsonb_build_object(
    'registrationOpen', COALESCE((v_val->>'registrationOpen')::boolean, false),
    'alumniRegistrationOpen', COALESCE((v_val->>'alumniRegistrationOpen')::boolean, false),
    'currentStudentRegistrationOpen', COALESCE((v_val->>'currentStudentRegistrationOpen')::boolean, false),
    'donationOpen', COALESCE((v_val->>'donationOpen')::boolean, false),
    'formerStudentFee', COALESCE((v_val->>'formerStudentFee')::numeric, 1500),
    'currentStudentFee', COALESCE((v_val->>'currentStudentFee')::numeric, 500),
    'parentFee', COALESCE((v_val->>'parentFee')::numeric, 500),
    'minDonation', GREATEST(COALESCE((v_val->>'minDonation')::numeric, 200), 200),
    'maxDonation', COALESCE((v_val->>'maxDonation')::numeric, 50000),
    'gatewayChargePercent', COALESCE((v_val->>'gatewayChargePercent')::numeric, 2),
    'closedMessageEn', COALESCE(v_val->>'closedMessageEn', 'Online registration is currently closed. If you need special authorization, please contact the Reunion Secretariat.'),
    'closedMessageBn', COALESCE(v_val->>'closedMessageBn', 'অনলাইন রেজিস্ট্রেশন কার্যক্রম বর্তমানে বন্ধ রয়েছে। জরুরি প্রয়োজনে অনুগ্রহ করে পুনর্মিলনী সচিবালয়ে যোগাযোগ করুন।'),
    'donationClosedMessageEn', COALESCE(v_val->>'donationClosedMessageEn', 'Online donations are currently paused by the Reunion Secretariat. Thank you for your continued support.'),
    'donationClosedMessageBn', COALESCE(v_val->>'donationClosedMessageBn', 'অনলাইন অনুদান কার্যক্রম বর্তমানে সাময়িকভাবে বন্ধ রয়েছে। পুনর্মিলনী তহবিলে সহযোগিতার জন্য আন্তরিক ধন্যবাদ।'),
    'closureNotices', v_val->'closureNotices',
    'eventTargetDate', COALESCE(v_val->>'eventTargetDate', '2027-01-29T09:00:00'),
    'simulateEventCompleted', COALESCE((v_val->>'simulateEventCompleted')::boolean, false),
    'hideDonationAmounts', COALESCE((v_val->>'hideDonationAmounts')::boolean, false),
    'homePageSections', v_val->'homePageSections',
    'registrationStatsVisible', COALESCE((v_val->>'registrationStatsVisible')::boolean, true),
    'registrationStatsMode', CASE WHEN lower(trim(COALESCE(v_val->>'registrationStatsMode', ''))) = 'manual' THEN 'manual' ELSE 'automatic' END,
    'registrationStatsFilters', v_val->'registrationStatsFilters',
    'manualRegistrationStats', v_val->'manualRegistrationStats',
    'startDate', COALESCE(v_val->>'startDate', '2026-01-01'),
    'endDate', COALESCE(v_val->>'endDate', '2027-01-20'),
    'lateFeeEnabled', COALESCE((v_val->>'lateFeeEnabled')::boolean, false),
    'lateFeeAmount', COALESCE((v_val->>'lateFeeAmount')::numeric, 300),
    'updatedAt', v_row.updated_at,
    'updatedBy', v_row.updated_by
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_get_public_governance_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_governance_settings() TO anon, authenticated, service_role;

COMMIT;
