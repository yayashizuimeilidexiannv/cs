import { clamp, PALETTE } from "./config.js";
import { hash01 } from "./random.js";
import { poseFaceProtectionAt } from "./pose-geometry.js";

export function applyBeatEdgeWarp(frame, event, frameIndex, config, geometry = null) {
  const width = config.renderWidth;
  const height = config.renderHeight;
  const intensity = config.intensity ?? 1;
  const warpGain = config.edgeWarpIntensity ?? 1;
  const rgbGain = config.rgbSplitIntensity ?? 1;
  const colorGain = config.colorBoost ?? 1;
  const localFrame = clamp(frameIndex - event.startFrame, 0, Math.max(1, event.frameCount - 1));
  const progress = localFrame / Math.max(1, event.frameCount - 1);
  let envelope;
  if (progress <= 0.06) {
    envelope = progress / 0.06;
  } else if (progress <= 0.20) {
    envelope = 1;
  } else if (progress <= 0.78) {
    const decay = (progress - 0.20) / 0.58;
    envelope = 1 - decay * 0.58;
  } else {
    const tail = (progress - 0.78) / 0.22;
    envelope = 0.42 * Math.pow(1 - tail, 1.7);
  }
  const impact = Math.pow(envelope, 0.92) * event.strength * intensity;
  if (impact < 0.012 || (warpGain <= 0 && rgbGain <= 0)) {
    return { warpedPixels: 0, maximumOffset: 0, energy: 0 };
  }

  const source = Buffer.from(frame);
  const direction = event.direction || (hash01(event.startFrame * 37 + 11) > 0.5 ? 1 : -1);
  const safety = config.lowFlashMode ? 0.82 : 1;
  const maximumWarp = Math.max(1, Math.round((4 + event.strength * 18) * warpGain * impact * safety));
  const rgbOffset = Math.max(1, Math.round((3 + event.strength * 13) * rgbGain * impact * safety));
  const bandHeight = Math.max(3, Math.round(height * 0.018));
  const xMin = Math.max(2, Math.floor(width * 0.035));
  const xMax = Math.min(width - 2, Math.ceil(width * 0.965));
  let warpedPixels = 0;
  let maximumOffset = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const band = Math.floor(y / bandHeight);
    const key = event.startFrame * 131 + band * 71;
    const jitter = hash01(key) * 2 - 1;
    const wave = Math.sin(y * 0.095 + frameIndex * 0.73 + hash01(key + 19) * Math.PI * 2);
    const rowOffset = Math.round((jitter * 0.72 + wave * 0.38) * maximumWarp * direction);
    if (rowOffset === 0) continue;
    maximumOffset = Math.max(maximumOffset, Math.abs(rowOffset) + rgbOffset);

    for (let x = xMin; x < xMax; x += 1) {
      const left = (y * width + x - 2) * 3;
      const right = (y * width + x + 2) * 3;
      const above = ((y - 1) * width + x) * 3;
      const below = ((y + 1) * width + x) * 3;
      const horizontalEdge = Math.abs(lumaAt(source, right) - lumaAt(source, left));
      const verticalEdge = Math.abs(lumaAt(source, below) - lumaAt(source, above));
      const imageEdge = clamp((Math.max(horizontalEdge, verticalEdge) - 9) / 54, 0, 1);
      // Use only edges present in the source image. The person matte is reserved
      // for face protection and never contributes a synthetic silhouette line.
      const edge = imageEdge * 0.92;
      if (edge < 0.07) continue;

      const faceProtection = 1 - poseFaceProtectionAt(geometry, x, y) * 0.82;
      const alpha = clamp(edge * impact * (0.66 + warpGain * 0.34) * faceProtection, 0, 0.92);
      if (alpha < 0.018) continue;
      const warpX = clamp(x + rowOffset, 0, width - 1);
      const magentaX = clamp(warpX - rgbOffset * direction, 0, width - 1);
      const cyanX = clamp(warpX + rgbOffset * direction, 0, width - 1);
      const target = (y * width + x) * 3;
      const magenta = (y * width + magentaX) * 3;
      const cyan = (y * width + cyanX) * 3;
      const saturation = 1 + 0.16 * colorGain;
      const red = clampByte(source[magenta] * saturation + PALETTE.signalMagenta[0] * 0.055 * colorGain);
      const green = clampByte(source[cyan + 1] * saturation + PALETTE.signalCyan[1] * 0.035 * colorGain);
      const blue = clampByte(source[cyan + 2] * saturation + PALETTE.signalCyan[2] * 0.055 * colorGain);
      frame[target] = mix(frame[target], red, alpha);
      frame[target + 1] = mix(frame[target + 1], green, alpha * 0.9);
      frame[target + 2] = mix(frame[target + 2], blue, alpha);

      warpedPixels += 1;
    }
  }

  return {
    warpedPixels,
    maximumOffset,
    energy: warpedPixels * impact * (warpGain + rgbGain) * 0.5,
  };
}

// A peak-only macro glitch. Unlike the edge warp above, this deliberately shifts
// complete horizontal slices so the RGB separation is readable on a phone screen.
export function applyPeakGlitchBurst(frame, event, frameIndex, config, geometry = null) {
  const width = config.renderWidth;
  const height = config.renderHeight;
  const gain = config.peakGlitchIntensity ?? 1;
  if (gain <= 0) return { affectedPixels: 0, maximumSplit: 0, energy: 0 };

  const localFrame = clamp(frameIndex - event.startFrame, 0, Math.max(1, event.frameCount - 1));
  const progress = localFrame / Math.max(1, event.frameCount - 1);
  const attack = clamp(progress / 0.055, 0, 1);
  const release = Math.pow(clamp(1 - progress, 0, 1), 0.72);
  const strobe = 0.72 + 0.28 * Math.max(0, Math.sin(localFrame * 1.71));
  const envelope = attack * release * strobe;
  const safety = config.lowFlashMode ? 0.78 : 1;
  const intensity = (config.intensity ?? 1) * event.strength * gain * safety;
  const impact = clamp(envelope * intensity, 0, 1.45);
  if (impact < 0.025) return { affectedPixels: 0, maximumSplit: 0, energy: 0 };

  const source = Buffer.from(frame);
  const direction = event.direction || 1;
  const baseSplit = Math.max(4, Math.round(width * (0.024 + 0.034 * impact)));
  const bandHeight = Math.max(3, Math.round(height * 0.014));
  const colorGain = config.colorBoost ?? 1;
  let affectedPixels = 0;
  let maximumSplit = 0;

  for (let y = 0; y < height; y += 1) {
    const band = Math.floor(y / bandHeight);
    const key = event.startFrame * 193 + band * 83;
    const activeBand = hash01(key + Math.floor(localFrame / 2) * 17) < 0.68 + impact * 0.16;
    const signedJitter = (hash01(key + 7) * 2 - 1) * direction;
    const tear = activeBand
      ? Math.round(signedJitter * baseSplit * (0.55 + hash01(key + 11) * 1.35))
      : 0;
    const split = Math.max(2, Math.round(baseSplit * (0.68 + hash01(key + 13) * 0.62)));
    maximumSplit = Math.max(maximumSplit, Math.abs(tear) + split);
    const bandAlpha = activeBand ? clamp(0.34 + impact * 0.46, 0, 0.9) : impact * 0.16;

    for (let x = 1; x < width - 1; x += 1) {
      const regionWeight = 0.82;
      const faceProtection = 1 - poseFaceProtectionAt(geometry, x, y) * 0.62;
      const alpha = clamp(bandAlpha * regionWeight * faceProtection, 0, 0.88);
      if (alpha < 0.015) continue;

      const centerX = clamp(x + tear, 0, width - 1);
      const redX = clamp(centerX - split * direction, 0, width - 1);
      const cyanX = clamp(centerX + split * direction, 0, width - 1);
      const target = (y * width + x) * 3;
      const center = (y * width + centerX) * 3;
      const red = (y * width + redX) * 3;
      const cyan = (y * width + cyanX) * 3;
      const neon = 1 + colorGain * 0.12;
      frame[target] = mix(frame[target], source[red] * neon + 12 * colorGain, alpha);
      frame[target + 1] = mix(frame[target + 1], source[cyan + 1] * neon + 5 * colorGain, alpha * 0.92);
      frame[target + 2] = mix(frame[target + 2], source[cyan + 2] * neon + 13 * colorGain, alpha);

      // Retain a little luminance from the displaced centre so the subject remains readable.
      const coreAlpha = clamp(alpha * 0.20, 0, 0.16);
      frame[target] = mix(frame[target], source[center], coreAlpha);
      frame[target + 1] = mix(frame[target + 1], source[center + 1], coreAlpha);
      frame[target + 2] = mix(frame[target + 2], source[center + 2], coreAlpha);
      affectedPixels += 1;
    }

    // Avoid single-row neon accents: displaced RGB bands already provide the
    // peak hit and do not read as a graphic line laid over the footage.
  }

  return {
    affectedPixels,
    maximumSplit,
    energy: affectedPixels * impact,
  };
}

function lumaAt(frame, index) {
  return (frame[index] * 54 + frame[index + 1] * 183 + frame[index + 2] * 19) / 256;
}

function mix(base, value, alpha) {
  return clampByte(base * (1 - alpha) + value * alpha);
}

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}
