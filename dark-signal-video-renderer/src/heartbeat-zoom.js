import { clamp } from "./config.js";

export function heartbeatScaleAt(event, frameIndex, config) {
  const gain = config.heartbeatIntensity ?? 1;
  if (!event || gain <= 0) return 1;
  const localFrame = clamp(
    frameIndex - event.startFrame,
    0,
    Math.max(1, event.frameCount - 1),
  );
  const progress = localFrame / Math.max(1, event.frameCount - 1);
  const safety = config.lowFlashMode ? 0.76 : 1;
  const amplitude = clamp(
    (0.026 + event.strength * 0.036) * gain * (config.intensity ?? 1) * safety,
    0,
    0.098,
  );

  if (progress < 0.12) {
    return lerp(1, 1.004, smoothstep(progress / 0.12));
  }
  if (progress < 0.28) {
    return lerp(1.004, 1 + amplitude, easeOutBack((progress - 0.12) / 0.16));
  }
  if (progress < 0.46) {
    return lerp(1 + amplitude, 1.010, smoothstep((progress - 0.28) / 0.18));
  }
  if (progress < 0.60) {
    return lerp(1.010, 1 + amplitude * 0.58, easeOutCubic((progress - 0.46) / 0.14));
  }
  return lerp(1 + amplitude * 0.58, 1, smoothstep((progress - 0.60) / 0.40));
}

export function applyHeartbeatZoom(frame, event, frameIndex, config, geometry = null) {
  const width = config.renderWidth;
  const height = config.renderHeight;
  const scale = heartbeatScaleAt(event, frameIndex, config);
  if (Math.abs(scale - 1) < 0.0005) return { frame, scale: 1 };

  const centerX = geometry?.center?.x ?? width * 0.5;
  const centerY = geometry?.center?.y ?? height * 0.48;
  const output = Buffer.allocUnsafe(frame.length);

  for (let y = 0; y < height; y += 1) {
    const sourceY = clamp((y - centerY) / scale + centerY, 0, height - 1);
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(height - 1, y0 + 1);
    const ty = sourceY - y0;
    for (let x = 0; x < width; x += 1) {
      const sourceX = clamp((x - centerX) / scale + centerX, 0, width - 1);
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(width - 1, x0 + 1);
      const tx = sourceX - x0;
      const target = (y * width + x) * 3;
      const topLeft = (y0 * width + x0) * 3;
      const topRight = (y0 * width + x1) * 3;
      const bottomLeft = (y1 * width + x0) * 3;
      const bottomRight = (y1 * width + x1) * 3;
      for (let channel = 0; channel < 3; channel += 1) {
        const top = frame[topLeft + channel] * (1 - tx)
          + frame[topRight + channel] * tx;
        const bottom = frame[bottomLeft + channel] * (1 - tx)
          + frame[bottomRight + channel] * tx;
        output[target + channel] = Math.round(top * (1 - ty) + bottom * ty);
      }
    }
  }

  return { frame: output, scale };
}

function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function easeOutCubic(value) {
  return 1 - Math.pow(1 - clamp(value, 0, 1), 3);
}

function easeOutBack(value) {
  const t = clamp(value, 0, 1);
  const overshoot = 1.18;
  return 1 + (overshoot + 1) * Math.pow(t - 1, 3)
    + overshoot * Math.pow(t - 1, 2);
}

function lerp(from, to, amount) {
  return from + (to - from) * amount;
}
