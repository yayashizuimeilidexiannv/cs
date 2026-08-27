import { clamp } from "./config.js";
import { motionAt } from "./motion-analysis.js";
import { poseKineticsAt } from "./pose-analysis.js";

function sectionImportance(time, duration) {
  const normalized = time / duration;
  if (normalized < 0.18) return 0.42 + normalized * 0.65;
  if (normalized < 0.68) return 0.48 + normalized * 0.25;
  if (normalized < 0.84) return 1;
  return clamp((1 - normalized) / 0.16, 0.2, 1);
}

export function temporalDensityAt(time, duration, peakTime = duration * 0.74) {
  const safeDuration = Math.max(0.001, duration);
  const normalized = clamp(time / safeDuration, 0, 1);
  const peak = clamp(peakTime / safeDuration, 0.56, 0.88);
  const peakLead = Math.max(0.42, peak - 0.12);
  const peakAttack = Math.max(peakLead + 0.02, peak - 0.035);
  const peakRelease = Math.min(0.94, peak + 0.075);
  const resolve = Math.min(0.96, peak + 0.18);

  if (normalized < 0.14) {
    return lerp(0.62, 0.78, smoothstep(normalized / 0.14));
  }
  if (normalized < peakLead) {
    return lerp(0.78, 0.90, smoothstep((normalized - 0.14) / Math.max(0.01, peakLead - 0.14)));
  }
  if (normalized < peakAttack) {
    return lerp(0.84, 0.96, smoothstep((normalized - peakLead) / Math.max(0.01, peakAttack - peakLead)));
  }
  if (normalized < peak) {
    return lerp(0.96, 1.2, smoothstep((normalized - peakAttack) / Math.max(0.01, peak - peakAttack)));
  }
  if (normalized < peakRelease) {
    return lerp(1.2, 0.78, smoothstep((normalized - peak) / Math.max(0.01, peakRelease - peak)));
  }
  if (normalized < resolve) {
    return lerp(0.78, 0.56, smoothstep((normalized - peakRelease) / Math.max(0.01, resolve - peakRelease)));
  }
  return lerp(0.56, 0.28, smoothstep((normalized - resolve) / Math.max(0.01, 1 - resolve)));
}

export function resolveEventVector(event, fallbackDirection = 1) {
  const poseX = Number(event?.pose?.vectorX ?? 0);
  const poseY = Number(event?.pose?.vectorY ?? 0);
  const motionX = Number(event?.motion?.vectorX ?? event?.motion?.direction ?? 0);
  const motionY = Number(event?.motion?.vectorY ?? 0);
  const poseMagnitude = Math.hypot(poseX, poseY);
  const motionMagnitude = Math.hypot(motionX, motionY);
  if (poseMagnitude >= 0.04) {
    return {
      x: clamp(poseX, -1, 1),
      y: clamp(poseY, -1, 1),
      direction: Math.abs(poseX) >= 0.04 ? Math.sign(poseX) : Math.sign(fallbackDirection || 1),
      source: "pose",
      coherence: clamp(event?.pose?.energy ?? 0, 0, 1),
    };
  }
  if (motionMagnitude >= 0.04) {
    return {
      x: clamp(motionX, -1, 1),
      y: clamp(motionY, -1, 1),
      direction: Math.abs(motionX) >= 0.04 ? Math.sign(motionX) : Math.sign(fallbackDirection || 1),
      source: "motion",
      coherence: clamp(event?.motion?.coherence ?? 0, 0, 1),
    };
  }
  return {
    x: 0,
    y: 0,
    direction: fallbackDirection === 0 ? 0 : Math.sign(fallbackDirection),
    source: "fallback",
    coherence: 0,
  };
}

export function scheduleEvents(audio, motionSamples, config, poses = null) {
  const hasPose = poses?.stats?.provider === "movenet";
  const combined = audio.beats
    .filter((beat) => beat.time > 0.20 && beat.time < config.duration - 0.35)
    .map((beat) => {
      const motion = motionAt(motionSamples, beat.time);
      const pose = poseKineticsAt(poses, beat.time);
      const strength = clamp(
        (hasPose ? 0.54 : 0.58) * beat.strength
        + (hasPose ? 0.22 : 0.32) * motion.energy
        + (hasPose ? 0.16 : 0) * pose.energy
        + (hasPose ? 0.08 : 0.10) * sectionImportance(beat.time, config.duration),
        0,
        1,
      );
      return { ...beat, motion, pose, strength };
    });

  const peakCandidates = combined.filter(
    (event) => event.time >= config.duration * 0.62 && event.time <= config.duration * 0.86,
  );
  const peakPool = peakCandidates.length > 0 ? peakCandidates : combined;
  const peak = peakPool.reduce(
    (best, event) => (!best || event.strength > best.strength ? event : best),
    null,
  );

  const events = [
    makeEvent("boot", 0.03, 0.58, 0.48, 0, config),
    makeEvent("bodyScan", 0.22, 0.86, 0.66, 0, config),
  ];
  let lastMajor = -10;
  let lastMedium = -10;
  let majorCount = 0;
  let mediumCount = 0;
  let chargeCount = 0;
  let minorCount = 0;
  let mediumIndex = 0;
  let frameCrushCount = 0;

  for (const event of combined) {
    if (peak && event === peak) continue;
    if (peak && Math.abs(event.time - peak.time) < 0.34) continue;
    const fallbackDirection = event.pose.direction || event.motion.direction || (mediumIndex % 2 === 0 ? 1 : -1);
    const direction = resolveEventVector(event, fallbackDirection);
    const kind = event.kind ?? (mediumIndex % 2 === 0 ? "snare" : "kick");
    if (event.strength >= 0.68 && event.time - lastMajor >= 0.75 && majorCount < 3) {
      if (chargeCount < 3) {
        events.push(makeEvent("charge", event.time - 0.14, 0.14, event.strength * 0.58, direction, config, { impactTime: event.time }));
        chargeCount += 1;
      }
      if (kind === "kick" && frameCrushCount < 4) {
        events.push(makeEvent("frameCrush", event.time - 0.06, 0.34, event.strength, direction, config));
        events.push(makeEvent("scanPulse", event.time, 0.16, event.strength * 0.74, direction, config));
        frameCrushCount += 1;
      } else if (kind === "snare") {
        events.push(makeEvent("tear", event.time, 0.17, event.strength, direction, config));
        events.push(makeEvent("ghost", event.time, 0.24, event.strength * 0.68, direction, config));
      } else {
        events.push(makeEvent("scanPulse", event.time, 0.14, event.strength, direction, config));
        events.push(makeEvent("ghost", event.time, 0.18, event.strength * 0.62, direction, config));
      }
      lastMajor = event.time;
      majorCount += 1;
    } else if (event.strength >= 0.44 && event.time - lastMedium >= 0.22 && mediumCount < 8) {
      const type = kind === "kick" && frameCrushCount < 4 ? "frameCrush" : kind === "snare" ? "tear" : "scanPulse";
      const duration = type === "frameCrush" ? 0.24 : type === "tear" ? 0.15 : 0.12;
      const preRoll = type === "frameCrush" ? 0.04 : type === "tear" ? 0.02 : 0;
      events.push(makeEvent(type, event.time - preRoll, duration, event.strength, direction, config));
      if (type === "frameCrush") frameCrushCount += 1;
      if (event.motion.energy > 0.68 && type !== "frameCrush") {
        events.push(makeEvent("ghost", event.time, 0.18, event.strength * 0.58, direction, config));
      }
      lastMedium = event.time;
      mediumIndex += 1;
      mediumCount += 1;
    } else if (event.strength >= 0.26 && minorCount < 5) {
      const type = kind === "hat" ? "scanPulse" : "ghost";
      events.push(makeEvent(type, event.time, type === "scanPulse" ? 0.10 : 0.18, event.strength, direction, config));
      minorCount += 1;
    }
  }

  const peakTime = peak?.time ?? config.duration * 0.73;
  const peakDirection = resolveEventVector(peak, peak?.pose.direction || peak?.motion.direction || 1);
  events.push(makeEvent("tension", peakTime - 0.42, 0.42, 0.76, peakDirection, config, { impactTime: peakTime }));
  events.push(makeEvent("signalField", peakTime - 0.34, 0.72, 0.92, peakDirection, config, { impactTime: peakTime }));
  events.push(makeEvent("overload", peakTime - 0.16, 0.46, 0.88, peakDirection, config));
  events.push(makeEvent("charge", peakTime - 0.20, 0.20, 0.72, peakDirection, config, { impactTime: peakTime }));
  events.push(makeEvent("shatter", peakTime, Math.max(0.82, config.glitchDuration ?? 1), 1, peakDirection, config));
  events.push(makeEvent("shutdown", config.duration - 0.45, 0.45, 0.76, 0, config));

  events.sort((a, b) => a.startFrame - b.startFrame || priority(b.type) - priority(a.type));
  return events;
}

function makeEvent(type, time, duration, strength, directionInput, config, metadata = {}) {
  const startFrame = Math.max(0, Math.round(time * config.fps));
  const frameCount = Math.max(1, Math.round(duration * config.fps));
  const vector = typeof directionInput === "object" && directionInput !== null
    ? directionInput
    : {
      x: Number(directionInput) || 0,
      y: 0,
      direction: directionInput === 0 ? 0 : Math.sign(directionInput),
      source: "fallback",
      coherence: 0,
    };
  const vectorX = clamp(Number(vector.x) || 0, -1, 1);
  const vectorY = clamp(Number(vector.y) || 0, -1, 1);
  const direction = Number(vector.direction) || (
    Math.abs(vectorX) >= 0.04 ? Math.sign(vectorX) : 0
  );
  return {
    type,
    time,
    strength: clamp(strength, 0, 1),
    ...metadata,
    direction: direction === 0 ? 0 : Math.sign(direction),
    vectorX,
    vectorY,
    vectorMagnitude: Math.round(clamp(Math.hypot(vectorX, vectorY), 0, 1.414) * 1000) / 1000,
    vectorSource: vector.source ?? "fallback",
    motionCoherence: Math.round(clamp(Number(vector.coherence) || 0, 0, 1) * 1000) / 1000,
    startFrame,
    endFrame: startFrame + frameCount,
    frameCount,
  };
}

function priority(type) {
  return {
    shatter: 6,
    overload: 5,
    frameCrush: 4,
    tear: 3,
    ghost: 2,
    bodyScan: 1,
    scanPulse: 1,
    charge: 4,
    boot: 1,
    shutdown: 6,
    signalField: 5,
    tension: 4,
  }[type] ?? 0;
}

export function activeEventsAt(events, frameIndex) {
  return events.filter((event) => frameIndex >= event.startFrame && frameIndex < event.endFrame);
}


function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(from, to, amount) {
  return from + (to - from) * amount;
}
