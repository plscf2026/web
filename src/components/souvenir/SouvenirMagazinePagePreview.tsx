import React from 'react';
import {
  SouvenirChapterModel,
  SouvenirPageAssignmentMeta,
  SouvenirPageLayoutMetadata,
  SouvenirPageModel,
  SouvenirSubmission,
} from '../../types/souvenir';
import { normalizeSouvenirBodyHtml } from '../../utils/souvenirMedia';
import { extractTextSlice } from '../../utils/souvenirEditorialEngine';
import './souvenirBook.css';

interface PreviewEntry {
  submission: SouvenirSubmission;
  assignment?: Partial<SouvenirPageAssignmentMeta>;
}

interface SouvenirMagazinePagePreviewProps {
  page: SouvenirPageModel;
  entries: PreviewEntry[];
  chapter?: SouvenirChapterModel | null;
  language: 'bn' | 'en';
  viewport?: 'desktop' | 'tablet' | 'mobile';
}

function formatByline(sub: SouvenirSubmission, language: 'bn' | 'en'): string {
  const roleLabel =
    sub.contributorType === 'current_teacher' || sub.contributorType === 'former_teacher'
      ? language === 'bn'
        ? 'শিক্ষক'
        : 'Teacher'
      : sub.contributorType === 'current_student'
        ? language === 'bn'
          ? 'বর্তমান শিক্ষার্থী'
          : 'Current Student'
        : language === 'bn'
          ? 'প্রাক্তন শিক্ষার্থী'
          : 'Alumni';
  const batchPart = sub.sscBatch ? ` • ${sub.sscBatch}` : '';
  return `${sub.contributorName} • ${roleLabel}${batchPart}`;
}

function getOrientation(width?: number | null, height?: number | null): 'portrait' | 'landscape' | 'square' | 'unknown' {
  const w = Number(width || 0);
  const h = Number(height || 0);
  if (w <= 0 || h <= 0) return 'unknown';
  const r = w / h;
  if (r >= 0.88 && r <= 1.12) return 'square';
  return r > 1.12 ? 'landscape' : 'portrait';
}

function toBengaliDigits(val: number | string): string {
  return String(val).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
}

/**
 * Shared live magazine-page preview renderer using the EXACT same CSS classes,
 * heritage themes, dropcaps, image containment (object-fit: contain), captions,
 * typography, columns, and spacing rules as the public Turn.js flipbook.
 */
export const SouvenirMagazinePagePreview: React.FC<SouvenirMagazinePagePreviewProps> = ({
  page,
  entries,
  chapter,
  language,
  viewport = 'desktop',
}) => {
  const isBn = language === 'bn';
  const tpl = page.layoutTemplate || 'classic_multi_story';
  const theme = page.visualTheme || chapter?.visualTheme || 'heritage_ivory';
  const pm: SouvenirPageLayoutMetadata = page.layoutMetadata || {};
  const placement = pm.imagePlacement || 'auto';
  const imgSize = pm.imageSize || 'medium';
  const showCaptions = pm.showCaptions !== false;
  const isDivider =
    page.pageKind === 'divider' ||
    page.pageKind === 'closing' ||
    tpl === 'chapter_divider' ||
    tpl === 'batch_divider' ||
    tpl === 'closing_tribute';

  const pageHeading = (isBn ? page.titleBn : page.titleEn) || (isBn ? 'স্মরণিকা পাতা' : 'Souvenir Page');
  const pageIntro = isBn
    ? pm.introTextBn || chapter?.introTextBn || ''
    : pm.introTextEn || chapter?.introTextEn || '';

  const fontScale = Math.max(0.9, Math.min(1.2, Number(pm.typography?.fontScale || 1)));
  const lineHeight = Math.max(1.45, Math.min(1.9, Number(pm.typography?.lineHeight || 1.62)));
  const effectiveCols = viewport === 'mobile' ? 1 : pm.typography?.columns || 1;
  const effectiveAlign = pm.typography?.alignment || 'left';

  const sectionClasses = [
    'folio-page',
    'parchment',
    `tpl-page-${tpl}`,
    `theme-${theme}`,
    `kind-${page.pageKind || 'editorial'}`,
    pm.spacing ? `spacing-${pm.spacing}` : '',
    effectiveCols === 2 ? 'mag-cols-2' : '',
    `mag-align-${effectiveAlign}`,
    pm.isDedicatedPhotoPage ? 'is-photo-page' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className="souvenir-book-shell is-admin-editorial-preview"
      data-preview-viewport={viewport}
      style={{
        width: '100%',
        maxWidth: viewport === 'mobile' ? '390px' : viewport === 'tablet' ? '720px' : '100%',
        marginInline: 'auto',
      }}
    >
      <section
        className={sectionClasses}
        style={
          {
            '--mag-font-scale': String(fontScale),
            '--mag-line-height': String(lineHeight),
          } as React.CSSProperties
        }
      >
        <div className="page-inner">
          <header className="page-heading">
            <p className="section-kicker">
              {chapter ? (isBn ? chapter.titleBn : chapter.titleEn) : isBn ? 'স্মরণিকা গ্রন্থ' : 'The Grand Souvenir Book'}
            </p>
            <h2>{pageHeading}</h2>
          </header>

          <div className="page-content">
            {isDivider && (
              <div className="heritage-divider-card">
                <span className="heritage-divider-ornament">❧</span>
                <p className="heritage-divider-kicker">
                  {tpl === 'closing_tribute'
                    ? isBn
                      ? 'সমাপনী ও কৃতজ্ঞতা'
                      : 'COLOPHON & TRIBUTE'
                    : isBn
                      ? 'অধ্যায় সূচনা'
                      : 'CHAPTER'}
                </p>
                <h3 className="heritage-divider-title">{pageHeading}</h3>
                {pageIntro ? <p className="heritage-divider-intro">{pageIntro}</p> : null}
              </div>
            )}

            {entries.map(({ submission: sub, assignment }, position) => {
              const partTotal = Number(assignment?.partTotal || 1);
              const partIndex = Number(assignment?.partIndex || 1);
              const isSlice = partTotal > 1;
              const isFirstSlice = !isSlice || partIndex === 1;
              const imageAtts = (sub.attachments || []).filter((a) =>
                ['author_photo', 'supporting_image', 'inline_image'].includes(a.attachmentRole) &&
                Boolean(a.signedUrl || a.signedThumbnailUrl)
              );
              const hasPhotos = isFirstSlice && imageAtts.length > 0;
              const isVerse = tpl === 'poetry_layout' || tpl === 'poem_columns';
              const useDropcap =
                position === 0 &&
                isFirstSlice &&
                !isVerse &&
                ['featured_story', 'double_page_spread', 'featured_spread', 'minimalist_story', 'school_heritage'].includes(
                  tpl
                );
              const plainBody = extractTextSlice(
                sub.contentPlain || sub.excerpt || '',
                assignment?.charOffsetStart || 0,
                assignment?.charOffsetEnd ?? undefined
              );

              const photoBlock =
                hasPhotos && tpl !== 'quote_page' && tpl !== 'poetry_layout' && tpl !== 'poem_columns' ? (
                  <div
                    className={`mag-photo-block ${
                      imageAtts.length > 1 ? `mag-photo-grid count-${Math.min(imageAtts.length, 4)}` : 'mag-photo-single'
                    } place-${placement} size-${imgSize}`}
                  >
                    {imageAtts.map((att, idx) => {
                      const url = att.signedThumbnailUrl || att.signedUrl || '';
                      const orient = getOrientation(att.width, att.height);
                      const cap = pm.imageCaptions?.[att.signedUrl || ''] || att.caption;
                      return (
                        <figure key={att.id || idx} className={`mag-figure orient-${orient}`}>
                          <div className="card-photo-button">
                            <img className="card-photo" src={url} alt={cap || sub.title} loading="lazy" />
                          </div>
                          {showCaptions && cap ? <figcaption className="mag-photo-caption">{cap}</figcaption> : null}
                        </figure>
                      );
                    })}
                  </div>
                ) : null;

              const bodyNode = (
                <div className="card-info mag-article-body">
                  {tpl === 'quote_page' ? (
                    <>
                      <span className="tpl-quote-glyph">“</span>
                      <blockquote className="tpl-quote-text">{plainBody}</blockquote>
                      <p className="tpl-quote-author">— {formatByline(sub, language)}</p>
                    </>
                  ) : (
                    <>
                      <h3 className="memory-title mag-title">{sub.title}</h3>
                      <p className="memory-byline mag-byline">{formatByline(sub, language)}</p>
                      {isSlice ? (
                        <span className="tpl-continuation-pill">
                          {isBn
                            ? `পর্ব ${toBengaliDigits(partIndex)} / ${toBengaliDigits(partTotal)}${partIndex < partTotal ? ' — পরবর্তী পৃষ্ঠায় চলবে →' : ' — সমাপ্ত'}`
                            : `Part ${partIndex} of ${partTotal}${partIndex < partTotal ? ' — Continued →' : ' — Concluded'}`}
                        </span>
                      ) : null}
                      {sub.contentHtml && !isSlice && !isVerse ? (
                        <div
                          className={`memory-excerpt souvenir-rich-html mag-body${useDropcap ? ' has-dropcap' : ''}`}
                          dangerouslySetInnerHTML={{ __html: normalizeSouvenirBodyHtml(sub.contentHtml) }}
                        />
                      ) : (
                        <p className={`memory-excerpt mag-body${useDropcap ? ' has-dropcap' : ''}${isVerse ? ' is-verse' : ''}`}>
                          {isVerse ? (sub.contentPlain || '').trim() : plainBody}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );

              const articleClasses = [
                'memory-card',
                'mag-article',
                'tpl-card',
                `tpl-card-${tpl}`,
                position % 2 ? 'reverse' : '',
                assignment?.isFeaturedOnPage || sub.isFeatured ? 'is-hero-item' : '',
                hasPhotos ? `has-photos img-place-${viewport === 'mobile' ? 'top' : placement}` : 'no-photos',
              ]
                .filter(Boolean)
                .join(' ');

              return (
                <article key={`${sub.id}-${partIndex}`} className={articleClasses}>
                  {photoBlock && placement === 'right' && viewport !== 'mobile' ? (
                    <>
                      {bodyNode}
                      {photoBlock}
                    </>
                  ) : (
                    <>
                      {photoBlock}
                      {bodyNode}
                    </>
                  )}
                </article>
              );
            })}

            {!isDivider && entries.length === 0 ? (
              <div className="empty-note">
                <p>
                  {isBn
                    ? 'এই পৃষ্ঠায় এখনো কোনো লেখা যুক্ত হয়নি। বাম প্যানেল থেকে ড্র্যাগ বা "+ যোগ" দিয়ে যুক্ত করুন।'
                    : 'No stories assigned to this page yet. Drag or click +Add from the pool.'}
                </p>
              </div>
            ) : null}
          </div>

          <footer className="page-num">
            {isBn ? toBengaliDigits(page.pageNumber) : String(page.pageNumber)}
          </footer>
        </div>
      </section>
    </div>
  );
};
