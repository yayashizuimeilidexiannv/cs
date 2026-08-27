import { clamp } from "./config.js";
import { stabilizeBeatGrid } from "./beat-grid.js";

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = clamp(Math.round((sorted.length - 1) * p), 0, sorted.length - 1);
  return sorted[index];
}

function normalizeByPercentile(values, lowP = 0.2, highP = 0.95) {
  const low = percentile(values, lowP);
  const high = percentile(values, highP);
  const range = Math.max(1e-8, high - low);
  return values.map((value) => clamp((value - low) / range, 0, 1));
}

export function createFallbackBeats(duration) {
  const beats = [];
  const interval = 0.5;
  const kinds = ["kick", "hat", "snare", "hat"];
  for (let time = 0.5, index = 0; time < duration - 0.15; time += interval, index += 1) {
    const downbeat = index % 4 === 0;
    beats.push({
      time,
      strength: downbeat ? 0.72 : index % 2 === 0 ? 0.58 : 0.46,
      downbeat,
      kind: kinds[index % kinds.length],
      bass: downbeat ? 0.78 : 0.34,
      mid: index % 2 === 0 ? 0.66 : 0.28,
      high: index % 2 === 1 ? 0.62 : 0.24,
    });
  }
  return beats;
}

export function analyzeAudioPcm(pcmBuffer, sampleRate, duration) {
  if (!pcmBuffer || pcmBuffer.length < sampleRate * 0.2) {
    return fallbackAudioAnalysis(duration);
  }

  const sampleCount = Math.floor(pcmBuffer.length / 2);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) samples[i] = pcmBuffer.readInt16LE(i * 2) / 32768;

  const bands = splitFrequencyBands(samples, sampleRate);
  const windowSize = 1024;
  const hopSize = 512;
  const detectionCompensation = hopSize / sampleRate * 0.5;
  const times = [];
  const overall = [];
  const lowEnergy = [];
  const midEnergy = [];
  const highEnergy = [];

  for (let start = 0; start + windowSize <= samples.length; start += hopSize) {
    times.push((start + windowSize * 0.5) / sampleRate);
    overall.push(windowRms(samples, start, windowSize));
    lowEnergy.push(windowRms(bands.low, start, windowSize));
    midEnergy.push(windowRms(bands.mid, start, windowSize));
    highEnergy.push(windowRms(bands.high, start, windowSize));
  }

  if (overall.length < 4 || percentile(overall, 0.95) < 1e-4) {
    return fallbackAudioAnalysis(duration);
  }

  const overallOnset = positiveFlux(overall, 8);
  const lowOnset = positiveFlux(lowEnergy, 7);
  const midOnset = positiveFlux(midEnergy, 7);
  const highOnset = positiveFlux(highEnergy, 5);
  const normOverall = normalizeByPercentile(overall);
  const normOverallOnset = normalizeByPercentile(overallOnset, 0.35, 0.98);
  const normLow = normalizeByPercentile(lowOnset, 0.35, 0.98);
  const normMid = normalizeByPercentile(midOnset, 0.35, 0.98);
  const normHigh = normalizeByPercentile(highOnset, 0.35, 0.98);
  const novelty = normOverallOnset.map((value, index) => clamp(
    value * 0.48
    + Math.max(normLow[index], normMid[index], normHigh[index]) * 0.34
    + normOverall[index] * 0.18,
    0,
    1,
  ));
  const threshold = Math.max(0.30, percentile(novelty, 0.76));

  const candidates = [];
  for (let i = 1; i < novelty.length - 1; i += 1) {
    if (
      novelty[i] >= threshold
      && novelty[i] >= novelty[i - 1]
      && novelty[i] >= novelty[i + 1]
      && times[i] < duration - 0.08
    ) {
      const bandValues = { kick: normLow[i], snare: normMid[i], hat: normHigh[i] };
      const kind = Object.entries(bandValues).sort((a, b) => b[1] - a[1])[0][0];
      candidates.push({
        time: clamp(times[i] - detectionCompensation, 0, duration),
        strength: novelty[i],
        kind,
        bass: normLow[i],
        mid: normMid[i],
        high: normHigh[i],
      });
    }
  }

  const tempoInterval = estimateBeatInterval(candidates);
  const minimumGap = clamp(tempoInterval * 0.42, 0.16, 0.28);
  const beats = suppressNearbyCandidates(candidates, minimumGap).slice(0, 22);
  const detected = beats.length >= 5;
  const stabilized = detected
    ? stabilizeBeatGrid(beats, tempoInterval, duration)
    : null;
  const finalBeats = detected ? stabilized.beats : createFallbackBeats(duration);
  const tempoBpm = detected ? Math.round(60 / tempoInterval) : 120;

  return {
    beats: finalBeats,
    hasAudio: true,
    tempoBpm,
    timingOffsetMs: Math.round(-detectionCompensation * 100000) / 100,
    beatGrid: stabilized?.stats ?? disabledBeatGrid(),
    envelope: times.map((time, index) => ({
      time,
      value: novelty[index],
      low: normLow[index],
      mid: normMid[index],
      high: normHigh[index],
    })),
  };
}

function splitFrequencyBands(samples, sampleRate) {
  const low = new Float32Array(samples.length);
  const mid = new Float32Array(samples.length);
  const high = new Float32Array(samples.length);
  const lowAlpha = 1 - Math.exp(-2 * Math.PI * 180 / sampleRate);
  const midAlpha = 1 - Math.exp(-2 * Math.PI * 3200 / sampleRate);
  let lowState = 0;
  let midState = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    lowState += lowAlpha * (sample - lowState);
    midState += midAlpha * (sample - midState);
    low[i] = lowState;
    mid[i] = midState - lowState;
    high[i] = sample - midState;
  }
  return { low, mid, high };
}

function windowRms(samples, start, size) {
  let sum = 0;
  for (let i = 0; i < size; i += 1) {
    const value = samples[start + i];
    sum += value * value;
  }
  return Math.sqrt(sum / size);
}

function positiveFlux(values, historyLength) {
  return values.map((value, index) => {
    const start = Math.max(0, index - historyLength);
    let baseline = 0;
    for (let i = start; i < index; i += 1) baseline += values[i];
    baseline /= Math.max(1, index - start);
    return Math.max(0, value - baseline);
  });
}

function estimateBeatInterval(candidates) {
  const bins = new Map();
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < Math.min(candidates.length, i + 5); j += 1) {
      let interval = candidates[j].time - candidates[i].time;
      while (interval < 0.30) interval *= 2;
      while (interval > 0.75) interval *= 0.5;
      if (interval < 0.30 || interval > 0.75) continue;
      const bucket = Math.round(interval / 0.02) * 0.02;
      const weight = candidates[i].strength * candidates[j].strength;
      bins.set(bucket, (bins.get(bucket) ?? 0) + weight);
    }
  }
  if (bins.size === 0) return 0.5;
  return [...bins.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function suppressNearbyCandidates(candidates, minimumGap) {
  const result = [];
  for (const candidate of candidates) {
    const previous = result.at(-1);
    if (!previous || candidate.time - previous.time >= minimumGap) result.push(candidate);
    else if (candidate.strength > previous.strength) result[result.length - 1] = candidate;
  }
  return result;
}
function fallbackAudioAnalysis(duration) {
  return {
    beats: createFallbackBeats(duration),
    hasAudio: false,
    envelope: [],
    tempoBpm: 120,
    timingOffsetMs: 0,
    beatGrid: disabledBeatGrid(),
  };
}

function disabledBeatGrid() {
  return {
    enabled: false,
    interval: 0.5,
    step: 0.5,
    phase: 0,
    score: 0,
    stepsPerBeat: 1,
    barOffset: 0,
    lockedBeats: 0,
    adjustedBeats: 0,
    rejectedBeats: 0,
    maximumShiftMs: 0,
    maximumStrongShiftMs: 0,
    averageGridErrorMs: 0,
    averageAdjustedErrorMs: 0,
  };
}

