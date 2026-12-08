-- ============================================================================
-- MIGRATION: 20270508020000_souvenir_storage_read_helper.sql
-- PURPOSE:
--   1. Evaluate public published attachment visibility via SECURITY DEFINER boolean
--      function so storage.objects SELECT RLS works for anon/readers while keeping
--      souvenir_submissions and souvenir_attachments locked against direct SELECT.
--   2. Preserve live approved_content_snapshot in rpc_souvenir_public_catalog and
--      storage read helper while a published item's post-edit revision awaits re-approval.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.souvenir_is_storage_object_public(
  p_bucket TEXT,
  p_path   TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.souvenir_attachments a
    JOIN public.souvenir_submissions s ON s.id = a.submission_id
    WHERE (
      (a.bucket_name = p_bucket AND a.storage_path = p_path)
      OR (p_bucket = 'souvenir-thumbnails' AND a.thumbnail_path = p_path)
    )
    AND a.is_deleted = false
    AND a.is_approved = true
    AND a.attachment_role <> 'print_original'
    AND s.publication_status = 'published'
    AND (
      s.moderation_status = 'approved'
      OR (s.moderation_status = 'pending' AND s.approved_content_snapshot IS NOT NULL)
    )
    AND s.is_deleted = false
  );
$$;

GRANT EXECUTE ON FUNCTION public.souvenir_is_storage_object_public(TEXT, TEXT) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS souvenir_storage_public_read_published ON storage.objects;
CREATE POLICY souvenir_storage_public_read_published
ON storage.objects FOR SELECT
USING (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails')
  AND public.souvenir_is_storage_object_public(bucket_id, name)
);

CREATE OR REPLACE FUNCTION public.rpc_souvenir_public_catalog(
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 100,
  p_category_id TEXT DEFAULT NULL,
  p_batch TEXT DEFAULT NULL,
  p_search TEXT DEFAULT NULL,
  p_page_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags   JSONB;
  v_edition RECORD;
  v_pages   JSONB;
  v_items   JSONB;
  v_total   BIGINT := 0;
  v_offset  INTEGER;
BEGIN
  SELECT value INTO v_flags
  FROM public.souvenir_settings
  WHERE key = 'souvenir_feature_flags';

  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_reading_enabled')::boolean, true) IS FALSE THEN
    RETURN jsonb_build_object(
      'enabled', false,
      'edition', NULL,
      'pages', '[]'::jsonb,
      'items', '[]'::jsonb,
      'total', 0
    );
  END IF;

  SELECT * INTO v_edition
  FROM public.souvenir_editions
  WHERE edition_status = 'published'
  ORDER BY published_at DESC NULLS LAST, version_number DESC
  LIMIT 1;

  IF v_edition.id IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'pageNumber', p.page_number,
        'titleBn', p.title_bn,
        'titleEn', p.title_en,
        'subtitleBn', p.subtitle_bn,
        'subtitleEn', p.subtitle_en,
        'layoutTemplate', p.layout_template,
        'displayRank', p.display_rank
      ) ORDER BY p.display_rank, p.page_number
    ), '[]'::jsonb)
    INTO v_pages
    FROM public.souvenir_pages p
    WHERE p.edition_id = v_edition.id
      AND p.is_visible = true
      AND p.is_published = true;
  ELSE
    v_pages := '[]'::jsonb;
  END IF;

  v_offset := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(200, GREATEST(1, COALESCE(p_page_size, 100))));

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_submissions s
  WHERE s.publication_status = 'published'
    AND (
      s.moderation_status = 'approved'
      OR (s.moderation_status = 'pending' AND s.approved_content_snapshot IS NOT NULL)
    )
    AND s.is_deleted = false
    AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
    AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
    AND (p_page_id IS NULL OR s.assigned_page_id = p_page_id)
    AND (
      p_search IS NULL OR btrim(p_search) = ''
      OR COALESCE(s.approved_content_snapshot->>'title', s.title) ILIKE '%' || btrim(p_search) || '%'
      OR COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name) ILIKE '%' || btrim(p_search) || '%'
      OR COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain) ILIKE '%' || btrim(p_search) || '%'
      OR s.ssc_batch ILIKE '%' || btrim(p_search) || '%'
    );

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      jsonb_build_object(
        'id', s.id,
        'trackingId', s.tracking_id,
        'contributorName', COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name),
        'contributorType', COALESCE(s.approved_content_snapshot->>'contributorType', s.contributor_type),
        'sscBatch', COALESCE(s.approved_content_snapshot->>'sscBatch', s.ssc_batch),
        'title', COALESCE(s.approved_content_snapshot->>'title', s.title),
        'categoryId', COALESCE(s.approved_content_snapshot->>'categoryId', s.category_id),
        'contentHtml', COALESCE(s.approved_content_snapshot->>'contentHtml', s.content_html),
        'contentPlain', COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain),
        'excerpt', COALESCE(s.approved_content_snapshot->>'excerpt', s.excerpt),
        'language', COALESCE(s.approved_content_snapshot->>'language', s.language),
        'assignedPageId', s.assigned_page_id,
        'displayPosition', COALESCE(pi.position_rank, s.display_position, 0),
        'isFeatured', s.is_featured,
        'publishedAt', s.published_at,
        'attachments', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', a.id,
              'attachmentRole', a.attachment_role,
              'bucketName', a.bucket_name,
              'storagePath', a.storage_path,
              'thumbnailPath', a.thumbnail_path,
              'fileName', a.file_name,
              'mimeType', a.mime_type,
              'width', a.width,
              'height', a.height,
              'audioDurationSeconds', a.audio_duration_seconds,
              'displayOrder', a.display_order
            ) ORDER BY a.display_order, a.created_at
          )
          FROM public.souvenir_attachments a
          WHERE a.submission_id = s.id
            AND a.is_deleted = false
            AND a.is_approved = true
            AND a.attachment_role <> 'print_original'
        ), '[]'::jsonb)
      ) AS row_obj
    FROM public.souvenir_submissions s
    LEFT JOIN public.souvenir_page_items pi
      ON pi.submission_id = s.id AND (v_edition.id IS NULL OR pi.edition_id = v_edition.id)
    WHERE s.publication_status = 'published'
      AND (
        s.moderation_status = 'approved'
        OR (s.moderation_status = 'pending' AND s.approved_content_snapshot IS NOT NULL)
      )
      AND s.is_deleted = false
      AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
      AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
      AND (p_page_id IS NULL OR s.assigned_page_id = p_page_id)
      AND (
        p_search IS NULL OR btrim(p_search) = ''
        OR COALESCE(s.approved_content_snapshot->>'title', s.title) ILIKE '%' || btrim(p_search) || '%'
        OR COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name) ILIKE '%' || btrim(p_search) || '%'
        OR COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain) ILIKE '%' || btrim(p_search) || '%'
        OR s.ssc_batch ILIKE '%' || btrim(p_search) || '%'
      )
    ORDER BY s.is_featured DESC, COALESCE(pi.position_rank, s.display_position, 99999999), s.published_at ASC NULLS LAST
    LIMIT LEAST(200, GREATEST(1, COALESCE(p_page_size, 100)))
    OFFSET v_offset
  ) q;

  RETURN jsonb_build_object(
    'enabled', true,
    'edition', CASE WHEN v_edition.id IS NOT NULL THEN jsonb_build_object(
      'id', v_edition.id,
      'slug', v_edition.slug,
      'titleBn', v_edition.title_bn,
      'titleEn', v_edition.title_en,
      'subtitleBn', v_edition.subtitle_bn,
      'subtitleEn', v_edition.subtitle_en,
      'versionNumber', v_edition.version_number,
      'publishedAt', v_edition.published_at
    ) ELSE NULL END,
    'pages', v_pages,
    'items', v_items,
    'total', v_total
  );
END;
$$;

COMMIT;
