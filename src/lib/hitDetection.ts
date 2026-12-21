import { type PlayerState, TARGET_COLOR_MAP } from '../../shared/gameTypes';

export interface ColorDetectionResult {
  matchedPlayer: PlayerState | null;
  confidence: number; // 0..1 fraction of matching center pixels
  avgHex: string;
}

const SAMPLE_SIZE = 32;

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) * 60;
    } else {
      h = ((rn - gn) / d + 4) * 60;
    }
  }

  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 360 - diff);
}

/**
 * Ultra-lightweight center-crosshair color target detector.
 * Samples a small 32x32 patch at the exact center of the live video feed
 * so it runs smoothly at high frame rates even on mid-range Android phones.
 */
export function detectColorTargetInCenter(
  video: HTMLVideoElement | null,
  canvas: HTMLCanvasElement,
  opponents: PlayerState[],
  sensitivity = 1 // 0.6 strict .. 1.6 relaxed
): ColorDetectionResult {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return { matchedPlayer: null, confidence: 0, avgHex: '#000000' };
  }

  if (canvas.width !== SAMPLE_SIZE || canvas.height !== SAMPLE_SIZE) {
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { matchedPlayer: null, confidence: 0, avgHex: '#000000' };

  // Crop center region proportional to video dimensions (approx 11% of shorter axis)
  const cropSize = Math.max(24, Math.floor(Math.min(video.videoWidth, video.videoHeight) * 0.11));
  const sx = Math.floor((video.videoWidth - cropSize) / 2);
  const sy = Math.floor((video.videoHeight - cropSize) / 2);

  try {
    ctx.drawImage(video, sx, sy, cropSize, cropSize, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  } catch {
    return { matchedPlayer: null, confidence: 0, avgHex: '#000000' };
  }

  const data = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data;
  const totalPixels = SAMPLE_SIZE * SAMPLE_SIZE;

  const scores = new Map<string, number>();
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    sumR += r;
    sumG += g;
    sumB += b;

    const [h, s, v] = rgbToHsv(r, g, b);

    for (const opponent of opponents) {
      const spec = TARGET_COLOR_MAP[opponent.targetColor];
      if (!spec) continue;
      const tol = spec.hueTolerance * sensitivity;
      const minSat = Math.max(0.18, spec.minSat / sensitivity);
      const minVal = Math.max(0.12, spec.minVal / sensitivity);
      if (s >= minSat && v >= minVal && hueDistance(h, spec.hue) <= tol) {
        scores.set(opponent.id, (scores.get(opponent.id) ?? 0) + 1);
      }
    }
  }

  const avgR = Math.round(sumR / totalPixels);
  const avgG = Math.round(sumG / totalPixels);
  const avgB = Math.round(sumB / totalPixels);
  const avgHex = `#${avgR.toString(16).padStart(2, '0')}${avgG.toString(16).padStart(2, '0')}${avgB
    .toString(16)
    .padStart(2, '0')}`;

  if (opponents.length === 0) {
    return { matchedPlayer: null, confidence: 0, avgHex };
  }

  let bestPlayer: PlayerState | null = null;
  let bestCount = 0;
  for (const opponent of opponents) {
    const count = scores.get(opponent.id) ?? 0;
    if (count > bestCount) {
      bestCount = count;
      bestPlayer = opponent;
    }
  }

  const confidence = bestCount / totalPixels;
  const threshold = Math.max(0.14, 0.28 / sensitivity);

  return {
    matchedPlayer: confidence >= threshold ? bestPlayer : null,
    confidence,
    avgHex,
  };
}
