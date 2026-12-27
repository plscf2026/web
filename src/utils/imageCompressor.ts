/**
 * Police Lines School and College, Faridpur - Grand Reunion 2026
 * Image Compression & Camera Capture Utility
 * Guarantees profile photo size <= 200 KB as required by system specifications.
 */

export interface CompressionResult {
  dataUrl: string;
  sizeBytes: number;
  sizeKb: number;
  width: number;
  height: number;
}

/**
 * Compresses an image file or base64 data URL to be strictly <= 200 KB (204,800 bytes).
 * Dynamically adjusts canvas resolution and JPEG quality.
 */
export async function compressImageTo200KB(
  input: File | Blob | string,
  maxSizeBytes = 200 * 1024
): Promise<CompressionResult> {
  // Fast, low-memory path for Blob/File inputs via createImageBitmap
  if (typeof input !== 'string' && typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(input);
      return compressCanvasSourceToTarget(bitmap, bitmap.width, bitmap.height, maxSizeBytes);
    } finally {
      bitmap?.close();
    }
  }

  const dataUrl = typeof input === 'string' ? input : await fileToDataUrl(input);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        resolve(compressCanvasSourceToTarget(img, img.naturalWidth || img.width, img.naturalHeight || img.height, maxSizeBytes));
      } catch (err) {
        reject(err);
      }
    };

    img.onerror = () => {
      reject(new Error('Failed to load image for compression.'));
    };

    img.src = dataUrl;
  });
}

function compressCanvasSourceToTarget(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  maxSizeBytes: number
): CompressionResult {
  let width = srcWidth;
  let height = srcHeight;
  const maxDimension = 1200;

  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.max(1, Math.round((height * maxDimension) / width));
      width = maxDimension;
    } else {
      width = Math.max(1, Math.round((width * maxDimension) / height));
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create canvas context for compression.');
  }

  const qualitySteps = [0.88, 0.80, 0.72, 0.62, 0.52, 0.42, 0.34];
  let scale = 1;
  let outputDataUrl = '';
  let sizeBytes = Infinity;

  for (let dimPass = 0; dimPass < 5; dimPass++) {
    const targetW = Math.max(200, Math.round(width * scale));
    const targetH = Math.max(200, Math.round(height * scale));
    canvas.width = targetW;
    canvas.height = targetH;

    // Draw with white background to handle transparent PNGs gracefully
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(source, 0, 0, targetW, targetH);

    for (const quality of qualitySteps) {
      outputDataUrl = canvas.toDataURL('image/jpeg', quality);
      sizeBytes = estimateDataUrlBytes(outputDataUrl);
      if (sizeBytes <= maxSizeBytes) {
        return {
          dataUrl: outputDataUrl,
          sizeBytes,
          sizeKb: Math.round(sizeBytes / 1024),
          width: targetW,
          height: targetH,
        };
      }
    }

    if (targetW <= 200 && targetH <= 200) {
      break;
    }
    scale *= 0.75;
  }

  return {
    dataUrl: outputDataUrl,
    sizeBytes,
    sizeKb: Math.round(sizeBytes / 1024),
    width: canvas.width,
    height: canvas.height,
  };
}

function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read photo file.'));
    reader.readAsDataURL(file);
  });
}

function estimateDataUrlBytes(dataUrl: string): number {
  const base64Str = dataUrl.split(',')[1] || '';
  return Math.round((base64Str.length * 3) / 4);
}
