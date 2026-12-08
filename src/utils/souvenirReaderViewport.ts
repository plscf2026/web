import {
  DEFAULT_SOUVENIR_READER_SETTINGS,
  SouvenirReaderSettings,
} from '../types/souvenir';

export type ReaderDeviceClass = 'mobile' | 'tablet-portrait' | 'tablet-landscape' | 'laptop' | 'desktop';

export interface ReaderLayoutDimensions {
  width: number;
  height: number;
  doublePage: boolean;
  deviceClass: ReaderDeviceClass;
  immersiveActive: boolean;
}

/**
 * Pure responsive viewport geometry & layout resolver for the Flipbook Reader.
 * Ensures:
 * - Mobile (< 768px): strictly single-page (`mobile_single_page_mode`), zero clipping.
 * - Portrait tablets (600–1024px where height >= width, including 768x1024, 820x1180, 1024x1366):
 *   single-page when `adaptive_tablet_layout` is enabled.
 * - Landscape tablets (>= 820px and width > height), laptops, & desktops:
 *   double-page spread clamped to realistic book proportions so ultra-wide screens
 *   (2560x1440, 3440x1440, 3840x2160) never stretch or distort the spread.
 */
export function computeReaderLayoutDimensions(
  stageWidth: number,
  stageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  settings: SouvenirReaderSettings = DEFAULT_SOUVENIR_READER_SETTINGS
): ReaderLayoutDimensions {
  const safeVw = Math.max(280, viewportWidth || 1024);
  const safeVh = Math.max(320, viewportHeight || 720);
  const safeStageW = Math.max(240, stageWidth || safeVw - 24);
  const safeStageH = Math.max(300, stageHeight || safeVh - 120);

  const isPortrait = safeVh >= safeVw;
  let deviceClass: ReaderDeviceClass = 'desktop';
  if (safeVw < 600) {
    deviceClass = 'mobile';
  } else if (safeVw < 1024 || (safeVw <= 1100 && isPortrait)) {
    deviceClass = isPortrait || safeVw < 860 ? 'tablet-portrait' : 'tablet-landscape';
  } else if (safeVw < 1440) {
    deviceClass = 'laptop';
  } else {
    deviceClass = 'desktop';
  }

  let doublePage = true;
  if (deviceClass === 'mobile') {
    doublePage = !settings.mobile_single_page_mode && settings.desktop_double_page_mode && safeVw >= 480;
  } else if (deviceClass === 'tablet-portrait') {
    doublePage = settings.adaptive_tablet_layout ? false : settings.desktop_double_page_mode && safeVw >= 720;
  } else if (deviceClass === 'tablet-landscape') {
    doublePage = settings.adaptive_tablet_layout
      ? settings.desktop_double_page_mode && safeVw >= 820
      : settings.desktop_double_page_mode;
  } else {
    doublePage = Boolean(settings.desktop_double_page_mode);
  }

  // Clamp physical Turn.js spread width/height to authentic book proportions without stretching
  const maxBookAspect = doublePage ? 1.62 : 0.86;
  const minBookAspect = doublePage ? 1.15 : 0.44;
  let bookW = Math.min(safeStageW, 1460);
  let bookH = Math.min(safeStageH, 860);

  if (doublePage) {
    const maxWForHeight = Math.round(bookH * maxBookAspect);
    if (bookW > maxWForHeight) {
      bookW = Math.max(320, maxWForHeight);
    }
    const maxHForWidth = Math.round(bookW / minBookAspect);
    if (bookH > maxHForWidth) {
      bookH = Math.max(320, maxHForWidth);
    }
  } else {
    // On single page mode (mobile/portrait tablet), fill width nicely without distortion
    const maxWForHeight = Math.round(bookH * maxBookAspect);
    if (bookW > maxWForHeight && safeVw >= 540) {
      bookW = maxWForHeight;
    }
  }

  return {
    width: Math.max(240, Math.round(bookW)),
    height: Math.max(280, Math.round(bookH)),
    doublePage,
    deviceClass,
    immersiveActive: Boolean(settings.immersive_mobile_reader),
  };
}

export function clampZoomScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(2.4, Math.max(1.0, Number(scale.toFixed(2))));
}

export function computePinchDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Returns the [minFolio, maxFolio] 1-based inclusive window of folios that should hold
 * hydrated DOM nodes & loaded media at a given moment (scalable to 5,000+ entries).
 */
export function computeVisibleHydrationWindow(
  activeFolios: number[],
  totalFolios: number,
  radius = 3
): Set<number> {
  const result = new Set<number>();
  if (totalFolios <= 0) return result;
  const minActive = activeFolios.length > 0 ? Math.min(...activeFolios) : 1;
  const maxActive = activeFolios.length > 0 ? Math.max(...activeFolios) : 1;
  const start = Math.max(1, minActive - radius);
  const end = Math.min(totalFolios, maxActive + radius);
  for (let f = start; f <= end; f += 1) {
    result.add(f);
  }
  return result;
}
