-- ============================================================================
-- Rollback: 20270519000000_rollback.sql
-- Purpose:
--   Safely revert all schema, trigger, registry, and RPC changes introduced by
--   20270519000000_global_five_digit_card_serial_system.sql without touching
--   any canonical registrations, guardian passes, guest cards, payments, or tokens.
-- ============================================================================

BEGIN;

-- 1. Drop triggers
DROP TRIGGER IF EXISTS trg_registrations_2027_card_serial ON public.registrations_2027;
DROP TRIGGER IF EXISTS trg_registrations_2027_sync_id_cards_serial ON public.registrations_2027;
DROP TRIGGER IF EXISTS trg_guardian_registrations_2027_card_serial ON public.guardian_registrations_2027;
DROP TRIGGER IF EXISTS trg_guest_cards_card_serial ON public.guest_cards;
DROP TRIGGER IF EXISTS trg_registrations_2027_serial_delete ON public.registrations_2027;
DROP TRIGGER IF EXISTS trg_guardian_registrations_2027_serial_delete ON public.guardian_registrations_2027;
DROP TRIGGER IF EXISTS trg_guest_cards_serial_delete ON public.guest_cards;

-- 2. Drop trigger & allocation functions
DROP FUNCTION IF EXISTS public.trg_assign_and_protect_registration_card_serial();
DROP FUNCTION IF EXISTS public.trg_sync_student_id_cards_serial();
DROP FUNCTION IF EXISTS public.trg_assign_and_protect_guardian_card_serial();
DROP FUNCTION IF EXISTS public.trg_assign_and_protect_guest_card_serial();
DROP FUNCTION IF EXISTS public.trg_mark_deleted_card_serial_cancelled();
DROP FUNCTION IF EXISTS public.fn_allocate_global_card_serial(TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.format_card_serial_number(INTEGER);

-- 3. Drop indexes & additive serial columns (canonical IDs and tokens untouched)
DROP INDEX IF EXISTS public.uq_registrations_2027_card_serial;
DROP INDEX IF EXISTS public.uq_registrations_2027_guardian_card_serial;
ALTER TABLE public.registrations_2027
  DROP CONSTRAINT IF EXISTS chk_registrations_2027_card_serial_range,
  DROP CONSTRAINT IF EXISTS chk_registrations_2027_guardian_card_serial_range,
  DROP COLUMN IF EXISTS card_serial_number,
  DROP COLUMN IF EXISTS guardian_card_serial_number;

DROP INDEX IF EXISTS public.uq_guardian_registrations_2027_card_serial;
ALTER TABLE public.guardian_registrations_2027
  DROP CONSTRAINT IF EXISTS chk_guardian_registrations_2027_card_serial_range,
  DROP COLUMN IF EXISTS card_serial_number;

DROP INDEX IF EXISTS public.uq_guest_cards_card_serial;
ALTER TABLE public.guest_cards
  DROP CONSTRAINT IF EXISTS chk_guest_cards_card_serial_range,
  DROP COLUMN IF EXISTS card_serial_number;

DO $$
BEGIN
  IF to_regclass('public.student_id_cards') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.uq_student_id_cards_card_serial;
    ALTER TABLE public.student_id_cards
      DROP COLUMN IF EXISTS card_serial_number,
      DROP COLUMN IF EXISTS guardian_card_serial_number;
  END IF;
END $$;

-- 4. Drop central registry and counter tables
DROP TABLE IF EXISTS public.card_serial_registry;
DROP TABLE IF EXISTS public.card_serial_counter;

-- NOTE: Re-apply 20270417000000_id_card_fields_in_lookup_rpc.sql and
-- 20270507000000_include_last_class_in_verify_qr.sql if you want the exact
-- pre-migration RPC definitions without card_serial_number fields.

NOTIFY pgrst, 'reload schema';

COMMIT;

