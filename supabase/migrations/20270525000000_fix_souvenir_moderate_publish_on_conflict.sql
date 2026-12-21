-- Fix: rpc_souvenir_admin_moderate_publish used stale ON CONFLICT (edition_id, submission_id)
-- after 20270510000000_souvenir_editorial_heritage_studio.sql replaced that constraint with
-- souvenir_page_items_edition_page_sub_key UNIQUE (edition_id, page_id, submission_id)
-- to support multi-page story continuations.

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_moderate_publish(
  p_submission_id uuid,
  p_action text,
  p_page_id uuid DEFAULT NULL::uuid,
  p_reason text DEFAULT ''::text,
  p_admin_notes text DEFAULT NULL::text,
  p_admin_name text DEFAULT 'Super Admin'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_sub         RECORD;
  v_admin_uid   UUID := auth.uid();
  v_edition_id  UUID;
  v_target_page UUID;
  v_next_rank   BIGINT;
  v_snapshot    JSONB;
  v_prev_state  JSONB;
BEGIN
  IF NOT public.souvenir_is_super_admin() THEN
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
      -- Replace any prior single-page placement if reassigned, without touching multi-page continuations
      DELETE FROM public.souvenir_page_items
      WHERE edition_id = v_edition_id
        AND submission_id = p_submission_id
        AND page_id <> v_target_page
        AND part_total <= 1;

      INSERT INTO public.souvenir_page_items (edition_id, page_id, submission_id, position_rank, is_draft_only)
      VALUES (
        v_edition_id,
        v_target_page,
        p_submission_id,
        COALESCE(NULLIF(v_sub.display_position, 0), v_next_rank),
        p_action = 'approve_draft'
      )
      ON CONFLICT (edition_id, page_id, submission_id) DO UPDATE
      SET position_rank = EXCLUDED.position_rank,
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
$function$;
