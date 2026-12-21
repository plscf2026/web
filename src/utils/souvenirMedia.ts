import DOMPurify from 'dompurify';
import {
  SouvenirCompressionStatus,
  SouvenirMediaPolicy,
  DEFAULT_SOUVENIR_MEDIA_POLICY,
} from '../types/souvenir';

export interface CompressedImageOutcome {
  primaryBlob: Blob;
  thumbnailBlob: Blob;
  printOriginalBlob?: Blob;
  fileName: string;
  mimeType: string;
  fileExt: string;
  width: number;
  height: number;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedBytes: number;
  compressionStatus: SouvenirCompressionStatus;
}

export interface CompressedAudioOutcome {
  blob: Blob;
  fileName: string;
  mimeType: string;
  fileExt: string;
  durationSeconds: number;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedBytes: number;
  compressionStatus: SouvenirCompressionStatus;
}

export interface ValidatedDocumentOutcome {
  file: File;
  fileName: string;
  fileExt: string;
  mimeType: string;
  sizeBytes: number;
}

export async function readFileMagicBytes(file: Blob, count = 16): Promise<Uint8Array> {
  const slice = file.slice(0, count);
  const buf = await slice.arrayBuffer();
  return new Uint8Array(buf);
}

function startsWithBytes(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((val, i) => bytes[i] === val);
}

export async function validateImageFile(
  file: File,
  policy: SouvenirMediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY
): Promise<{ valid: boolean; detectedMime?: string; error?: string }> {
  const maxBytes = (policy.max_image_size_mb || 15) * 1024 * 1024;
  if (!file || file.size === 0) return { valid: false, error: 'Empty image file.' };
  if (file.size > maxBytes) {
    return { valid: false, error: `Image exceeds ${policy.max_image_size_mb || 15} MB limit.` };
  }

  const head = await readFileMagicBytes(file, 16);
  const isJpeg = startsWithBytes(head, [0xff, 0xd8, 0xff]);
  const isPng = startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const isWebp =
    startsWithBytes(head, [0x52, 0x49, 0x46, 0x46]) &&
    head.length >= 12 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50;
  const isGif = startsWithBytes(head, [0x47, 0x49, 0x46, 0x38]);

  if (!isJpeg && !isPng && !isWebp && !isGif) {
    return { valid: false, error: 'Invalid image file signature. Only JPEG, PNG, and WebP images are supported.' };
  }

  const detectedMime = isWebp ? 'image/webp' : isPng ? 'image/png' : isJpeg ? 'image/jpeg' : 'image/gif';
  return { valid: true, detectedMime };
}

async function decodeImageDimensionsAndDraw(
  file: Blob,
  maxDimension: number,
  mime: string,
  quality: number
): Promise<{ blob: Blob; width: number; height: number }> {
  let width = 0;
  let height = 0;
  let source: CanvasImageSource;
  let cleanup: () => void = () => {};

  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    width = bmp.width;
    height = bmp.height;
    source = bmp;
    cleanup = () => bmp.close();
  } else {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = url;
    });
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    source = img;
    cleanup = () => URL.revokeObjectURL(url);
  }

  try {
    const ratio = Math.min(1, maxDimension / Math.max(width || 1, height || 1));
    const targetW = Math.max(1, Math.round(width * ratio));
    const targetH = Math.max(1, Math.round(height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    // Drawing into fresh Canvas strips EXIF/GPS metadata automatically while preserving alpha for WebP
    ctx.drawImage(source, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b && b.size > 0) resolve(b);
          else reject(new Error('Image encoding produced empty output.'));
        },
        mime,
        quality
      );
    });

    return { blob, width: targetW, height: targetH };
  } finally {
    cleanup();
  }
}

export async function validateAndCompressImage(
  file: File,
  policy: SouvenirMediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY
): Promise<CompressedImageOutcome> {
  const validation = await validateImageFile(file, policy);
  if (!validation.valid) {
    throw new Error(validation.error || 'Unsupported image file');
  }

  const maxDim = Math.max(400, Math.min(3840, policy.image_max_dimension || 1920));
  const thumbDim = Math.max(150, Math.min(600, policy.thumbnail_dimension || 400));
  const webpQuality = Math.max(0.5, Math.min(0.95, (policy.image_webp_quality || 82) / 100));

  // Primary digital WebP compression (strips GPS/EXIF, preserves transparency)
  let primary = await decodeImageDimensionsAndDraw(file, maxDim, 'image/webp', webpQuality);

  // If image is still larger than 500 KB, gently step quality down to 0.74 to save storage
  if (primary.blob.size > 520 * 1024 && webpQuality > 0.74) {
    const tighter = await decodeImageDimensionsAndDraw(file, maxDim, 'image/webp', 0.74);
    if (tighter.blob.size < primary.blob.size) {
      primary = tighter;
    }
  }

  // Generate 400px thumbnail
  const thumb = await decodeImageDimensionsAndDraw(file, thumbDim, 'image/webp', 0.78);

  const printOriginalBlob = policy.retain_print_quality_originals ? file : undefined;

  const originalSizeBytes = file.size;
  const compressedSizeBytes = primary.blob.size;
  const savedBytes = Math.max(0, originalSizeBytes - compressedSizeBytes);
  const status: SouvenirCompressionStatus =
    compressedSizeBytes < originalSizeBytes ? 'compressed' : 'already_optimized';

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';

  return {
    primaryBlob: primary.blob,
    thumbnailBlob: thumb.blob,
    printOriginalBlob,
    fileName: `${baseName}.webp`,
    mimeType: 'image/webp',
    fileExt: 'webp',
    width: primary.width,
    height: primary.height,
    originalSizeBytes,
    compressedSizeBytes,
    savedBytes,
    compressionStatus: status,
  };
}

export async function validateAudioFile(
  file: Blob,
  policy: SouvenirMediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY
): Promise<{ valid: boolean; error?: string }> {
  const maxBytes = (policy.max_audio_size_mb || 25) * 1024 * 1024;
  if (!file || file.size === 0) return { valid: false, error: 'Audio file is empty.' };
  if (file.size > maxBytes) {
    return { valid: false, error: `Audio exceeds ${policy.max_audio_size_mb || 25} MB limit.` };
  }

  const head = await readFileMagicBytes(file, 16);
  const isWebm = startsWithBytes(head, [0x1a, 0x45, 0xdf, 0xa3]);
  const isOgg = startsWithBytes(head, [0x4f, 0x67, 0x67, 0x53]);
  const isWav =
    startsWithBytes(head, [0x52, 0x49, 0x46, 0x46]) &&
    head.length >= 12 &&
    head[8] === 0x57 &&
    head[9] === 0x41 &&
    head[10] === 0x56 &&
    head[11] === 0x45;
  const isId3 = startsWithBytes(head, [0x49, 0x44, 0x33]);
  const isMp3Frame = head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
  const isMp4 = head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70;
  const isAdts = head.length >= 2 && head[0] === 0xff && (head[1] & 0xf0) === 0xf0;

  if (!isWebm && !isOgg && !isWav && !isId3 && !isMp3Frame && !isMp4 && !isAdts) {
    return {
      valid: false,
      error: 'Unsupported audio signature. Allowed formats: MP3, WAV, OGG, M4A/AAC, WebM.',
    };
  }
  return { valid: true };
}

function encodeMonoWav(channelData: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + channelData.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + channelData.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, channelData.length * 2, true);

  let pos = 44;
  for (let i = 0; i < channelData.length; i++) {
    const clamped = Math.max(-1, Math.min(1, channelData[i]));
    view.setInt16(pos, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    pos += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

async function probeAudioElementDuration(file: Blob): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(val);
    };
    const timer = window.setTimeout(() => done(null), 2500);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      const d = audio.duration;
      done(Number.isFinite(d) && d > 0 ? d : null);
    };
    audio.onerror = () => done(null);
    audio.src = url;
  });
}

export async function resolvePlayableAudioUrl(signedUrl: string): Promise<{ url: string; revoke: () => void }> {
  if (!signedUrl || signedUrl.startsWith('blob:') || signedUrl.startsWith('data:')) {
    return { url: signedUrl, revoke: () => undefined };
  }
  try {
    const resp = await fetch(signedUrl);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    const blobUrl = URL.createObjectURL(blob);
    return { url: blobUrl, revoke: () => URL.revokeObjectURL(blobUrl) };
  } catch {
    return { url: signedUrl, revoke: () => undefined };
  }
}

export async function validateAndCompressAudio(
  file: Blob,
  fileName: string,
  policy: SouvenirMediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY,
  speechMode = true,
  fallbackDurationSeconds?: number
): Promise<CompressedAudioOutcome> {
  const check = await validateAudioFile(file, policy);
  if (!check.valid) throw new Error(check.error || 'Unsupported audio file');

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      : undefined;

  let decoded: AudioBuffer | null = null;
  let durationSeconds = 0;

  if (AudioCtx) {
    const ctx = new AudioCtx();
    try {
      const ab = await file.arrayBuffer();
      decoded = await ctx.decodeAudioData(ab.slice(0));
      if (Number.isFinite(decoded.duration) && decoded.duration > 0) {
        durationSeconds = Number(decoded.duration.toFixed(2));
      }
    } catch {
      // Chromium/Safari WebAudio decodeAudioData frequently fails on streamed MediaRecorder WebM/MP4 blobs;
      // fall back cleanly to HTMLAudioElement metadata or recorded elapsed duration below.
      decoded = null;
    } finally {
      await ctx.close().catch(() => undefined);
    }
  }

  if (durationSeconds <= 0) {
    const probed = await probeAudioElementDuration(file);
    if (probed && Number.isFinite(probed) && probed > 0) {
      durationSeconds = Number(probed.toFixed(2));
    } else if (fallbackDurationSeconds && Number.isFinite(fallbackDurationSeconds) && fallbackDurationSeconds > 0) {
      durationSeconds = Number(fallbackDurationSeconds.toFixed(2));
    }
  }

  if (durationSeconds <= 0) {
    throw new Error('Could not read audio duration or waveform. File may be corrupted.');
  }

  const maxDuration = policy.max_audio_duration_seconds || 180;
  if (durationSeconds > maxDuration + 2) {
    throw new Error(`Audio duration (${Math.round(durationSeconds)}s) exceeds ${maxDuration}s limit.`);
  }

  const rawType = (file.type || 'audio/webm').split(';')[0];
  const extFromName = (fileName.split('.').pop() || 'webm').toLowerCase();
  const bitrateKbps = durationSeconds > 0 ? (file.size * 8) / 1000 / durationSeconds : 0;

  // Avoid repeated transcoding of already compact compressed Opus/MP3/AAC speech streams
  if (
    rawType !== 'audio/wav' &&
    rawType !== 'audio/x-wav' &&
    bitrateKbps > 0 &&
    bitrateKbps <= (speechMode ? (policy.audio_speech_bitrate_kbps || 64) + 28 : (policy.audio_general_bitrate_kbps || 128) + 24)
  ) {
    return {
      blob: file,
      fileName,
      mimeType: rawType || `audio/${extFromName}`,
      fileExt: extFromName,
      durationSeconds,
      originalSizeBytes: file.size,
      compressedSizeBytes: file.size,
      savedBytes: 0,
      compressionStatus: 'already_optimized',
    };
  }

  // Downsample uncompressed PCM / oversized WAV via OfflineAudioContext (16 kHz mono for clear speech)
  if (decoded && (rawType === 'audio/wav' || rawType === 'audio/x-wav' || extFromName === 'wav') && typeof OfflineAudioContext === 'function') {
    try {
      const targetSampleRate = speechMode ? 16000 : 24000;
      const targetLen = Math.max(1, Math.round(durationSeconds * targetSampleRate));
      const offline = new OfflineAudioContext(1, targetLen, targetSampleRate);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      const wavBlob = encodeMonoWav(rendered.getChannelData(0), targetSampleRate);
      if (wavBlob.size > 0 && wavBlob.size < file.size) {
        const base = fileName.replace(/\.[^.]+$/, '') || 'audio';
        return {
          blob: wavBlob,
          fileName: `${base}-optimized.wav`,
          mimeType: 'audio/wav',
          fileExt: 'wav',
          durationSeconds,
          originalSizeBytes: file.size,
          compressedSizeBytes: wavBlob.size,
          savedBytes: file.size - wavBlob.size,
          compressionStatus: 'compressed',
        };
      }
    } catch {
      // Honest fallback without claiming fake compression
    }
  }

  return {
    blob: file,
    fileName,
    mimeType: rawType || 'audio/mpeg',
    fileExt: extFromName,
    durationSeconds,
    originalSizeBytes: file.size,
    compressedSizeBytes: file.size,
    savedBytes: 0,
    compressionStatus: 'original_retained',
  };
}

export async function validateDocumentFile(
  file: File,
  policy: SouvenirMediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY
): Promise<ValidatedDocumentOutcome> {
  const maxBytes = (policy.max_document_size_mb || 20) * 1024 * 1024;
  if (!file || file.size === 0) throw new Error('Document file is empty.');
  if (file.size > maxBytes) {
    throw new Error(`Document exceeds ${policy.max_document_size_mb || 20} MB limit.`);
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!['pdf', 'docx', 'doc'].includes(ext)) {
    throw new Error('Unsupported extension. Only PDF, DOCX, and DOC files are accepted.');
  }

  const head = await readFileMagicBytes(file, 8);
  const isPdf = startsWithBytes(head, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  const isZipDocx = startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04
  const isOleDoc = startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0]);

  if (ext === 'pdf' && !isPdf) {
    throw new Error('Invalid PDF signature. File header does not match %PDF-.');
  }
  if (ext === 'docx' && !isZipDocx) {
    throw new Error('Invalid DOCX signature. File header does not match Office Open XML.');
  }
  if (ext === 'doc' && !isOleDoc) {
    throw new Error('Invalid DOC signature.');
  }

  const mimeMap: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
  };

  return {
    file,
    fileName: file.name,
    fileExt: ext,
    mimeType: mimeMap[ext],
    sizeBytes: file.size,
  };
}

export function sanitizeSouvenirHtml(dirtyHtml: string): string {
  return DOMPurify.sanitize(dirtyHtml || '', {
    ALLOWED_TAGS: [
      'p',
      'br',
      'b',
      'strong',
      'i',
      'em',
      'u',
      'h2',
      'h3',
      'ul',
      'ol',
      'li',
      'blockquote',
      'div',
      'span',
      'img',
    ],
    ALLOWED_ATTR: ['style', 'src', 'alt', 'class'],
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input'],
  });
}

/**
 * Normalizes submitted/pasted article body HTML for print-magazine rendering:
 * - Strips ALL pasted inline style, class, font-family, color, and font-size overrides
 * - Strips legacy <font> tags and normalizes h1-h6 inside body text to bold paragraphs
 * - Preserves 100% of words, emojis, paragraphs, line breaks (<br>), bold (<b>/<strong>),
 *   italic (<i>/<em>), underline (<u>), lists (<ul>/<ol>/<li>), and blockquotes
 * - Removes trailing/duplicate empty spacer blocks so pages have no excessive blank space
 */
export function normalizeSouvenirBodyHtml(
  dirtyHtml: string,
  purifier?: { sanitize: (dirty: string, cfg: any) => string }
): string {
  const activePurifier =
    purifier || (typeof (DOMPurify as any)?.sanitize === 'function' ? DOMPurify : null);
  const cleaned = activePurifier
    ? activePurifier.sanitize(dirtyHtml || '', {
        ALLOWED_TAGS: [
          'p',
          'br',
          'b',
          'strong',
          'i',
          'em',
          'u',
          'h1',
          'h2',
          'h3',
          'h4',
          'h5',
          'h6',
          'ul',
          'ol',
          'li',
          'blockquote',
          'div',
          'span',
          'font',
        ],
        ALLOWED_ATTR: [],
        ALLOW_DATA_ATTR: false,
        FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input', 'img'],
      })
    : String(dirtyHtml || '')
        .replace(/<(script|style|iframe|object|embed|svg|form|input|img)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<(script|style|iframe|object|embed|svg|form|input|img)\b[^>]*\/?>/gi, '');

  // Normalize pasted headings to bold paragraph text (never alter font size)
  const out = String(cleaned)
    .replace(/<\/?font\b[^>]*>/gi, '')
    .replace(/<\/?span\b[^>]*>/gi, '')
    .replace(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi, '<p><strong>$1</strong></p>')
    // Convert plain spacer divs containing only <br>/whitespace into empty marker removed below
    .replace(/<div>\s*(?:<br\s*\/?>\s*)+<\/div>/gi, '')
    .replace(/<p>\s*(?:&nbsp;|\u00a0|\s|<br\s*\/?>)*<\/p>/gi, '')
    // Collapse 3+ consecutive <br> into max 2
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br><br>')
    // Trim leading/trailing <br> and whitespace
    .replace(/^(?:\s|<br\s*\/?>)+/gi, '')
    .replace(/(?:\s|<br\s*\/?>)+$/gi, '')
    .trim();

  // Keep empty-check safe
  return out;
}

/**
 * Splits normalized article HTML into safe top-level blocks (paragraphs, divs,
 * lists, blockquotes, or <br>-separated lines) so pagination can continue overflow
 * onto the next page at a clean paragraph/line boundary without breaking HTML tags.
 */
export function splitNormalizedHtmlIntoSafeLines(normalizedHtml: string): string[] {
  const html = (normalizedHtml || '').trim();
  if (!html) return [];

  const blocks: string[] = [];
  const blockPattern = /<(p|div|blockquote|ul|ol)\b[^>]*>[\s\S]*?<\/\1>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = blockPattern.exec(html)) !== null) {
    const before = html.slice(lastIndex, match.index).replace(/^(?:\s|<br\s*\/?>)+|(?:\s|<br\s*\/?>)+$/gi, '').trim();
    if (before) {
      before
        .split(/<br\s*\/?>/i)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((line) => blocks.push(`<p>${line}</p>`));
    }
    const rawBlock = match[0].trim();
    // If a block is a <div> wrapping nested <p> tags, split inner <p> blocks cleanly
    if (/^<div\b/i.test(rawBlock) && /<p\b/i.test(rawBlock)) {
      const inner = rawBlock.replace(/^<div\b[^>]*>|<\/div>$/gi, '');
      blocks.push(...splitNormalizedHtmlIntoSafeLines(inner));
    } else if (/^<div\b/i.test(rawBlock)) {
      const inner = rawBlock.replace(/^<div\b[^>]*>|<\/div>$/gi, '').trim();
      if (inner) blocks.push(`<p>${inner}</p>`);
    } else {
      blocks.push(rawBlock);
    }
    lastIndex = match.index + match[0].length;
  }

  const tail = html.slice(lastIndex).replace(/^(?:\s|<br\s*\/?>)+|(?:\s|<br\s*\/?>)+$/gi, '').trim();
  if (tail) {
    tail
      .split(/<br\s*\/?>/i)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((line) => blocks.push(`<p>${line}</p>`));
  }

  return blocks.filter((b) => b.replace(/<[^>]+>|&nbsp;|\s/gi, '').length > 0);
}

export function extractPlainTextFromHtml(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'function') {
    try {
      const doc = new DOMParser().parseFromString(sanitizeSouvenirHtml(html), 'text/html');
      return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
    } catch {
      // fallback below
    }
  }
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatBytes(bytes: number): string {
  const n = Math.max(0, Number(bytes || 0));
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDhakaDateTime(iso: string | null | undefined, lang: 'bn' | 'en' = 'bn'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-GB', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString();
  }
}
