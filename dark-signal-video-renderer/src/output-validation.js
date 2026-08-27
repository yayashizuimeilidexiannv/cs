import fs from "node:fs/promises";
import { extractValidationGrayFrames, probeInput } from "./ffmpeg.js";

export async function validateRenderedOutput({
  outputPath,
  config,
  inputInfo,
  renderResult,
  onStatus = () => {},
}) {
  onStatus("Validating encoded output");
  const [stat, probe, sample] = await Promise.all([
    fs.stat(outputPath),
    probeInput(outputPath),
    extractValidationGrayFrames(outputPath, renderResult.duration),
  ]);
  const frameMetrics = analyzeValidationFrames(sample.buffer, sample);
  const report = evaluateOutputQuality({
    fileSize: stat.size,
    probe,
    frameMetrics,
    config,
    inputInfo,
    renderResult,
  });
  if (!report.passed) {
    const error = new Error(`Output validation failed: ${report.errors.join("; ")}`);
    error.code = "OUTPUT_VALIDATION_FAILED";
    error.report = report;
    throw error;
  }
  return report;
}

export function analyzeValidationFrames(grayBuffer, options = {}) {
  const width = options.width ?? 64;
  const height = options.height ?? 114;
  const fps = options.fps ?? 4;
  const frameSize = width * height;
  const frameCount = Math.floor(grayBuffer.length / frameSize);
  let lumaSum = 0;
  let contrastSum = 0;
  let blankFrames = 0;
  let consecutiveBlankFrames = 0;
  let maximumConsecutiveBlankFrames = 0;

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const offset = frameIndex * frameSize;
    let sum = 0;
    let squaredSum = 0;
    let samples = 0;
    for (let pixel = 0; pixel < frameSize; pixel += 4) {
      const value = grayBuffer[offset + pixel];
      sum += value;
      squaredSum += value * value;
      samples += 1;
    }
    const mean = sum / Math.max(1, samples);
    const variance = Math.max(0, squaredSum / Math.max(1, samples) - mean * mean);
    const contrast = Math.sqrt(variance);
    const blank = mean <= 2 && contrast <= 1;
    lumaSum += mean;
    contrastSum += contrast;
    blankFrames += blank ? 1 : 0;
    consecutiveBlankFrames = blank ? consecutiveBlankFrames + 1 : 0;
    maximumConsecutiveBlankFrames = Math.max(maximumConsecutiveBlankFrames, consecutiveBlankFrames);
  }

  return {
    sampleFps: fps,
    sampleWidth: width,
    sampleHeight: height,
    sampledFrames: frameCount,
    averageLuma: round3(frameCount > 0 ? lumaSum / frameCount : 0),
    averageContrast: round3(frameCount > 0 ? contrastSum / frameCount : 0),
    blankFrames,
    blankFrameRatio: round3(frameCount > 0 ? blankFrames / frameCount : 1),
    maximumConsecutiveBlankFrames,
  };
}

export function evaluateOutputQuality({
  fileSize,
  probe,
  frameMetrics,
  config,
  inputInfo,
  renderResult,
}) {
  const errors = [];
  const warnings = [];
  const durationTolerance = Math.max(0.18, 3 / config.fps);
  const expectedFrames = Math.round(renderResult.duration * config.fps);
  const expectedSamples = renderResult.duration * frameMetrics.sampleFps;

  if (fileSize < 100_000) errors.push(`encoded file is too small (${fileSize} bytes)`);
  if (!Number.isFinite(probe.duration)) errors.push("encoded duration is unavailable");
  else if (Math.abs(probe.duration - renderResult.duration) > durationTolerance) {
    errors.push(`duration drift is ${round3(probe.duration - renderResult.duration)}s`);
  }
  if (probe.width !== config.outputWidth || probe.height !== config.outputHeight) {
    errors.push(`resolution is ${probe.width}x${probe.height}, expected ${config.outputWidth}x${config.outputHeight}`);
  }
  if (!Number.isFinite(probe.fps) || Math.abs(probe.fps - config.fps) > 0.5) {
    errors.push(`frame rate is ${probe.fps ?? "unknown"}, expected ${config.fps}`);
  }
  if (inputInfo.hasAudio && !probe.hasAudio) errors.push("input audio was not preserved");
  if (Math.abs(renderResult.frameCount - expectedFrames) > 2) {
    errors.push(`rendered ${renderResult.frameCount} frames, expected about ${expectedFrames}`);
  }
  if (frameMetrics.sampledFrames < expectedSamples * 0.72) {
    errors.push(`validation decoded only ${frameMetrics.sampledFrames} sample frames`);
  }
  if (frameMetrics.blankFrameRatio > 0.35) {
    errors.push(`${Math.round(frameMetrics.blankFrameRatio * 100)}% of sampled frames are blank`);
  }
  const allowedBlankRun = Math.max(2, Math.ceil(frameMetrics.sampleFps * 0.75));
  if (frameMetrics.maximumConsecutiveBlankFrames > allowedBlankRun) {
    errors.push(`blank-frame run lasts ${frameMetrics.maximumConsecutiveBlankFrames} samples`);
  }
  if (frameMetrics.averageLuma < 8) warnings.push("average image level is extremely dark");
  if (frameMetrics.averageLuma > 220) warnings.push("average image level is extremely bright");
  if (frameMetrics.averageContrast < 4) warnings.push("sampled frames have very low contrast");

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    fileSize,
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasAudio: probe.hasAudio,
    ...frameMetrics,
  };
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}
