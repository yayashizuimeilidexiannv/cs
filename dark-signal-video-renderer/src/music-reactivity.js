import { clamp } from "./config.js";

const ZERO_REACTIVITY = Object.freeze({
  value: 0,
  low: 0,
  mid: 0,
  high: 0,
  kick: 0,
  snare: 0,
  hat: 0,
  pulse: 0,
  accent: 0,
});

export function buildMusicReactivity(audio, config) {
  const fps = Math.max(1, Number(config?.fps) || 30);
  const duration = Math.max(0.001, Number(config?.duration) || 8);
  const frameCount = Math.max(1, Math.round(duration * fps));
  const frames = Array.from({ length: frameCount }, (_, frameIndex) => {
    const time = frameIndex / fps;
    const continuous = sampleEnvelope(audio?.envelope ?? [], time);
    const continuousPresence = audio?.hasAudio ? 1 : 0;
    return {
      kick: softGate(continuous.low, 0.34) * 0.12 * continuousPresence,
      snare: softGate(continuous.mid, 0.36) * 0.10 * continuousPresence,
      hat: softGate(continuous.high, 0.42) * 0.08 * continuousPresence,
      pulse: softGate(continuous.value, 0.42) * 0.035 * continuousPresence,
      accent: 0,
    };
  });

  for (const beat of audio?.beats ?? []) {
    addBeatPulse(frames, beat, fps);
  }

  let reactiveFrames = 0;
  let maximumPulse = 0;
  let kickEnergy = 0;
  let snareEnergy = 0;
  let hatEnergy = 0;
  let accentEnergy = 0;
  for (const frame of frames) {
    frame.kick = clamp(frame.kick, 0, 1);
    frame.snare = clamp(frame.snare, 0, 1);
    frame.hat = clamp(frame.hat, 0, 1);
    frame.accent = clamp(frame.accent, 0, 1);
    frame.pulse = clamp(Math.max(
      frame.pulse,
      frame.kick * 0.88 + frame.snare * 0.72 + frame.hat * 0.45 + frame.accent * 0.12,
    ), 0, 1);
    if (frame.pulse < 0.012) frame.pulse = 0;
    if (frame.pulse >= 0.06) reactiveFrames += 1;
    maximumPulse = Math.max(maximumPulse, frame.pulse);
    kickEnergy += frame.kick / fps;
    snareEnergy += frame.snare / fps;
    hatEnergy += frame.hat / fps;
    accentEnergy += frame.accent / fps;
  }

  const bandEnergies = { kick: kickEnergy, snare: snareEnergy, hat: hatEnergy };
  const dominantBand = Object.entries(bandEnergies)
    .sort((left, right) => right[1] - left[1])[0]?.[0] ?? "kick";
  return {
    fps,
    frames,
    stats: {
      source: audio?.hasAudio ? "detected" : "fallback",
      frameCount,
      reactiveFrames,
      maximumPulse: round3(maximumPulse),
      kickEnergy: round3(kickEnergy),
      snareEnergy: round3(snareEnergy),
      hatEnergy: round3(hatEnergy),
      accentEnergy: round3(accentEnergy),
      dominantBand,
    },
  };
}

export function musicReactivityAt(sequence, frameIndex) {
  if (!sequence?.frames?.length) return ZERO_REACTIVITY;
  const index = clamp(Math.round(Number(frameIndex) || 0), 0, sequence.frames.length - 1);
  return sequence.frames[index] ?? ZERO_REACTIVITY;
}

function addBeatPulse(frames, beat, fps) {
  const kind = ["kick", "snare", "hat"].includes(beat?.kind) ? beat.kind : "snare";
  const releaseSeconds = kind === "kick" ? 0.30 : kind === "snare" ? 0.22 : 0.13;
  const attackSeconds = kind === "hat" ? 0.018 : 0.034;
  const beatTime = Number(beat?.time) || 0;
  const startFrame = Math.max(0, Math.floor((beatTime - attackSeconds) * fps));
  const endFrame = Math.min(frames.length - 1, Math.ceil((beatTime + releaseSeconds) * fps));
  const strength = clamp(Number(beat?.strength) || 0, 0, 1);
  const bandValue = kind === "kick" ? beat?.bass : kind === "snare" ? beat?.mid : beat?.high;
  const spectralStrength = clamp(strength * 0.68 + (Number(bandValue) || strength) * 0.32, 0, 1);

  for (let frameIndex = startFrame; frameIndex <= endFrame; frameIndex += 1) {
    const delta = frameIndex / fps - beatTime;
    const envelope = delta < 0
      ? clamp(1 + delta / attackSeconds, 0, 1)
      : Math.exp(-4.6 * delta / releaseSeconds);
    if (envelope < 0.012) continue;
    const value = envelope * spectralStrength;
    frames[frameIndex][kind] = Math.max(frames[frameIndex][kind], value);
    const highPresence = softGate(Number(beat?.high) || 0, 0.52);
    const spectralHat = envelope * strength * highPresence * 0.28;
    frames[frameIndex].hat = Math.max(frames[frameIndex].hat, spectralHat);
    if (beat?.downbeat) {
      frames[frameIndex].accent = Math.max(frames[frameIndex].accent, envelope * strength);
    }
  }
}

function sampleEnvelope(envelope, time) {
  if (!envelope.length) return ZERO_REACTIVITY;
  let rightIndex = envelope.findIndex((sample) => sample.time >= time);
  if (rightIndex < 0) rightIndex = envelope.length - 1;
  const right = envelope[rightIndex];
  const left = envelope[Math.max(0, rightIndex - 1)];
  const span = Math.max(1e-6, Number(right.time) - Number(left.time));
  const mix = clamp((time - Number(left.time)) / span, 0, 1);
  const interpolate = (key) => (
    (Number(left[key]) || 0) * (1 - mix) + (Number(right[key]) || 0) * mix
  );
  return {
    value: interpolate("value"),
    low: interpolate("low"),
    mid: interpolate("mid"),
    high: interpolate("high"),
  };
}

function softGate(value, threshold) {
  const normalized = clamp((Number(value) - threshold) / Math.max(0.001, 1 - threshold), 0, 1);
  return normalized * normalized;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}
