import { clamp } from "./config.js";

export function detectSceneCuts(grayBuffer, config) {
  const width = config.analysisWidth;
  const height = config.analysisHeight;
  const fps = config.analysisFps;
  const frameSize = width * height;
  const frameCount = Math.floor(grayBuffer.length / frameSize);
  if (frameCount < 2) return [];

  const scores = [];
  let previous = grayBuffer.subarray(0, frameSize);
  let previousHistogram = histogram16(previous);
  for (let frameIndex = 1; frameIndex < frameCount; frameIndex += 1) {
    const frame = grayBuffer.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
    const histogram = histogram16(frame);
    let absoluteDifference = 0;
    let samples = 0;
    for (let y = 0; y < height; y += 3) {
      for (let x = 0; x < width; x += 3) {
        const index = y * width + x;
        absoluteDifference += Math.abs(frame[index] - previous[index]);
        samples += 1;
      }
    }
    let histogramDistance = 0;
    for (let bin = 0; bin < histogram.length; bin += 1) {
      histogramDistance += Math.abs(histogram[bin] - previousHistogram[bin]);
    }
    histogramDistance *= 0.5;
    const frameDifference = absoluteDifference / Math.max(1, samples) / 255;
    scores.push({
      frameIndex,
      time: frameIndex / fps,
      score: clamp(histogramDistance * 0.62 + frameDifference * 0.72, 0, 1),
      frameDifference,
      histogramDistance,
    });
    previous = frame;
    previousHistogram = histogram;
  }

  const scoreValues = scores.map((sample) => sample.score);
  const baseline = median(scoreValues);
  const deviation = median(scoreValues.map((score) => Math.abs(score - baseline)));
  const threshold = clamp(baseline + Math.max(0.16, deviation * 5.5), 0.24, 0.66);
  const minimumGap = Math.max(2, Math.round(fps * 0.45));
  const cuts = [];
  let lastCut = -minimumGap;
  for (const sample of scores) {
    if (sample.frameIndex - lastCut < minimumGap) continue;
    if (sample.score < threshold || sample.frameDifference < 0.16) continue;
    cuts.push({ ...sample, threshold });
    lastCut = sample.frameIndex;
  }
  return cuts;
}

function histogram16(frame) {
  const histogram = new Float32Array(16);
  for (let index = 0; index < frame.length; index += 4) {
    histogram[Math.min(15, frame[index] >> 4)] += 1;
  }
  const total = Math.max(1, histogram.reduce((sum, value) => sum + value, 0));
  for (let bin = 0; bin < histogram.length; bin += 1) histogram[bin] /= total;
  return histogram;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) * 0.5 : sorted[middle];
}
