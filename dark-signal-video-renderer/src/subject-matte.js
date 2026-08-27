import { clamp } from "./config.js";

export function buildTemporalMattes(buffer, config, sceneCuts = []) {
  const width = config.analysisWidth;
  const height = config.analysisHeight;
  const frameSize = width * height;
  const frameCount = Math.floor(buffer.length / frameSize);
  const rawMasks = [];
  const cutFrames = new Set(sceneCuts.map((cut) => cut.frameIndex));

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const current = frameSlice(buffer, frameIndex, frameSize);
    const previousIndex = cutFrames.has(frameIndex) ? frameIndex : Math.max(0, frameIndex - 1);
    const nextIndex = cutFrames.has(frameIndex + 1) ? frameIndex : Math.min(frameCount - 1, frameIndex + 1);
    const previous = frameSlice(buffer, previousIndex, frameSize);
    const next = frameSlice(buffer, nextIndex, frameSize);
    const mask = new Uint8Array(frameSize);

    for (let y = 2; y < height - 2; y += 1) {
      const row = y * width;
      for (let x = 2; x < width - 2; x += 1) {
        const index = row + x;
        const temporalDiff = Math.max(
          Math.abs(current[index] - previous[index]),
          Math.abs(next[index] - current[index]),
        );
        const localContrast = Math.abs(
          current[index]
          - (current[index - 2] + current[index + 2] + current[index - width * 2] + current[index + width * 2]) * 0.25,
        );
        const score = temporalDiff * 1.65 + localContrast * 0.28;
        if (score > 20) mask[index] = clamp(Math.round((score - 20) * 7), 0, 255);
      }
    }
    rawMasks.push(erode3(dilate3(mask, width, height), width, height));
  }

  return buildMatteSequence(rawMasks, config, {
    provider: "temporal",
    persistence: 0.72,
    nextWeight: 0.34,
    bodyPrior: true,
    sceneCuts,
  });
}

export function buildMatteSequence(rawMasks, config, settings = {}) {
  const width = config.analysisWidth;
  const height = config.analysisHeight;
  const frameSize = width * height;
  const frameCount = rawMasks.length;
  const {
    provider = "unknown",
    persistence = 0.58,
    nextWeight = 0.18,
    bodyPrior = false,
    sceneCuts = [],
  } = settings;
  const mattes = [];
  const boxes = [];
  let previousMatte = null;
  let previousBox = null;
  let confidenceSum = 0;
  const cutFrames = new Set(sceneCuts.map((cut) => cut.frameIndex));

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    if (cutFrames.has(frameIndex)) {
      previousMatte = null;
      previousBox = null;
    }
    const current = rawMasks[frameIndex];
    const next = cutFrames.has(frameIndex + 1)
      ? current : rawMasks[Math.min(frameCount - 1, frameIndex + 1)];
    const temporal = new Uint8Array(frameSize);
    for (let i = 0; i < frameSize; i += 1) {
      const persisted = previousMatte ? previousMatte[i] * persistence : 0;
      temporal[i] = clamp(Math.round(Math.max(current[i], next[i] * nextWeight, persisted)), 0, 255);
    }

    let box = findMaskBox(temporal, width, height, provider === "neural" ? 64 : 42);
    if (!box || box.area > width * height * 0.72) {
      box = previousBox ?? centeredFallbackBox(width, height);
    } else {
      box = expandBox(box, width, height, 0.12);
      if (previousBox) box = smoothBox(previousBox, box, 0.36);
    }
    if (bodyPrior) addBodyPrior(temporal, box, width, height);
    const softened = boxBlur3(temporal, width, height);
    const confidence = maskConfidence(softened, box, width);
    confidenceSum += confidence;
    mattes.push(softened);
    boxes.push({
      ...box,
      confidence,
      face: estimateFaceBox(box, width, height),
    });
    previousMatte = softened;
    previousBox = box;
  }

  return {
    width,
    height,
    fps: config.analysisFps,
    frames: mattes,
    boxes,
    stats: {
      provider,
      frameCount,
      averageConfidence: frameCount > 0 ? confidenceSum / frameCount : 0,
      sceneCutCount: sceneCuts.length,
    },
  };
}

export function matteAt(sequence, renderFrameIndex, renderFps) {
  if (!sequence || sequence.frames.length === 0) return null;
  const time = renderFrameIndex / renderFps;
  const index = clamp(Math.round(time * sequence.fps), 0, sequence.frames.length - 1);
  return {
    mask: sequence.frames[index],
    box: sequence.boxes[index],
    provider: sequence.stats?.provider ?? "unknown",
    width: sequence.width,
    height: sequence.height,
  };
}

export function sampleMatte(matte, x, y, renderWidth, renderHeight) {
  if (!matte) return 0;
  const mx = clamp(Math.floor(x * matte.width / renderWidth), 0, matte.width - 1);
  const my = clamp(Math.floor(y * matte.height / renderHeight), 0, matte.height - 1);
  return matte.mask[my * matte.width + mx] / 255;
}

export function isFacePixel(matte, x, y, renderWidth, renderHeight) {
  if (!matte?.box?.face) return false;
  const mx = x * matte.width / renderWidth;
  const my = y * matte.height / renderHeight;
  const face = matte.box.face;
  return mx >= face.x0 && mx <= face.x1 && my >= face.y0 && my <= face.y1;
}

function frameSlice(buffer, frameIndex, frameSize) {
  return buffer.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
}

function dilate3(input, width, height) {
  const output = new Uint8Array(input.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      let max = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          max = Math.max(max, input[index + dy * width + dx]);
        }
      }
      output[index] = max;
    }
  }
  return output;
}

function erode3(input, width, height) {
  const output = new Uint8Array(input.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      let min = 255;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          min = Math.min(min, input[index + dy * width + dx]);
        }
      }
      output[index] = min;
    }
  }
  return output;
}

function boxBlur3(input, width, height) {
  const output = new Uint8Array(input.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          sum += input[index + dy * width + dx];
        }
      }
      output[index] = Math.round(sum / 9);
    }
  }
  return output;
}

function findMaskBox(mask, width, height, threshold) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let active = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] < threshold) continue;
      active += 1;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (active < width * height * 0.002) return null;
  return { x0, y0, x1, y1, area: Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1)) };
}

function centeredFallbackBox(width, height) {
  return {
    x0: Math.round(width * 0.22),
    y0: Math.round(height * 0.07),
    x1: Math.round(width * 0.78),
    y1: Math.round(height * 0.94),
    area: width * height * 0.49,
  };
}

function expandBox(box, width, height, ratio) {
  const boxWidth = box.x1 - box.x0 + 1;
  const boxHeight = box.y1 - box.y0 + 1;
  const dx = boxWidth * ratio;
  const dy = boxHeight * ratio;
  const x0 = clamp(Math.round(box.x0 - dx), 0, width - 1);
  const y0 = clamp(Math.round(box.y0 - dy), 0, height - 1);
  const x1 = clamp(Math.round(box.x1 + dx), 0, width - 1);
  const y1 = clamp(Math.round(box.y1 + dy), 0, height - 1);
  return { x0, y0, x1, y1, area: (x1 - x0 + 1) * (y1 - y0 + 1) };
}

function smoothBox(previous, current, alpha) {
  const mix = (a, b) => Math.round(a * (1 - alpha) + b * alpha);
  const x0 = mix(previous.x0, current.x0);
  const y0 = mix(previous.y0, current.y0);
  const x1 = mix(previous.x1, current.x1);
  const y1 = mix(previous.y1, current.y1);
  return { x0, y0, x1, y1, area: (x1 - x0 + 1) * (y1 - y0 + 1) };
}

function addBodyPrior(mask, box, width, height) {
  const centerX = (box.x0 + box.x1) * 0.5;
  const centerY = (box.y0 + box.y1) * 0.5;
  const radiusX = Math.max(3, (box.x1 - box.x0) * 0.42);
  const radiusY = Math.max(3, (box.y1 - box.y0) * 0.48);
  for (let y = box.y0; y <= box.y1; y += 1) {
    for (let x = box.x0; x <= box.x1; x += 1) {
      const dx = (x - centerX) / radiusX;
      const dy = (y - centerY) / radiusY;
      const distance = dx * dx + dy * dy;
      if (distance > 1) continue;
      const prior = Math.round((1 - distance) * 72);
      const index = y * width + x;
      mask[index] = Math.max(mask[index], prior);
    }
  }
}

function estimateFaceBox(box, width, height) {
  const boxWidth = box.x1 - box.x0;
  const boxHeight = box.y1 - box.y0;
  return {
    x0: clamp(box.x0 + boxWidth * 0.26, 0, width - 1),
    x1: clamp(box.x1 - boxWidth * 0.26, 0, width - 1),
    y0: clamp(box.y0, 0, height - 1),
    y1: clamp(box.y0 + boxHeight * 0.23, 0, height - 1),
  };
}

function maskConfidence(mask, box, width) {
  let sum = 0;
  let count = 0;
  for (let y = box.y0; y <= box.y1; y += 2) {
    for (let x = box.x0; x <= box.x1; x += 2) {
      sum += mask[y * width + x];
      count += 1;
    }
  }
  return count > 0 ? sum / count / 255 : 0;
}

