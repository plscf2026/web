const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const MAX_RAW_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB raw camera/gallery limit before auto-resize
const AUTO_RESIZE_TRIGGER_BYTES = 1.5 * 1024 * 1024; // Auto-resize files larger than 1.5 MB
const AUTO_RESIZE_MAX_DIMENSION = 1200; // Resize oversized camera photos to <= 1200px
const AUTO_RESIZE_TRIGGER_DIMENSION = 1600;
const AUTO_RESIZE_TRIGGER_PIXELS = 2_560_000;

function isAllowedImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase().trim();
  if (ALLOWED_IMAGE_TYPES.has(mime)) return true;
  if (!mime) {
    const ext = (file.name.split('.').pop() || '').toLowerCase().trim();
    return ALLOWED_IMAGE_EXTS.has(ext);
  }
  return false;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read the selected image.'));
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Unable to read the selected image.'));
        return;
      }
      resolve(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function estimateDataUrlBytes(dataUrl: string): number {
  const base64Str = dataUrl.split(',')[1] || '';
  return Math.round((base64Str.length * 3) / 4);
}

async function renderResizedDataUrl(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
  maxBytes: number
): Promise<string> {
  let targetW = srcWidth;
  let targetH = srcHeight;
  if (targetW > maxDimension || targetH > maxDimension) {
    if (targetW >= targetH) {
      targetH = Math.max(1, Math.round((targetH * maxDimension) / targetW));
      targetW = maxDimension;
    } else {
      targetW = Math.max(1, Math.round((targetW * maxDimension) / targetH));
      targetH = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to process the selected image.');
  }

  let scale = 1;
  let outputDataUrl = '';

  for (let pass = 0; pass < 4; pass++) {
    const w = Math.max(200, Math.round(targetW * scale));
    const h = Math.max(200, Math.round(targetH * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);

    for (const quality of [0.88, 0.78, 0.68, 0.56]) {
      outputDataUrl = canvas.toDataURL('image/jpeg', quality);
      if (estimateDataUrlBytes(outputDataUrl) <= maxBytes) {
        return outputDataUrl;
      }
    }
    scale *= 0.75;
  }

  return outputDataUrl;
}

export async function readValidatedImage(file: File): Promise<string> {
  if (!isAllowedImageFile(file)) {
    throw new Error('Choose a JPEG, PNG, or WebP image.');
  }
  if (file.size === 0) {
    throw new Error('The selected image file is empty.');
  }
  if (file.size > MAX_RAW_UPLOAD_BYTES) {
    throw new Error('Image files must be smaller than 25 MB.');
  }

  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error('The selected file is not a valid image.');
    }

    try {
      const needsAutoResize =
        file.size > AUTO_RESIZE_TRIGGER_BYTES ||
        bitmap.width > AUTO_RESIZE_TRIGGER_DIMENSION ||
        bitmap.height > AUTO_RESIZE_TRIGGER_DIMENSION ||
        bitmap.width * bitmap.height > AUTO_RESIZE_TRIGGER_PIXELS;

      if (needsAutoResize) {
        return await renderResizedDataUrl(
          bitmap,
          bitmap.width,
          bitmap.height,
          AUTO_RESIZE_MAX_DIMENSION,
          AUTO_RESIZE_TRIGGER_BYTES
        );
      }
    } finally {
      bitmap.close();
    }

    return readFileAsDataUrl(file);
  }

  // Fallback for browsers without createImageBitmap
  const rawDataUrl = await readFileAsDataUrl(file);
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = async () => {
      try {
        const needsAutoResize =
          file.size > AUTO_RESIZE_TRIGGER_BYTES ||
          img.naturalWidth > AUTO_RESIZE_TRIGGER_DIMENSION ||
          img.naturalHeight > AUTO_RESIZE_TRIGGER_DIMENSION ||
          img.naturalWidth * img.naturalHeight > AUTO_RESIZE_TRIGGER_PIXELS;

        if (!needsAutoResize) {
          resolve(rawDataUrl);
          return;
        }
        const resized = await renderResizedDataUrl(
          img,
          img.naturalWidth,
          img.naturalHeight,
          AUTO_RESIZE_MAX_DIMENSION,
          AUTO_RESIZE_TRIGGER_BYTES
        );
        resolve(resized);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('The selected file is not a valid image.'));
    img.src = rawDataUrl;
  });
}
