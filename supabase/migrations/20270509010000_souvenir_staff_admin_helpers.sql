-- ============================================================================
-- MIGRATION: 20270509010000_souvenir_staff_admin_helpers.sql
-- PURPOSE:
--   Super Admin staff activity filters, roles/permissions metadata RPC,
--   workload counts, permanent Recycle Bin purge, and soft-delete reason sync.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_list_roles_and_permissions()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_roles JSONB;
  v_perms JSONB;
  v_rp    JSONB;
  v_staff JSONB;
BEGIN
  IF NOT (public.is_super_admin_caller() OR public.souvenir_is_active_staff()) THEN
    RAISE EXCEPTION 'Unauthorized access.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'titleBn', title_bn,
      'titleEn', title_en,
      'descriptionBn', description_bn,
      'descriptionEn', description_en,
      'classification', classification,
      'sortOrder', sort_order
    ) ORDER BY sort_order
  ), '[]'::jsonb) INTO v_roles FROM public.souvenir_roles;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'key', key,
      'labelBn', label_bn,
      'labelEn', label_en,
      'descriptionBn', description_bn,
      'descriptionEn', description_en,
      'sortOrder', sort_order
    ) ORDER BY sort_order
  ), '[]'::jsonb) INTO v_perms FROM public.souvenir_permissions;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('roleId', role_id, 'permissionKey', permission_key)
  ), '[]'::jsonb) INTO v_rp FROM public.souvenir_role_permissions;

  IF public.is_super_admin_caller() THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', id,
        'staffCode', staff_code,
        'fullName', full_name,
        'classification', classification,
        'designation', designation,
        'roleId', role_id,
        'status', status
      ) ORDER BY full_name
    ), '[]'::jsonb) INTO v_staff FROM public.souvenir_staff;
  ELSE
    v_staff := '[]'::jsonb;
  END IF;

  RETURN jsonb_build_object(
    'roles', v_roles,
    'permissions', v_perms,
    'rolePermissions', v_rp,
    'staffList', v_staff
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_staff_activity(
  p_staff_id       UUID DEFAULT NULL,
  p_classification TEXT DEFAULT NULL,
  p_action         TEXT DEFAULT NULL,
  p_search         TEXT DEFAULT NULL,
  p_date_from      TIMESTAMPTZ DEFAULT NULL,
  p_date_to        TIMESTAMPTZ DEFAULT NULL,
  p_page           INTEGER DEFAULT 1,
  p_page_size      INTEGER DEFAULT 40
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_search TEXT := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_limit  INTEGER := LEAST(100, GREATEST(1, COALESCE(p_page_size, 40)));
  v_offset INTEGER := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(p_page_size, 40))));
  v_total  BIGINT := 0;
  v_rows   JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_staff_activity a
  WHERE (p_staff_id IS NULL OR a.staff_id = p_staff_id)
    AND (p_classification IS NULL OR p_classification = '' OR a.classification = p_classification)
    AND (p_action IS NULL OR p_action = '' OR a.action = p_action)
    AND (p_date_from IS NULL OR a.created_at >= p_date_from)
    AND (p_date_to IS NULL OR a.created_at <= p_date_to)
    AND (
      v_search IS NULL
      OR a.staff_name ILIKE '%' || v_search || '%'
      OR a.tracking_id ILIKE '%' || v_search || '%'
      OR a.notes ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', a.id,
      'staffId', a.staff_id,
      'staffName', a.staff_name,
      'classification', a.classification,
      'designation', a.designation,
      'action', a.action,
      'submissionId', a.submission_id,
      'trackingId', a.tracking_id,
      'revisionId', a.revision_id,
      'previousState', a.previous_state,
      'newState', a.new_state,
      'notes', a.notes,
      'createdAt', a.created_at
    ) AS row_obj
    FROM public.souvenir_staff_activity a
    WHERE (p_staff_id IS NULL OR a.staff_id = p_staff_id)
      AND (p_classification IS NULL OR p_classification = '' OR a.classification = p_classification)
      AND (p_action IS NULL OR p_action = '' OR a.action = p_action)
      AND (p_date_from IS NULL OR a.created_at >= p_date_from)
      AND (p_date_to IS NULL OR a.created_at <= p_date_to)
      AND (
        v_search IS NULL
        OR a.staff_name ILIKE '%' || v_search || '%'
        OR a.tracking_id ILIKE '%' || v_search || '%'
        OR a.notes ILIKE '%' || v_search || '%'
      )
    ORDER BY a.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  ) q;

  RETURN jsonb_build_object('total', v_total, 'items', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_permanent_delete(
  p_submission_id UUID,
  p_reason        TEXT,
  p_admin_name    TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Only Super Admin can permanently delete submissions.';
  END IF;
  IF btrim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'Permanent deletion reason is required.';
  END IF;

  SELECT * INTO v_sub FROM public.souvenir_submissions WHERE id = p_submission_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;
  IF v_sub.is_deleted IS NOT TRUE THEN
    RAISE EXCEPTION 'Move submission to Recycle Bin (soft delete) first before permanent deletion.';
  END IF;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, previous_state, reason
  ) VALUES (
    'super_admin', COALESCE(auth.uid()::text, 'service_role'), p_admin_name,
    'PERMANENT_DELETE_SUBMISSION', 'souvenir_submission', p_submission_id::text,
    jsonb_build_object('trackingId', v_sub.tracking_id, 'title', v_sub.title, 'author', v_sub.contributor_name),
    left(btrim(p_reason), 500)
  );

  DELETE FROM public.souvenir_submissions WHERE id = p_submission_id;
  RETURN jsonb_build_object('success', true, 'deletedId', p_submission_id);
END;
$$;

-- Upgrade soft_delete / publish inside rpc_souvenir_admin_moderate_publish to record reason & deleted_by
CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_moderate_publish(
  p_submission_id     UUID,
  p_action            TEXT,
  p_page_id           UUID DEFAULT NULL,
  p_reason            TEXT DEFAULT '',
  p_admin_notes       TEXT DEFAULT NULL,
  p_admin_name        TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub         RECORD;
  v_admin_uid   UUID := auth.uid();
  v_edition_id  UUID;
  v_target_page UUID;
  v_next_rank   BIGINT;
  v_snapshot    JSONB;
  v_prev_state  JSONB;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin approval authority required';
  END IF;

  SELECT * INTO v_sub FROM public.souvenir_submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found';
  END IF;

  v_prev_state := jsonb_build_object(
    'moderationStatus', v_sub.moderation_status,
    'publicationStatus', v_sub.publication_status,
    'assignedPageId', v_sub.assigned_page_id,
    'isDeleted', v_sub.is_deleted
  );

  SELECT id INTO v_edition_id
  FROM public.souvenir_editions
  ORDER BY (edition_status = 'published') DESC, version_number DESC
  LIMIT 1;

  IF p_action IN ('approve_publish', 'approve_draft') THEN
    v_target_page := COALESCE(
      p_page_id,
      v_sub.assigned_page_id,
      (SELECT id FROM public.souvenir_pages WHERE edition_id = v_edition_id ORDER BY display_rank, page_number LIMIT 1)
    );

    SELECT COALESCE(MAX(position_rank), 0) + 1000
    INTO v_next_rank
    FROM public.souvenir_page_items
    WHERE edition_id = v_edition_id AND page_id = v_target_page;

    v_snapshot := jsonb_build_object(
      'title', v_sub.title,
      'contributorName', v_sub.contributor_name,
      'contributorType', v_sub.contributor_type,
      'sscBatch', v_sub.ssc_batch,
      'categoryId', v_sub.category_id,
      'contentHtml', v_sub.content_html,
      'contentPlain', v_sub.content_plain,
      'excerpt', v_sub.excerpt,
      'language', v_sub.language,
      'revisionNumber', v_sub.current_revision_number
    );

    UPDATE public.souvenir_attachments
    SET is_approved = true
    WHERE submission_id = p_submission_id AND is_deleted = false;

    UPDATE public.souvenir_revisions
    SET revision_status = CASE WHEN p_action = 'approve_publish' THEN 'published' ELSE 'approved' END
    WHERE submission_id = p_submission_id AND revision_number = v_sub.current_revision_number;

    UPDATE public.souvenir_submissions
    SET moderation_status = 'approved',
        publication_status = CASE WHEN p_action = 'approve_publish' THEN 'published' ELSE 'waiting_for_publication' END,
        published_revision_number = CASE WHEN p_action = 'approve_publish' THEN current_revision_number ELSE published_revision_number END,
        approved_revision_number = current_revision_number,
        approved_content_snapshot = CASE WHEN p_action = 'approve_publish' THEN v_snapshot ELSE COALESCE(approved_content_snapshot, v_snapshot) END,
        assigned_page_id = v_target_page,
        display_position = COALESCE(NULLIF(display_position, 0), v_next_rank),
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        rejection_reason = '',
        correction_message = '',
        reviewed_by = v_admin_uid,
        reviewed_by_name = p_admin_name,
        approved_at = COALESCE(approved_at, now()),
        published_at = CASE WHEN p_action = 'approve_publish' THEN COALESCE(published_at, now()) ELSE published_at END,
        published_by = CASE WHEN p_action = 'approve_publish' THEN v_admin_uid ELSE published_by END,
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;

    IF v_edition_id IS NOT NULL AND v_target_page IS NOT NULL THEN
      INSERT INTO public.souvenir_page_items (edition_id, page_id, submission_id, position_rank, is_draft_only)
      VALUES (v_edition_id, v_target_page, p_submission_id, COALESCE(NULLIF(v_sub.display_position, 0), v_next_rank), p_action = 'approve_draft')
      ON CONFLICT (edition_id, submission_id) DO UPDATE
      SET page_id = EXCLUDED.page_id,
          is_draft_only = EXCLUDED.is_draft_only;
    END IF;

  ELSIF p_action = 'reject' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = 'rejected',
        publication_status = 'unpublished',
        rejection_reason = COALESCE(p_reason, ''),
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        reviewed_by = v_admin_uid,
        reviewed_by_name = p_admin_name,
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;

  ELSIF p_action = 'request_correction' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = 'correction_requested',
        correction_message = COALESCE(p_reason, ''),
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        reviewed_by = v_admin_uid,
        reviewed_by_name = p_admin_name,
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;

  ELSIF p_action = 'unpublish' THEN
    UPDATE public.souvenir_submissions
    SET publication_status = CASE WHEN moderation_status = 'approved' THEN 'waiting_for_publication' ELSE 'unpublished' END,
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;

  ELSIF p_action = 'archive' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = 'archived',
        publication_status = 'unpublished',
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;

  ELSIF p_action = 'soft_delete' THEN
    UPDATE public.souvenir_submissions
    SET is_deleted = true,
        deleted_at = now(),
        deleted_by = v_admin_uid,
        deleted_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'Removed by Super Admin'),
        publication_status = 'unpublished',
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;

  ELSIF p_action = 'restore' THEN
    UPDATE public.souvenir_submissions
    SET is_deleted = false,
        deleted_at = NULL,
        deleted_by = NULL,
        deleted_reason = '',
        moderation_status = CASE WHEN moderation_status = 'archived' THEN 'pending' ELSE moderation_status END,
        version_stamp = version_stamp + 1
    WHERE id = p_submission_id;
  ELSE
    RAISE EXCEPTION 'Invalid moderation action: %', p_action;
  END IF;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, previous_state, new_state, reason
  ) VALUES (
    'super_admin',
    COALESCE(v_admin_uid::text, 'service_role'),
    COALESCE(p_admin_name, 'Super Admin'),
    'MODERATION_' || upper(p_action),
    'souvenir_submission',
    p_submission_id::text,
    v_prev_state,
    jsonb_build_object('action', p_action, 'pageId', v_target_page),
    COALESCE(p_reason, '')
  );

  RETURN jsonb_build_object('success', true, 'id', p_submission_id, 'action', p_action, 'pageId', v_target_page);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_list_roles_and_permissions() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_staff_activity(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_permanent_delete(UUID, TEXT, TEXT) TO authenticated, service_role;

COMMIT;
