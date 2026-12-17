-- ============================================================================
-- Migration: 20270519000000_global_five_digit_card_serial_system.sql
-- Purpose:
--   Implement a centralized, permanent, transaction-safe global five-digit
--   Card Serial Number system (00450 .. 99999) across all four card
--   categories (Current Student, Former Student / Alumni, Guardian, Guest)
--   without altering existing primary keys, canonical IDs, qr_tokens, or
--   QR verification payloads.
--
-- Non-Destructive / Backward-Compatible Guarantees:
--   1. Zero changes to registrations_2027.id / qr_token,
--      guardian_registrations_2027.id / registration_id / qr_token,
--      guest_cards.id / reg_number / token / qr_payload.
--   2. Additive INTEGER columns card_serial_number & guardian_card_serial_number.
--   3. Transaction-safe counter (card_serial_counter) with row lock (FOR UPDATE)
--      so failed transactions roll back cleanly without creating avoidable gaps,
--      and committed serials are never recycled or overwritten.
--   4. Explicit exhaustion guard at 99999 ('CARD_SERIAL_EXHAUSTED').
--   5. Deterministic chronological backfill starting at 450 (00450) across all
--      four categories with legacy-guardian deduplication.
--   6. Security: No unauthenticated lookup using predictable card_serial_number.
--      Serial fallback in rpc_verify_student_qr requires verified Staff/Admin
--      or service_role; rpc_lookup_ticket returns card_serial_number only for
--      existing canonical ID / QR token / mobile lookups.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. CENTRALIZED COUNTER & ALLOCATION REGISTRY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.card_serial_counter (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  next_serial  INTEGER NOT NULL CHECK (next_serial >= 450 AND next_serial <= 100000),
  max_serial   INTEGER NOT NULL DEFAULT 99999 CHECK (max_serial = 99999),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.card_serial_counter (id, next_serial, max_serial, updated_at)
VALUES (1, 450, 99999, NOW())
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.card_serial_registry (
  serial_number     INTEGER PRIMARY KEY CHECK (serial_number >= 450 AND serial_number <= 99999),
  serial_formatted  TEXT NOT NULL UNIQUE,
  card_category     TEXT NOT NULL CHECK (card_category IN ('current', 'former', 'guardian', 'guest')),
  source_table      TEXT NOT NULL CHECK (
    source_table IN (
      'registrations_2027',
      'registrations_2027_legacy_guardian',
      'guardian_registrations_2027',
      'guest_cards'
    )
  ),
  source_record_id  TEXT NOT NULL,
  canonical_id      TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED')),
  assigned_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_card_serial_registry_source UNIQUE (source_table, source_record_id)
);

CREATE INDEX IF NOT EXISTS idx_card_serial_registry_category
  ON public.card_serial_registry (card_category, serial_number);

CREATE INDEX IF NOT EXISTS idx_card_serial_registry_canonical
  ON public.card_serial_registry (upper(canonical_id));

-- Lock down registry & counter with RLS (Admin read-only, system/RPC writes only)
ALTER TABLE public.card_serial_counter ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_serial_registry ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.card_serial_counter FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.card_serial_counter TO service_role;

REVOKE ALL ON TABLE public.card_serial_registry FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.card_serial_registry TO authenticated, service_role;

DROP POLICY IF EXISTS "card_serial_counter_service_all" ON public.card_serial_counter;
CREATE POLICY "card_serial_counter_service_all"
  ON public.card_serial_counter
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "card_serial_registry_service_all" ON public.card_serial_registry;
CREATE POLICY "card_serial_registry_service_all"
  ON public.card_serial_registry
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "card_serial_registry_admin_select" ON public.card_serial_registry;
CREATE POLICY "card_serial_registry_admin_select"
  ON public.card_serial_registry
  FOR SELECT
  TO authenticated
  USING (public.current_admin_role() IS NOT NULL);

-- ----------------------------------------------------------------------------
-- 2. ADDITIVE COLUMNS & UNIQUENESS CONSTRAINTS ON EXISTING TABLES
-- ----------------------------------------------------------------------------
ALTER TABLE public.registrations_2027
  ADD COLUMN IF NOT EXISTS card_serial_number INTEGER,
  ADD COLUMN IF NOT EXISTS guardian_card_serial_number INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_2027_card_serial_range'
  ) THEN
    ALTER TABLE public.registrations_2027
      ADD CONSTRAINT chk_registrations_2027_card_serial_range
      CHECK (card_serial_number IS NULL OR (card_serial_number >= 450 AND card_serial_number <= 99999));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_registrations_2027_guardian_card_serial_range'
  ) THEN
    ALTER TABLE public.registrations_2027
      ADD CONSTRAINT chk_registrations_2027_guardian_card_serial_range
      CHECK (guardian_card_serial_number IS NULL OR (guardian_card_serial_number >= 450 AND guardian_card_serial_number <= 99999));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_registrations_2027_card_serial
  ON public.registrations_2027 (card_serial_number)
  WHERE card_serial_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_registrations_2027_guardian_card_serial
  ON public.registrations_2027 (guardian_card_serial_number)
  WHERE guardian_card_serial_number IS NOT NULL;

ALTER TABLE public.guardian_registrations_2027
  ADD COLUMN IF NOT EXISTS card_serial_number INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_guardian_registrations_2027_card_serial_range'
  ) THEN
    ALTER TABLE public.guardian_registrations_2027
      ADD CONSTRAINT chk_guardian_registrations_2027_card_serial_range
      CHECK (card_serial_number IS NULL OR (card_serial_number >= 450 AND card_serial_number <= 99999));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_guardian_registrations_2027_card_serial
  ON public.guardian_registrations_2027 (card_serial_number)
  WHERE card_serial_number IS NOT NULL;

ALTER TABLE public.guest_cards
  ADD COLUMN IF NOT EXISTS card_serial_number INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_guest_cards_card_serial_range'
  ) THEN
    ALTER TABLE public.guest_cards
      ADD CONSTRAINT chk_guest_cards_card_serial_range
      CHECK (card_serial_number IS NULL OR (card_serial_number >= 450 AND card_serial_number <= 99999));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_guest_cards_card_serial
  ON public.guest_cards (card_serial_number)
  WHERE card_serial_number IS NOT NULL;

DO $$
BEGIN
  IF to_regclass('public.student_id_cards') IS NOT NULL THEN
    ALTER TABLE public.student_id_cards
      ADD COLUMN IF NOT EXISTS card_serial_number INTEGER,
      ADD COLUMN IF NOT EXISTS guardian_card_serial_number INTEGER;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_student_id_cards_card_serial
      ON public.student_id_cards (card_serial_number)
      WHERE card_serial_number IS NOT NULL;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. ATOMIC GLOBAL ALLOCATION FUNCTION & FORMATTING HELPER
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.format_card_serial_number(p_serial INTEGER)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_serial IS NULL OR p_serial < 450 OR p_serial > 99999 THEN NULL
    ELSE LPAD(p_serial::TEXT, 5, '0')
  END;
$$;

CREATE OR REPLACE FUNCTION public.fn_allocate_global_card_serial(
  p_card_category    TEXT,
  p_source_table     TEXT,
  p_source_record_id TEXT,
  p_canonical_id     TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_serial INTEGER;
  v_next_serial     INTEGER;
  v_max_serial      INTEGER;
  v_norm_category   TEXT;
BEGIN
  IF trim(COALESCE(p_source_record_id, '')) = '' THEN
    RAISE EXCEPTION 'INVALID_SERIAL_TARGET: source_record_id is required';
  END IF;

  -- Idempotency check: if already allocated in registry, always return permanent serial
  SELECT serial_number
  INTO v_existing_serial
  FROM public.card_serial_registry
  WHERE source_table = p_source_table
    AND source_record_id = p_source_record_id;

  IF FOUND THEN
    RETURN v_existing_serial;
  END IF;

  v_norm_category := CASE
    WHEN lower(COALESCE(p_card_category, '')) IN ('former', 'alumni') THEN 'former'
    WHEN lower(COALESCE(p_card_category, '')) IN ('guardian', 'parent') THEN 'guardian'
    WHEN lower(COALESCE(p_card_category, '')) = 'guest' THEN 'guest'
    ELSE 'current'
  END;

  -- Serialize allocations across concurrent transactions using row lock
  SELECT next_serial, max_serial
  INTO v_next_serial, v_max_serial
  FROM public.card_serial_counter
  WHERE id = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.card_serial_counter (id, next_serial, max_serial, updated_at)
    VALUES (1, 450, 99999, NOW())
    ON CONFLICT (id) DO NOTHING;

    SELECT next_serial, max_serial
    INTO v_next_serial, v_max_serial
    FROM public.card_serial_counter
    WHERE id = 1
    FOR UPDATE;
  END IF;

  -- Ensure we advance past any pre-existing registry entries without recycling
  WHILE v_next_serial <= v_max_serial AND EXISTS (
    SELECT 1 FROM public.card_serial_registry WHERE serial_number = v_next_serial
  ) LOOP
    v_next_serial := v_next_serial + 1;
  END LOOP;

  IF v_next_serial > v_max_serial THEN
    RAISE EXCEPTION 'CARD_SERIAL_EXHAUSTED: Five-digit global card serial limit (%) reached. Cannot allocate above 99999.', v_max_serial;
  END IF;

  INSERT INTO public.card_serial_registry (
    serial_number,
    serial_formatted,
    card_category,
    source_table,
    source_record_id,
    canonical_id,
    status,
    assigned_at,
    updated_at
  ) VALUES (
    v_next_serial,
    LPAD(v_next_serial::TEXT, 5, '0'),
    v_norm_category,
    p_source_table,
    p_source_record_id,
    COALESCE(NULLIF(trim(p_canonical_id), ''), p_source_record_id),
    'ACTIVE',
    NOW(),
    NOW()
  );

  UPDATE public.card_serial_counter
  SET next_serial = v_next_serial + 1,
      updated_at  = NOW()
  WHERE id = 1;

  RETURN v_next_serial;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_allocate_global_card_serial(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_allocate_global_card_serial(TEXT, TEXT, TEXT, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. AUTOMATIC ALLOCATION & IMMUTABILITY TRIGGERS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_assign_and_protect_registration_card_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_independent_guardian BOOLEAN := false;
  v_indep_guard_serial       INTEGER;
BEGIN
  -- Protect permanently assigned serials from overwriting or removal
  IF TG_OP = 'UPDATE' THEN
    IF OLD.card_serial_number IS NOT NULL THEN
      IF NEW.card_serial_number IS NULL THEN
        NEW.card_serial_number := OLD.card_serial_number;
      ELSIF NEW.card_serial_number IS DISTINCT FROM OLD.card_serial_number THEN
        RAISE EXCEPTION 'IMMUTABLE_CARD_SERIAL: Registration % card_serial_number (%) cannot be modified.', OLD.id, LPAD(OLD.card_serial_number::TEXT, 5, '0');
      END IF;
    END IF;

    IF OLD.guardian_card_serial_number IS NOT NULL THEN
      IF NEW.guardian_card_serial_number IS NULL THEN
        NEW.guardian_card_serial_number := OLD.guardian_card_serial_number;
      ELSIF NEW.guardian_card_serial_number IS DISTINCT FROM OLD.guardian_card_serial_number THEN
        RAISE EXCEPTION 'IMMUTABLE_CARD_SERIAL: Registration % guardian_card_serial_number (%) cannot be modified.', OLD.id, LPAD(OLD.guardian_card_serial_number::TEXT, 5, '0');
      END IF;
    END IF;
  END IF;

  -- Allocate student / alumni serial upon paid + approved eligibility
  IF NEW.card_serial_number IS NULL
     AND NEW.payment_status = 'paid'
     AND COALESCE(NEW.registration_approval_status, 'approved') = 'approved'
  THEN
    NEW.card_serial_number := public.fn_allocate_global_card_serial(
      CASE WHEN lower(COALESCE(NEW.category, 'current')) IN ('former', 'alumni') THEN 'former' ELSE 'current' END,
      'registrations_2027',
      NEW.id,
      NEW.id
    );
  END IF;

  -- Legacy guardian deduplication + allocation if has_parent = true
  IF NEW.guardian_card_serial_number IS NULL
     AND COALESCE(NEW.has_parent, false) IS TRUE
     AND NEW.payment_status = 'paid'
     AND COALESCE(NEW.registration_approval_status, 'approved') = 'approved'
  THEN
    SELECT g.card_serial_number
    INTO v_indep_guard_serial
    FROM public.guardian_registrations_2027 g
    WHERE g.student_registration_id = NEW.id
      AND g.payment_status = 'paid'
    ORDER BY g.registered_at ASC NULLS LAST, g.id ASC
    LIMIT 1;

    v_has_independent_guardian := FOUND;

    IF v_has_independent_guardian THEN
      IF v_indep_guard_serial IS NOT NULL THEN
        NEW.guardian_card_serial_number := v_indep_guard_serial;
      END IF;
    ELSE
      NEW.guardian_card_serial_number := public.fn_allocate_global_card_serial(
        'guardian',
        'registrations_2027_legacy_guardian',
        NEW.id,
        'PAR-' || NEW.id
      );
    END IF;
  END IF;

  -- Mark registry status CANCELLED (never recycle) if rejected after issuance
  IF TG_OP = 'UPDATE' AND COALESCE(NEW.registration_approval_status, 'approved') = 'rejected' THEN
    UPDATE public.card_serial_registry
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE source_record_id = NEW.id
      AND source_table IN ('registrations_2027', 'registrations_2027_legacy_guardian')
      AND status <> 'CANCELLED';
  ELSIF TG_OP = 'UPDATE' AND COALESCE(NEW.registration_approval_status, 'approved') = 'approved' AND NEW.payment_status = 'paid' THEN
    UPDATE public.card_serial_registry
    SET status = 'ACTIVE', updated_at = NOW()
    WHERE source_record_id = NEW.id
      AND source_table IN ('registrations_2027', 'registrations_2027_legacy_guardian')
      AND status <> 'ACTIVE';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrations_2027_card_serial ON public.registrations_2027;
CREATE TRIGGER trg_registrations_2027_card_serial
  BEFORE INSERT OR UPDATE ON public.registrations_2027
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_assign_and_protect_registration_card_serial();

-- Keep cached student_id_cards serial columns synchronized if table exists
CREATE OR REPLACE FUNCTION public.trg_sync_student_id_cards_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF to_regclass('public.student_id_cards') IS NOT NULL
     AND (NEW.card_serial_number IS NOT NULL OR NEW.guardian_card_serial_number IS NOT NULL)
  THEN
    UPDATE public.student_id_cards
    SET card_serial_number = COALESCE(card_serial_number, NEW.card_serial_number),
        guardian_card_serial_number = COALESCE(guardian_card_serial_number, NEW.guardian_card_serial_number)
    WHERE registration_id = NEW.id
      AND (card_serial_number IS DISTINCT FROM COALESCE(card_serial_number, NEW.card_serial_number)
           OR guardian_card_serial_number IS DISTINCT FROM COALESCE(guardian_card_serial_number, NEW.guardian_card_serial_number));
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrations_2027_sync_id_cards_serial ON public.registrations_2027;
CREATE TRIGGER trg_registrations_2027_sync_id_cards_serial
  AFTER INSERT OR UPDATE OF card_serial_number, guardian_card_serial_number
  ON public.registrations_2027
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_sync_student_id_cards_serial();

CREATE OR REPLACE FUNCTION public.trg_assign_and_protect_guardian_card_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_legacy_serial INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.card_serial_number IS NOT NULL THEN
    IF NEW.card_serial_number IS NULL THEN
      NEW.card_serial_number := OLD.card_serial_number;
    ELSIF NEW.card_serial_number IS DISTINCT FROM OLD.card_serial_number THEN
      RAISE EXCEPTION 'IMMUTABLE_CARD_SERIAL: Guardian % card_serial_number (%) cannot be modified.', OLD.id, LPAD(OLD.card_serial_number::TEXT, 5, '0');
    END IF;
  END IF;

  IF NEW.card_serial_number IS NULL
     AND NEW.payment_status = 'paid'
     AND COALESCE(NEW.registration_approval_status, 'approved') = 'approved'
  THEN
    -- Deduplicate if student already held an issued legacy guardian serial
    SELECT guardian_card_serial_number
    INTO v_legacy_serial
    FROM public.registrations_2027
    WHERE id = NEW.student_registration_id
      AND guardian_card_serial_number IS NOT NULL;

    IF FOUND AND v_legacy_serial IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.guardian_registrations_2027 g2
         WHERE g2.card_serial_number = v_legacy_serial AND g2.id <> NEW.id
       )
    THEN
      NEW.card_serial_number := v_legacy_serial;
    ELSE
      NEW.card_serial_number := public.fn_allocate_global_card_serial(
        'guardian',
        'guardian_registrations_2027',
        NEW.id,
        COALESCE(NEW.registration_id, NEW.id)
      );
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND COALESCE(NEW.registration_approval_status, 'approved') = 'rejected' THEN
    UPDATE public.card_serial_registry
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE source_record_id = NEW.id
      AND source_table = 'guardian_registrations_2027'
      AND status <> 'CANCELLED';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guardian_registrations_2027_card_serial ON public.guardian_registrations_2027;
CREATE TRIGGER trg_guardian_registrations_2027_card_serial
  BEFORE INSERT OR UPDATE ON public.guardian_registrations_2027
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_assign_and_protect_guardian_card_serial();

CREATE OR REPLACE FUNCTION public.trg_assign_and_protect_guest_card_serial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.card_serial_number IS NOT NULL THEN
    IF NEW.card_serial_number IS NULL THEN
      NEW.card_serial_number := OLD.card_serial_number;
    ELSIF NEW.card_serial_number IS DISTINCT FROM OLD.card_serial_number THEN
      RAISE EXCEPTION 'IMMUTABLE_CARD_SERIAL: Guest card % card_serial_number (%) cannot be modified.', OLD.id, LPAD(OLD.card_serial_number::TEXT, 5, '0');
    END IF;
  END IF;

  IF NEW.card_serial_number IS NULL THEN
    NEW.card_serial_number := public.fn_allocate_global_card_serial(
      'guest',
      'guest_cards',
      NEW.id,
      NEW.id
    );
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status = 'REVOKED' THEN
    UPDATE public.card_serial_registry
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE source_record_id = NEW.id
      AND source_table = 'guest_cards'
      AND status <> 'CANCELLED';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guest_cards_card_serial ON public.guest_cards;
CREATE TRIGGER trg_guest_cards_card_serial
  BEFORE INSERT OR UPDATE ON public.guest_cards
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_assign_and_protect_guest_card_serial();

-- Mark deleted card serials CANCELLED in registry (never recycle)
CREATE OR REPLACE FUNCTION public.trg_mark_deleted_card_serial_cancelled()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'registrations_2027' THEN
    UPDATE public.card_serial_registry
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE source_record_id = OLD.id
      AND source_table IN ('registrations_2027', 'registrations_2027_legacy_guardian');
  ELSIF TG_TABLE_NAME = 'guardian_registrations_2027' THEN
    UPDATE public.card_serial_registry
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE source_record_id = OLD.id
      AND source_table = 'guardian_registrations_2027';
  ELSIF TG_TABLE_NAME = 'guest_cards' THEN
    UPDATE public.card_serial_registry
    SET status = 'CANCELLED', updated_at = NOW()
    WHERE source_record_id = OLD.id
      AND source_table = 'guest_cards';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrations_2027_serial_delete ON public.registrations_2027;
CREATE TRIGGER trg_registrations_2027_serial_delete
  AFTER DELETE ON public.registrations_2027
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_mark_deleted_card_serial_cancelled();

DROP TRIGGER IF EXISTS trg_guardian_registrations_2027_serial_delete ON public.guardian_registrations_2027;
CREATE TRIGGER trg_guardian_registrations_2027_serial_delete
  AFTER DELETE ON public.guardian_registrations_2027
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_mark_deleted_card_serial_cancelled();

DROP TRIGGER IF EXISTS trg_guest_cards_serial_delete ON public.guest_cards;
CREATE TRIGGER trg_guest_cards_serial_delete
  AFTER DELETE ON public.guest_cards
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_mark_deleted_card_serial_cancelled();

-- ----------------------------------------------------------------------------
-- 5. SAFE CHRONOLOGICAL BACKFILL ACROSS ALL 4 CATEGORIES (IDEMPOTENT)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_rec    RECORD;
  v_serial INTEGER;
BEGIN
  -- Acquire SHARE ROW EXCLUSIVE locks to serialize against concurrent inserts/callbacks
  LOCK TABLE public.registrations_2027 IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.guardian_registrations_2027 IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.guest_cards IN SHARE ROW EXCLUSIVE MODE;

  FOR v_rec IN
    SELECT * FROM (
      -- 1. Current & Former Students
      SELECT
        CASE WHEN lower(COALESCE(r.category, 'current')) IN ('former', 'alumni') THEN 'former' ELSE 'current' END AS card_category,
        'registrations_2027'::TEXT AS source_table,
        r.id AS source_record_id,
        r.id AS canonical_id,
        COALESCE(r.registered_at, r.approved_at, NOW()) AS sort_ts,
        1 AS tie_rank
      FROM public.registrations_2027 r
      WHERE r.payment_status = 'paid'
        AND COALESCE(r.registration_approval_status, 'approved') = 'approved'
        AND r.card_serial_number IS NULL

      UNION ALL

      -- 2. Independent Guardian Registrations
      SELECT
        'guardian'::TEXT AS card_category,
        'guardian_registrations_2027'::TEXT AS source_table,
        g.id AS source_record_id,
        COALESCE(g.registration_id, g.id) AS canonical_id,
        COALESCE(g.registered_at, g.created_at, g.updated_at, NOW()) AS sort_ts,
        2 AS tie_rank
      FROM public.guardian_registrations_2027 g
      WHERE g.payment_status = 'paid'
        AND COALESCE(g.registration_approval_status, 'approved') = 'approved'
        AND g.card_serial_number IS NULL

      UNION ALL

      -- 3. Legacy Guardian Passes (deduplicated against independent guardian rows)
      SELECT
        'guardian'::TEXT AS card_category,
        'registrations_2027_legacy_guardian'::TEXT AS source_table,
        r.id AS source_record_id,
        ('PAR-' || r.id) AS canonical_id,
        COALESCE(r.registered_at, r.approved_at, NOW()) AS sort_ts,
        3 AS tie_rank
      FROM public.registrations_2027 r
      WHERE COALESCE(r.has_parent, false) IS TRUE
        AND r.payment_status = 'paid'
        AND COALESCE(r.registration_approval_status, 'approved') = 'approved'
        AND r.guardian_card_serial_number IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.guardian_registrations_2027 g
          WHERE g.student_registration_id = r.id
            AND g.payment_status = 'paid'
        )

      UNION ALL

      -- 4. Guest Passes
      SELECT
        'guest'::TEXT AS card_category,
        'guest_cards'::TEXT AS source_table,
        gc.id AS source_record_id,
        gc.id AS canonical_id,
        COALESCE(gc.created_at, gc.generation_date, gc.updated_at, NOW()) AS sort_ts,
        4 AS tie_rank
      FROM public.guest_cards gc
      WHERE gc.card_serial_number IS NULL
    ) queue
    ORDER BY queue.sort_ts ASC, queue.tie_rank ASC, queue.source_record_id ASC
  LOOP
    v_serial := public.fn_allocate_global_card_serial(
      v_rec.card_category,
      v_rec.source_table,
      v_rec.source_record_id,
      v_rec.canonical_id
    );

    IF v_rec.source_table = 'registrations_2027' THEN
      UPDATE public.registrations_2027
      SET card_serial_number = v_serial
      WHERE id = v_rec.source_record_id
        AND card_serial_number IS NULL;
    ELSIF v_rec.source_table = 'guardian_registrations_2027' THEN
      UPDATE public.guardian_registrations_2027
      SET card_serial_number = v_serial
      WHERE id = v_rec.source_record_id
        AND card_serial_number IS NULL;
    ELSIF v_rec.source_table = 'registrations_2027_legacy_guardian' THEN
      UPDATE public.registrations_2027
      SET guardian_card_serial_number = v_serial
      WHERE id = v_rec.source_record_id
        AND guardian_card_serial_number IS NULL;
    ELSIF v_rec.source_table = 'guest_cards' THEN
      UPDATE public.guest_cards
      SET card_serial_number = v_serial
      WHERE id = v_rec.source_record_id
        AND card_serial_number IS NULL;
    END IF;
  END LOOP;

  -- Backfill cached student_id_cards rows if present
  IF to_regclass('public.student_id_cards') IS NOT NULL THEN
    UPDATE public.student_id_cards c
    SET card_serial_number = COALESCE(c.card_serial_number, r.card_serial_number),
        guardian_card_serial_number = COALESCE(c.guardian_card_serial_number, r.guardian_card_serial_number)
    FROM public.registrations_2027 r
    WHERE c.registration_id = r.id
      AND (c.card_serial_number IS NULL AND r.card_serial_number IS NOT NULL
           OR c.guardian_card_serial_number IS NULL AND r.guardian_card_serial_number IS NOT NULL);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. UPDATE rpc_lookup_ticket (RETURNS card_serial_number, KEEPS AUTH/LOOKUP SAFE)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_lookup_ticket(
  p_identifier TEXT DEFAULT ''::text,
  p_mobile TEXT DEFAULT ''::text
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_clean TEXT := upper(btrim(COALESCE(p_identifier, '')));
  v_clean_mobile TEXT := regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g');
  v_mobile_supplied BOOLEAN := length(regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g')) >= 6;
  v_student_tickets JSONB := '[]'::jsonb;
  v_guardian_tickets JSONB := '[]'::jsonb;
  v_all_tickets JSONB := '[]'::jsonb;
  v_first_ticket JSONB;
  v_donation RECORD;
BEGIN
  IF v_clean = '' AND NOT v_mobile_supplied THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please enter a valid Registration ID, QR Token, or Mobile Number.');
  END IF;

  -- A) Student Registrations Lookup
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'full_name', s.full_name,
        'full_name_bn', s.full_name_bn,
        'mobile_number', s.mobile_number,
        'photo_url', s.photo_url,
        'photo_storage_path', s.photo_storage_path,
        'category', s.category,
        'student_id', s.student_id,
        'batch_name', s.batch_name,
        'passing_year', s.passing_year,
        'last_class_attended', s.last_class_attended,
        'current_class', s.current_class,
        'group_or_section', s.group_or_section,
        't_shirt_size', s.t_shirt_size,
        'payment_status', s.payment_status,
        'registration_approval_status', COALESCE(s.registration_approval_status, 'approved'),
        'total_paid', s.total_paid,
        'year', s.year,
        'registered_at', s.registered_at,
        'is_tshirt_collected', s.is_tshirt_collected,
        'is_checked_in', s.is_checked_in,
        'qr_token', s.qr_token,
        'card_serial_number', s.card_serial_number,
        'has_parent', COALESCE(s.has_parent, false),
        'parent_name', COALESCE(g.guardian_name, s.parent_name),
        'parent_phone', COALESCE(g.guardian_phone, g.mobile_number, s.parent_phone),
        'parent_relation', COALESCE(g.guardian_relation, g.relation, s.parent_relation),
        'parent_photo_url', COALESCE(g.photo_url, s.parent_photo_url),
        'parent_photo_storage_path', COALESCE(g.photo_storage_path, s.parent_photo_storage_path),
        'guardian_registration_id', g.id,
        'guardian_qr_token', g.qr_token,
        'guardian_card_serial_number', COALESCE(g.card_serial_number, s.guardian_card_serial_number)
      )
      ORDER BY (s.payment_status = 'paid') DESC, s.registered_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_student_tickets
  FROM public.registrations_2027 s
  LEFT JOIN LATERAL (
    SELECT g1.id, g1.guardian_name, g1.guardian_phone, g1.mobile_number, g1.guardian_relation,
           g1.relation, g1.photo_url, g1.photo_storage_path, g1.qr_token, g1.card_serial_number
    FROM public.guardian_registrations_2027 g1
    WHERE g1.student_registration_id = s.id
      AND g1.payment_status = 'paid'
    LIMIT 1
  ) g ON true
  WHERE (
    (v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile AND
      (upper(s.id) = v_clean OR upper(s.qr_token) = v_clean) AND
      (regexp_replace(COALESCE(s.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10) OR
       regexp_replace(COALESCE(s.parent_phone, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10))
    )
    OR
    (v_mobile_supplied AND (v_clean = '' OR v_clean = v_clean_mobile) AND
      (regexp_replace(COALESCE(s.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10) OR
       regexp_replace(COALESCE(s.parent_phone, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10))
    )
    OR
    (NOT v_mobile_supplied AND v_clean <> '' AND
      (upper(s.id) = v_clean OR upper(s.qr_token) = v_clean)
    )
  );

  -- B) Guardian Passes Lookup (includes linked_student_name & card_serial_number)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', g2.id,
        'participant_type', 'guardian',
        'student_registration_id', g2.student_registration_id,
        'linked_student_name', s2.full_name,
        'full_name', g2.guardian_name,
        'mobile_number', COALESCE(g2.guardian_phone, g2.mobile_number),
        'photo_url', g2.photo_url,
        'photo_storage_path', g2.photo_storage_path,
        'category', COALESCE(s2.category, 'current'),
        'batch_name', COALESCE(s2.batch_name, 'Guardian Pass'),
        'current_class', s2.current_class,
        'passing_year', s2.passing_year,
        'payment_status', g2.payment_status,
        'registration_approval_status', COALESCE(g2.registration_approval_status, 'approved'),
        'total_paid', g2.total_paid,
        'qr_token', g2.qr_token,
        'card_serial_number', g2.card_serial_number,
        'year', g2.year,
        'registered_at', g2.registered_at,
        'is_checked_in', g2.is_checked_in,
        'gate_status', g2.gate_status,
        'has_parent', true,
        'parent_name', g2.guardian_name,
        'parent_phone', COALESCE(g2.guardian_phone, g2.mobile_number),
        'parent_relation', COALESCE(g2.guardian_relation, g2.relation, 'Guardian'),
        'parent_photo_url', g2.photo_url,
        'parent_photo_storage_path', g2.photo_storage_path,
        'guardian_registration_id', g2.id,
        'guardian_qr_token', g2.qr_token,
        'guardian_card_serial_number', g2.card_serial_number
      )
      ORDER BY (g2.payment_status = 'paid') DESC, g2.registered_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_guardian_tickets
  FROM public.guardian_registrations_2027 g2
  LEFT JOIN public.registrations_2027 s2 ON s2.id = g2.student_registration_id
  WHERE (
    (v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile AND
      (upper(g2.id) = v_clean OR upper(COALESCE(g2.registration_id, '')) = v_clean OR upper(g2.qr_token) = v_clean) AND
      regexp_replace(COALESCE(g2.guardian_phone, g2.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    )
    OR
    (v_mobile_supplied AND (v_clean = '' OR v_clean = v_clean_mobile) AND
      regexp_replace(COALESCE(g2.guardian_phone, g2.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    )
    OR
    (NOT v_mobile_supplied AND v_clean <> '' AND
      (upper(g2.id) = v_clean OR upper(COALESCE(g2.registration_id, '')) = v_clean OR upper(g2.qr_token) = v_clean)
    )
  );

  v_all_tickets := v_student_tickets || v_guardian_tickets;

  IF jsonb_array_length(v_all_tickets) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(elem ORDER BY (elem->>'payment_status' = 'paid') DESC, elem->>'registered_at' DESC NULLS LAST),
      '[]'::jsonb
    )
    INTO v_all_tickets
    FROM (
      SELECT DISTINCT ON (elem->>'id') elem
      FROM jsonb_array_elements(v_all_tickets) AS elem
      ORDER BY elem->>'id', (elem->>'payment_status' = 'paid') DESC, elem->>'registered_at' DESC NULLS LAST
    ) sub;
  END IF;

  IF jsonb_array_length(v_all_tickets) > 0 THEN
    v_first_ticket := v_all_tickets->0;
    RETURN jsonb_build_object(
      'success', true,
      'type', 'registration',
      'ticket', v_first_ticket,
      'tickets', v_all_tickets,
      'guardian', CASE
        WHEN (v_first_ticket ? 'guardian_registration_id') AND (v_first_ticket->>'guardian_registration_id') IS NOT NULL THEN
          jsonb_build_object(
            'id', v_first_ticket->>'guardian_registration_id',
            'student_registration_id', v_first_ticket->>'id',
            'guardian_name', v_first_ticket->>'parent_name',
            'guardian_phone', v_first_ticket->>'parent_phone',
            'guardian_relation', v_first_ticket->>'parent_relation',
            'photo_url', v_first_ticket->>'parent_photo_url',
            'photo_storage_path', v_first_ticket->>'parent_photo_storage_path',
            'qr_token', v_first_ticket->>'guardian_qr_token',
            'card_serial_number', NULLIF(v_first_ticket->>'guardian_card_serial_number', '')::INTEGER,
            'payment_status', v_first_ticket->>'payment_status',
            'year', v_first_ticket->>'year'
          )
        ELSE NULL
      END
    );
  END IF;

  -- C) Donation lookup
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE (upper(id) = v_clean OR upper(COALESCE(token, '')) = v_clean OR upper(COALESCE(qr_token, '')) = v_clean)
      AND regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY created_at DESC
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE upper(id) = v_clean
       OR upper(COALESCE(token, '')) = v_clean
       OR upper(COALESCE(qr_token, '')) = v_clean
    ORDER BY (payment_status = 'paid') DESC, created_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'type', 'donation',
      'donation', jsonb_build_object(
        'id', v_donation.id,
        'donor_name', v_donation.donor_name,
        'amount', v_donation.amount,
        'purpose', v_donation.purpose,
        'payment_status', v_donation.payment_status,
        'year', v_donation.year,
        'donation_date', v_donation.donation_date,
        'token', COALESCE(v_donation.token, v_donation.qr_token)
      )
    );
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'No verified ticket or donation matched those details.');
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. UPDATE rpc_verify_student_qr (AUTHENTICATED-ONLY SERIAL FALLBACK + RETURN)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_verify_student_qr(
  p_identifier text,
  p_token text DEFAULT NULL::text,
  p_staff_id text DEFAULT 'SCANNER_DESK'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_raw_id        TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_raw_tok       TEXT := upper(trim(COALESCE(p_token, '')));
  v_is_guardian   BOOLEAN := (v_raw_id ~* '^PAR-')
                          OR (v_raw_tok ~* '^P-')
                          OR (v_raw_id ~* '^PLSCF-\d{4}-G[A-Z0-9]+$')
                          OR (v_raw_id ~* '^G-\d{4}-[A-Z0-9]+$');
  v_clean_id      TEXT := regexp_replace(v_raw_id, '^PAR-', '', 'i');
  v_clean_tok     TEXT := regexp_replace(v_raw_tok, '^P-', '', 'i');
  v_is_staff_auth BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role'
                          OR public.current_admin_role() IS NOT NULL
                          OR public.current_event_staff_role() IS NOT NULL;
  v_serial_num    INTEGER := CASE
    WHEN v_raw_id ~ '^[0-9]{1,5}$' AND v_raw_id::INTEGER >= 450 AND v_raw_id::INTEGER <= 99999 THEN v_raw_id::INTEGER
    ELSE NULL
  END;
  v_serial_entry  RECORD;
  v_student       RECORD;
  v_guardian      RECORD;
  v_last_gate     TEXT;
  v_gate_status   TEXT;
  v_token_matched BOOLEAN := false;
BEGIN
  IF v_clean_id = '' AND v_clean_tok = '' THEN
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_INPUT', 'error', 'Registration ID or QR token is required.');
  END IF;

  -- Authenticated Staff/Admin manual serial fallback (strictly forbidden for anon callers)
  IF v_serial_num IS NOT NULL AND v_raw_tok = '' THEN
    IF NOT v_is_staff_auth THEN
      RETURN jsonb_build_object('success', false, 'status', 'AUTH_REQUIRED_FOR_SERIAL', 'error', 'Staff or Admin login is required to look up a card by Card Serial No.');
    END IF;

    SELECT source_table, source_record_id, canonical_id
    INTO v_serial_entry
    FROM public.card_serial_registry
    WHERE serial_number = v_serial_num
    LIMIT 1;

    IF FOUND THEN
      IF v_serial_entry.source_table = 'registrations_2027_legacy_guardian' THEN
        v_raw_id := 'PAR-' || v_serial_entry.source_record_id;
        v_clean_id := upper(v_serial_entry.source_record_id);
        v_is_guardian := true;
      ELSIF v_serial_entry.source_table = 'guardian_registrations_2027' THEN
        v_raw_id := upper(v_serial_entry.source_record_id);
        v_clean_id := v_raw_id;
        v_is_guardian := true;
      ELSIF v_serial_entry.source_table = 'registrations_2027' THEN
        v_raw_id := upper(v_serial_entry.source_record_id);
        v_clean_id := v_raw_id;
        v_is_guardian := false;
      END IF;
    END IF;
  END IF;

  -- 1. Check Guardian table first for independent Guardian ID / Guardian QR Token,
  --    or linked student_registration_id when a legacy PAR-/P- parent pass is scanned.
  SELECT
    g.*,
    s.category AS student_category,
    s.batch_name,
    s.passing_year,
    s.current_class,
    s.full_name AS student_name,
    s.qr_token AS student_qr_token
  INTO v_guardian
  FROM public.guardian_registrations_2027 g
  LEFT JOIN public.registrations_2027 s ON s.id = g.student_registration_id
  WHERE upper(g.id) = v_raw_id
     OR upper(COALESCE(g.registration_id, '')) = v_raw_id
     OR upper(g.qr_token) = v_raw_id
     OR (v_raw_tok <> '' AND upper(g.qr_token) = v_raw_tok)
     OR (v_clean_tok <> '' AND upper(g.qr_token) = v_clean_tok)
     OR (v_is_guardian AND v_clean_id <> '' AND upper(g.student_registration_id) = v_clean_id)
  LIMIT 1;

  IF FOUND THEN
    IF v_guardian.registration_approval_status = 'pending' THEN
      RETURN jsonb_build_object('success', false, 'status', 'PENDING_APPROVAL', 'error', 'Guardian Pass Not Approved by Admin.');
    END IF;
    IF v_guardian.registration_approval_status = 'rejected' THEN
      RETURN jsonb_build_object('success', false, 'status', 'REGISTRATION_REJECTED', 'error', 'Guardian Pass Rejected by Admin.');
    END IF;
    IF v_guardian.payment_status <> 'paid' THEN
      RETURN jsonb_build_object('success', false, 'status', 'UNPAID', 'error', 'Payment Pending: Guardian pass is unpaid.');
    END IF;

    IF v_raw_tok <> '' THEN
      IF upper(v_guardian.qr_token) <> v_raw_tok
         AND upper(v_guardian.qr_token) <> v_clean_tok
         AND upper(v_guardian.id) <> v_raw_tok
         AND upper(COALESCE(v_guardian.registration_id, '')) <> v_raw_tok
         AND NOT (v_is_guardian AND upper(COALESCE(v_guardian.student_qr_token, '')) = v_clean_tok)
      THEN
        RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
      END IF;
      v_token_matched := true;
    ELSIF upper(v_guardian.qr_token) = v_raw_id OR upper(v_guardian.qr_token) = v_clean_id THEN
      v_token_matched := true;
    END IF;

    SELECT event_type INTO v_last_gate
    FROM public.gate_events
    WHERE registration_id = v_guardian.id AND status = 'APPROVED'
    ORDER BY timestamp DESC
    LIMIT 1;

    IF v_last_gate IS NOT NULL THEN
      v_gate_status := v_last_gate;
    ELSIF v_guardian.is_checked_in IS TRUE THEN
      v_gate_status := 'ENTRY';
    ELSE
      v_gate_status := COALESCE(v_guardian.gate_status, 'NOT_ENTERED');
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'VERIFIED',
      'participantType', 'guardian',
      'student', jsonb_build_object(
        'id', v_guardian.id,
        'participantType', 'guardian',
        'studentRegistrationId', v_guardian.student_registration_id,
        'fullName', v_guardian.guardian_name,
        'photoUrl', v_guardian.photo_url,
        'photoStoragePath', v_guardian.photo_storage_path,
        'parentName', v_guardian.guardian_name,
        'parentPhotoUrl', v_guardian.photo_url,
        'parentPhotoStoragePath', v_guardian.photo_storage_path,
        'hasParent', true,
        'category', COALESCE(v_guardian.student_category, 'current'),
        'batchName', COALESCE(v_guardian.batch_name, 'Guardian Pass'),
        'currentClass', v_guardian.current_class,
        'guardianRelation', v_guardian.guardian_relation,
        'paymentStatus', v_guardian.payment_status,
        'registrationApprovalStatus', COALESCE(v_guardian.registration_approval_status, 'approved'),
        'isCheckedIn', (v_gate_status = 'ENTRY'),
        'isInside', (v_gate_status = 'ENTRY'),
        'gateStatus', v_gate_status,
        'isGuardianPass', true,
        'cardSerialNumber', v_guardian.card_serial_number,
        'guardianCardSerialNumber', v_guardian.card_serial_number,
        'qrToken', CASE WHEN v_token_matched THEN v_guardian.qr_token ELSE NULL END,
        'verifiedAt', NOW()
      )
    );
  END IF;

  -- 2. Student lookup in registrations_2027 (zero PII)
  SELECT
    id, full_name, full_name_bn, photo_url, photo_storage_path,
    category, batch_name, passing_year, last_class_attended, current_class,
    t_shirt_size, COALESCE(is_tshirt_collected, false) AS is_tshirt_collected,
    payment_status, registration_approval_status, COALESCE(is_manual_registration, false) AS is_manual_registration,
    qr_token, card_serial_number, guardian_card_serial_number,
    has_parent, parent_name, parent_relation, parent_photo_url, parent_photo_storage_path,
    is_checked_in
  INTO v_student
  FROM public.registrations_2027
  WHERE upper(id) = v_clean_id
     OR upper(id) = v_raw_id
     OR upper(qr_token) = v_clean_id
     OR (v_clean_tok <> '' AND upper(qr_token) = v_clean_tok)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'NOT_FOUND', 'error', 'Registration record not found.');
  END IF;

  IF v_is_guardian AND COALESCE(v_student.has_parent, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'status', 'GUARDIAN_NOT_REGISTERED', 'error', 'Parent/Guardian pass not registered.');
  END IF;

  IF v_student.registration_approval_status = 'pending' THEN
    RETURN jsonb_build_object('success', false, 'status', 'PENDING_APPROVAL', 'error', 'ID Card Not Approved by Admin: Pending approval.');
  END IF;
  IF v_student.registration_approval_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'status', 'REGISTRATION_REJECTED', 'error', 'ID Card Rejected by Admin.');
  END IF;
  IF v_student.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('success', false, 'status', 'UNPAID', 'error', 'Payment Pending: Registration is unpaid.');
  END IF;

  IF v_clean_tok <> '' THEN
    IF upper(v_student.qr_token) <> v_clean_tok AND upper(v_student.id) <> v_clean_tok THEN
      RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
    END IF;
    v_token_matched := true;
  ELSIF upper(v_student.qr_token) = v_clean_id THEN
    v_token_matched := true;
  END IF;

  IF v_is_guardian THEN
    SELECT event_type INTO v_last_gate
    FROM public.gate_events
    WHERE registration_id = ('PAR-' || v_student.id) AND status = 'APPROVED'
    ORDER BY timestamp DESC
    LIMIT 1;

    IF v_last_gate IS NOT NULL THEN
      v_gate_status := v_last_gate;
    ELSE
      v_gate_status := 'NOT_ENTERED';
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'VERIFIED',
      'participantType', 'guardian',
      'student', jsonb_build_object(
        'id', 'PAR-' || v_student.id,
        'participantType', 'guardian',
        'studentRegistrationId', v_student.id,
        'fullName', COALESCE(NULLIF(trim(v_student.parent_name), ''), 'Parent / Guardian'),
        'photoUrl', v_student.parent_photo_url,
        'photoStoragePath', v_student.parent_photo_storage_path,
        'parentName', COALESCE(NULLIF(trim(v_student.parent_name), ''), 'Parent / Guardian'),
        'parentRelation', COALESCE(NULLIF(trim(v_student.parent_relation), ''), 'Guardian'),
        'parentPhotoUrl', v_student.parent_photo_url,
        'parentPhotoStoragePath', v_student.parent_photo_storage_path,
        'category', v_student.category,
        'batchName', v_student.batch_name,
        'passingYear', v_student.passing_year,
        'currentClass', v_student.current_class,
        'paymentStatus', v_student.payment_status,
        'registrationApprovalStatus', COALESCE(v_student.registration_approval_status, 'approved'),
        'isManualRegistration', v_student.is_manual_registration,
        'isCheckedIn', (v_gate_status = 'ENTRY'),
        'isInside', (v_gate_status = 'ENTRY'),
        'gateStatus', v_gate_status,
        'hasParent', true,
        'isGuardianPass', true,
        'cardSerialNumber', v_student.guardian_card_serial_number,
        'guardianCardSerialNumber', v_student.guardian_card_serial_number,
        'qrToken', CASE WHEN v_token_matched THEN ('P-' || v_student.qr_token) ELSE NULL END,
        'verifiedAt', NOW()
      )
    );
  END IF;

  SELECT event_type INTO v_last_gate
  FROM public.gate_events
  WHERE registration_id = v_student.id AND status = 'APPROVED'
  ORDER BY timestamp DESC
  LIMIT 1;

  IF v_last_gate IS NOT NULL THEN
    v_gate_status := v_last_gate;
  ELSIF v_student.is_checked_in IS TRUE THEN
    v_gate_status := 'ENTRY';
  ELSE
    v_gate_status := 'NOT_ENTERED';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'VERIFIED',
    'participantType', 'student',
    'student', jsonb_build_object(
      'id', v_student.id,
      'participantType', 'student',
      'fullName', v_student.full_name,
      'fullNameBn', v_student.full_name_bn,
      'photoUrl', v_student.photo_url,
      'photoStoragePath', v_student.photo_storage_path,
      'category', v_student.category,
      'batchName', v_student.batch_name,
      'passingYear', v_student.passing_year,
      'lastClassAttended', v_student.last_class_attended,
      'currentClass', v_student.current_class,
      'tShirtSize', v_student.t_shirt_size,
      'isTShirtCollected', v_student.is_tshirt_collected,
      'paymentStatus', v_student.payment_status,
      'registrationApprovalStatus', COALESCE(v_student.registration_approval_status, 'approved'),
      'isManualRegistration', v_student.is_manual_registration,
      'isCheckedIn', (v_gate_status = 'ENTRY'),
      'isInside', (v_gate_status = 'ENTRY'),
      'gateStatus', v_gate_status,
      'hasParent', COALESCE(v_student.has_parent, false),
      'parentName', v_student.parent_name,
      'parentRelation', v_student.parent_relation,
      'parentPhotoUrl', v_student.parent_photo_url,
      'parentPhotoStoragePath', v_student.parent_photo_storage_path,
      'isGuardianPass', false,
      'cardSerialNumber', v_student.card_serial_number,
      'guardianCardSerialNumber', v_student.guardian_card_serial_number,
      'qrToken', CASE WHEN v_token_matched THEN v_student.qr_token ELSE NULL END,
      'verifiedAt', NOW()
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_verify_student_qr(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_verify_student_qr(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

