import { clamp } from "./config.js";

export function analyzeGrayFrames(buffer, config) {
  const { analysisWidth: width, analysisHeight: height, analysisFps: fps } = config;
  const frameSize = width * height;
  const frameCount = Math.floor(buffer.length / frameSize);
  const samples = [];
  let previous = null;
  let previousCentroidX = width * 0.5;
  let previousCentroidY = height * 0.5;

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const frame = buffer.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
    if (!previous) {
      samples.push({
        time: frameIndex / fps,
        energy: 0,
        direction: 0,
        vectorX: 0,
        vectorY: 0,
        coherence: 0,
      });
      previous = Buffer.from(frame);
      continue;
    }

    let diffSum = 0;
    let activeWeight = 0;
    let weightedX = 0;
    let weightedY = 0;
    let sampleTotal = 0;
    const xMin = Math.floor(width * 0.12);
    const xMax = Math.floor(width * 0.88);
    const yMin = Math.floor(height * 0.04);
    const yMax = Math.floor(height * 0.96);

    for (let y = yMin; y < yMax; y += 2) {
      const row = y * width;
      for (let x = xMin; x < xMax; x += 2) {
        const index = row + x;
        const diff = Math.abs(frame[index] - previous[index]);
        diffSum += diff;
        sampleTotal += 1;
        if (diff > 14) {
          const weight = diff - 14;
          activeWeight += weight;
          weightedX += x * weight;
          weightedY += y * weight;
        }
      }
    }

    const rawEnergy = diffSum / Math.max(1, sampleTotal) / 42;
    const centroidX = activeWeight > 0 ? weightedX / activeWeight : previousCentroidX;
    const centroidY = activeWeight > 0 ? weightedY / activeWeight : previousCentroidY;
    const vectorX = clamp((centroidX - previousCentroidX) / (width * 0.08), -1, 1);
    const vectorY = clamp((centroidY - previousCentroidY) / (height * 0.08), -1, 1);
    const coherence = clamp(activeWeight / Math.max(1, diffSum), 0, 1);
    samples.push({
      time: frameIndex / fps,
      energy: clamp(rawEnergy, 0, 1),
      direction: vectorX,
      vectorX,
      vectorY,
      coherence,
    });
    previousCentroidX = centroidX;
    previousCentroidY = centroidY;
    previous = Buffer.from(frame);
  }

  for (let i = 1; i < samples.length - 1; i += 1) {
    samples[i].energy = (
      samples[i - 1].energy * 0.2
      + samples[i].energy * 0.6
      + samples[i + 1].energy * 0.2
    );
    samples[i].vectorX = clamp(
      samples[i - 1].vectorX * 0.18
      + samples[i].vectorX * 0.64
      + samples[i + 1].vectorX * 0.18,
      -1,
      1,
    );
    samples[i].vectorY = clamp(
      samples[i - 1].vectorY * 0.18
      + samples[i].vectorY * 0.64
      + samples[i + 1].vectorY * 0.18,
      -1,
      1,
    );
    samples[i].direction = samples[i].vectorX;
  }
  normalizeMotion(samples);
  return samples;
}

function normalizeMotion(samples) {
  const values = samples.map((sample) => sample.energy).sort((a, b) => a - b);
  if (values.length === 0) return;
  const low = values[Math.floor(values.length * 0.2)] ?? 0;
  const high = values[Math.floor(values.length * 0.95)] ?? 1;
  const range = Math.max(0.05, high - low);
  for (const sample of samples) {
    sample.energy = clamp((sample.energy - low) / range, 0, 1);
  }
}

export function motionAt(samples, time) {
  if (samples.length === 0) return {
    energy: 0.35,
    direction: 0,
    vectorX: 0,
    vectorY: 0,
    coherence: 0,
  };
  let closest = samples[0];
  let distance = Math.abs(closest.time - time);
  for (const sample of samples) {
    const nextDistance = Math.abs(sample.time - time);
    if (nextDistance < distance) {
      closest = sample;
      distance = nextDistance;
    }
  }
  return closest;
}

