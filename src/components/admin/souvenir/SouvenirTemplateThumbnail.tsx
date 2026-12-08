import React from 'react';
import { SouvenirPageTemplate } from '../../../types/souvenir';

interface Props {
  template: SouvenirPageTemplate;
  active?: boolean;
}

/** Lightweight miniature SVG wireframe representing each distinct editorial layout composition. */
export const SouvenirTemplateThumbnail: React.FC<Props> = ({ template, active = false }) => {
  const accent = active ? '#732824' : '#B69A69';
  const ink = '#493729';
  const paper = '#F4EBDD';

  const renderShape = () => {
    switch (template) {
      case 'featured_story':
      case 'featured_spread':
        return (
          <>
            <rect x="6" y="7" width="44" height="16" rx="2" fill={accent} opacity="0.28" />
            <rect x="6" y="27" width="14" height="5" rx="1" fill={ink} opacity="0.8" />
            <rect x="6" y="34" width="44" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="6" y="38" width="44" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="6" y="42" width="32" height="2" rx="1" fill={ink} opacity="0.45" />
          </>
        );
      case 'double_page_spread':
        return (
          <>
            <line x1="28" y1="4" x2="28" y2="48" stroke={accent} strokeDasharray="2 2" strokeWidth="1" />
            <rect x="5" y="10" width="20" height="26" rx="2" fill={accent} opacity="0.32" />
            <rect x="31" y="10" width="20" height="6" rx="1" fill={ink} opacity="0.85" />
            <rect x="31" y="20" width="20" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="31" y="24" width="20" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="31" y="28" width="16" height="2" rx="1" fill={ink} opacity="0.45" />
          </>
        );
      case 'full_page_photography':
      case 'photo_showcase':
        return (
          <>
            <rect x="5" y="5" width="46" height="33" rx="2" fill={accent} opacity="0.38" />
            <rect x="12" y="41" width="32" height="2.5" rx="1" fill={ink} opacity="0.7" />
          </>
        );
      case 'photo_collage':
        return (
          <>
            <rect x="6" y="7" width="22" height="18" rx="1.5" fill={accent} opacity="0.32" />
            <rect x="30" y="7" width="20" height="11" rx="1.5" fill={ink} opacity="0.22" />
            <rect x="30" y="20" width="20" height="13" rx="1.5" fill={accent} opacity="0.25" />
            <rect x="6" y="27" width="22" height="14" rx="1.5" fill={ink} opacity="0.22" />
          </>
        );
      case 'quote_page':
        return (
          <>
            <circle cx="28" cy="14" r="3.5" fill={accent} opacity="0.6" />
            <rect x="10" y="22" width="36" height="3" rx="1" fill={ink} opacity="0.75" />
            <rect x="14" y="28" width="28" height="3" rx="1" fill={ink} opacity="0.75" />
            <rect x="20" y="36" width="16" height="2" rx="1" fill={accent} opacity="0.8" />
          </>
        );
      case 'chapter_divider':
      case 'batch_divider':
        return (
          <>
            <rect x="8" y="8" width="40" height="36" rx="2" fill="none" stroke={accent} strokeWidth="1.4" />
            <circle cx="28" cy="18" r="4" fill={accent} opacity="0.5" />
            <rect x="14" y="26" width="28" height="3.5" rx="1" fill={ink} opacity="0.8" />
            <rect x="18" y="33" width="20" height="2" rx="1" fill={ink} opacity="0.45" />
          </>
        );
      case 'historical_timeline':
        return (
          <>
            <line x1="16" y1="8" x2="16" y2="44" stroke={accent} strokeWidth="1.5" />
            <circle cx="16" cy="12" r="2.5" fill={ink} />
            <rect x="22" y="10" width="26" height="4" rx="1" fill={ink} opacity="0.4" />
            <circle cx="16" cy="24" r="2.5" fill={accent} />
            <rect x="22" y="22" width="24" height="4" rx="1" fill={ink} opacity="0.4" />
            <circle cx="16" cy="36" r="2.5" fill={ink} />
            <rect x="22" y="34" width="26" height="4" rx="1" fill={ink} opacity="0.4" />
          </>
        );
      case 'poetry_layout':
      case 'poem_columns':
        return (
          <>
            <rect x="16" y="10" width="24" height="3" rx="1" fill={ink} opacity="0.8" />
            <rect x="14" y="18" width="28" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="18" y="22" width="20" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="14" y="29" width="28" height="2" rx="1" fill={ink} opacity="0.45" />
            <rect x="16" y="33" width="24" height="2" rx="1" fill={ink} opacity="0.45" />
          </>
        );
      case 'then_and_now':
        return (
          <>
            <rect x="6" y="10" width="20" height="22" rx="1.5" fill={ink} opacity="0.28" />
            <rect x="30" y="10" width="20" height="22" rx="1.5" fill={accent} opacity="0.38" />
            <rect x="8" y="36" width="16" height="2" rx="1" fill={ink} opacity="0.6" />
            <rect x="32" y="36" width="16" height="2" rx="1" fill={ink} opacity="0.6" />
          </>
        );
      case 'teachers_message':
        return (
          <>
            <circle cx="28" cy="15" r="7" fill={accent} opacity="0.38" />
            <rect x="12" y="25" width="32" height="3" rx="1" fill={ink} opacity="0.75" />
            <rect x="8" y="32" width="40" height="2" rx="1" fill={ink} opacity="0.4" />
            <rect x="8" y="36" width="40" height="2" rx="1" fill={ink} opacity="0.4" />
          </>
        );
      case 'editorial_interview':
        return (
          <>
            <rect x="6" y="8" width="12" height="3" rx="1" fill={accent} />
            <rect x="21" y="8" width="28" height="3" rx="1" fill={ink} opacity="0.65" />
            <rect x="6" y="16" width="44" height="2" rx="1" fill={ink} opacity="0.38" />
            <rect x="6" y="24" width="12" height="3" rx="1" fill={accent} />
            <rect x="21" y="24" width="26" height="3" rx="1" fill={ink} opacity="0.65" />
            <rect x="6" y="32" width="44" height="2" rx="1" fill={ink} opacity="0.38" />
          </>
        );
      case 'mixed_editorial_grid':
        return (
          <>
            <rect x="6" y="7" width="26" height="19" rx="1.5" fill={accent} opacity="0.3" />
            <rect x="35" y="7" width="15" height="9" rx="1" fill={ink} opacity="0.3" />
            <rect x="35" y="18" width="15" height="8" rx="1" fill={ink} opacity="0.2" />
            <rect x="6" y="29" width="21" height="14" rx="1" fill={ink} opacity="0.25" />
            <rect x="30" y="29" width="20" height="14" rx="1" fill={accent} opacity="0.22" />
          </>
        );
      case 'closing_tribute':
        return (
          <>
            <rect x="6" y="6" width="44" height="40" rx="2" fill="#30251E" />
            <circle cx="28" cy="19" r="5" fill="#B69A69" opacity="0.7" />
            <rect x="13" y="28" width="30" height="3" rx="1" fill="#F4EBDD" opacity="0.85" />
            <rect x="17" y="34" width="22" height="2" rx="1" fill="#B69A69" opacity="0.8" />
          </>
        );
      default:
        // classic_multi_story / alumni_memory / minimalist_story / etc.
        return (
          <>
            <rect x="6" y="8" width="20" height="14" rx="1.5" fill={ink} opacity="0.22" />
            <rect x="30" y="8" width="20" height="14" rx="1.5" fill={accent} opacity="0.28" />
            <rect x="6" y="26" width="20" height="15" rx="1.5" fill={accent} opacity="0.22" />
            <rect x="30" y="26" width="20" height="15" rx="1.5" fill={ink} opacity="0.22" />
          </>
        );
    }
  };

  return (
    <svg
      viewBox="0 0 56 52"
      className="w-12 h-11 shrink-0 rounded border border-[#D9C8AA]"
      style={{ backgroundColor: paper }}
      aria-hidden="true"
    >
      {renderShape()}
    </svg>
  );
};
