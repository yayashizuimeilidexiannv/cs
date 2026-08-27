import { clamp } from "./config.js";

const DISABLED_GRID = Object.freeze({
  enabled: false,
  interval: 0,
  step: 0,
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
});

export function stabilizeBeatGrid(beats, tempoInterval, duration = 8) {
  const source = (beats ?? [])
    .filter((beat) => Number.isFinite(Number(beat?.time)))
    .map((beat) => ({ ...beat, rawTime: Number(beat.time) }))
    .sort((left, right) => left.time - right.time);
  const interval = Number(tempoInterval);
  if (source.length < 5 || !Number.isFinite(interval) || interval < 0.28 || interval > 0.8) {
    return {
      beats: assignSequentialDownbeats(source),
      stats: { ...DISABLED_GRID, interval: round5(Number.isFinite(interval) ? interval : 0) },
    };
  }

  const full = evaluateGrid(source, interval, 1);
  const half = interval * 0.5 >= 0.14
    ? evaluateGrid(source, interval * 0.5, 2)
    : null;
  const best = half && half.score > full.score + 0.07 ? half : full;
  if (!best || best.score < 0.52) {
    return {
      beats: assignSequentialDownbeats(source),
      stats: {
        ...DISABLED_GRID,
        interval: round5(interval),
        step: round5(best?.step ?? interval),
        phase: round5(best?.phase ?? 0),
        score: round3(best?.score ?? 0),
        stepsPerBeat: best?.stepsPerBeat ?? 1,
        averageGridErrorMs: round3((best?.averageError ?? 0) * 1000),
        averageAdjustedErrorMs: round3((best?.averageError ?? 0) * 1000),
      },
    };
  }

  const adjusted = source.map((beat) => {
    const match = gridMatch(beat.time, best.phase, best.step);
    const confidence = alignmentConfidence(match.residual, best.tolerance);
    const strength = clamp(Number(beat.strength) || 0, 0, 1);
    const blend = strength >= 0.75 ? 0.08 : strength >= 0.50 ? 0.24 : 0.45;
    const maximumShift = strength >= 0.75 ? 0.008 : strength >= 0.50 ? 0.016 : 0.024;
    const timingShift = confidence < 0.35
      ? 0
      : clamp(match.residual * blend, -maximumShift, maximumShift);
    return {
      ...beat,
      rawStrength: strength,
      time: clamp(beat.time + timingShift, 0, duration),
      gridTime: clamp(match.time, 0, duration),
      gridIndex: match.index,
      gridConfidence: round3(confidence),
      timingShiftMs: round3(timingShift * 1000),
      phaseLocked: confidence >= 0.55,
    };
  });

  const filtered = adjusted.filter((beat) => !(
    beat.strength < 0.40
    && beat.gridConfidence < 0.18
    && Math.max(Number(beat.bass) || 0, Number(beat.mid) || 0, Number(beat.high) || 0) < 0.72
  ));
  const finalBeats = filtered.length >= 5 ? filtered : adjusted;
  const rejectedBeats = source.length - finalBeats.length;
  const barLength = Math.max(4, 4 * best.stepsPerBeat);
  const barOffset = chooseBarOffset(finalBeats, barLength);
  let lockedBeats = 0;
  let adjustedBeats = 0;
  let maximumShiftMs = 0;
  let maximumStrongShiftMs = 0;
  let adjustedError = 0;
  let weightSum = 0;

  for (const beat of finalBeats) {
    const residue = positiveModulo(beat.gridIndex - barOffset, barLength);
    beat.downbeat = residue === 0 && beat.gridConfidence >= 0.35;
    if (beat.downbeat) beat.strength = clamp(beat.strength + 0.08, 0, 1);
    if (beat.phaseLocked) lockedBeats += 1;
    if (Math.abs(beat.timingShiftMs) >= 0.5) adjustedBeats += 1;
    maximumShiftMs = Math.max(maximumShiftMs, Math.abs(beat.timingShiftMs));
    if ((beat.rawStrength ?? beat.strength) >= 0.75) {
      maximumStrongShiftMs = Math.max(maximumStrongShiftMs, Math.abs(beat.timingShiftMs));
    }
    const weight = 0.25 + clamp(Number(beat.strength) || 0, 0, 1) * 0.75;
    adjustedError += Math.abs(beat.gridTime - beat.time) * weight;
    weightSum += weight;
  }

  return {
    beats: finalBeats,
    stats: {
      enabled: true,
      interval: round5(interval),
      step: round5(best.step),
      phase: round5(best.phase),
      score: round3(best.score),
      stepsPerBeat: best.stepsPerBeat,
      barOffset,
      lockedBeats,
      adjustedBeats,
      rejectedBeats,
      maximumShiftMs: round3(maximumShiftMs),
      maximumStrongShiftMs: round3(maximumStrongShiftMs),
      averageGridErrorMs: round3(best.averageError * 1000),
      averageAdjustedErrorMs: round3(adjustedError / Math.max(1e-8, weightSum) * 1000),
    },
  };
}

function evaluateGrid(beats, step, stepsPerBeat) {
  let best = null;
  const tolerance = clamp(step * 0.18, 0.025, 0.055);
  for (const beat of beats) {
    const phase = positiveModulo(beat.time, step);
    let score = 0;
    let error = 0;
    let weightSum = 0;
    for (const sample of beats) {
      const match = gridMatch(sample.time, phase, step);
      const weight = 0.25 + clamp(Number(sample.strength) || 0, 0, 1) * 0.75;
      score += alignmentConfidence(match.residual, tolerance) * weight;
      error += Math.abs(match.residual) * weight;
      weightSum += weight;
    }
    const candidate = {
      phase,
      step,
      stepsPerBeat,
      tolerance,
      score: score / Math.max(1e-8, weightSum),
      averageError: error / Math.max(1e-8, weightSum),
    };
    if (!best || candidate.score > best.score) best = candidate;
  }
  return best;
}

function chooseBarOffset(beats, barLength) {
  let bestOffset = 0;
  let bestScore = -Infinity;
  for (let offset = 0; offset < barLength; offset += 1) {
    let score = 0;
    for (const beat of beats) {
      if (positiveModulo(beat.gridIndex - offset, barLength) !== 0) continue;
      const bass = clamp(Number(beat.bass) || 0, 0, 1);
      const kickBonus = beat.kind === "kick" ? 1.14 : 1;
      score += (0.25 + beat.strength * 0.45 + bass * 0.30)
        * beat.gridConfidence * kickBonus;
    }
    if (score > bestScore) {
      bestScore = score;
      bestOffset = offset;
    }
  }
  return bestOffset;
}

function assignSequentialDownbeats(beats) {
  return beats.map((beat, index) => {
    const downbeat = index % 4 === 0;
    return {
      ...beat,
      strength: downbeat ? clamp((Number(beat.strength) || 0) + 0.08, 0, 1) : beat.strength,
      rawStrength: Number(beat.rawStrength ?? beat.strength) || 0,
      downbeat,
      gridConfidence: 0,
      timingShiftMs: 0,
      phaseLocked: false,
    };
  });
}

function gridMatch(time, phase, step) {
  const roundedIndex = Math.round((time - phase) / step);
  const index = Object.is(roundedIndex, -0) ? 0 : roundedIndex;
  const gridTime = phase + index * step;
  return {
    index,
    time: gridTime,
    residual: gridTime - time,
  };
}

function alignmentConfidence(residual, tolerance) {
  const normalized = residual / Math.max(1e-8, tolerance);
  return Math.exp(-0.5 * normalized * normalized);
}

function positiveModulo(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function round5(value) {
  return Math.round(value * 100000) / 100000;
}
