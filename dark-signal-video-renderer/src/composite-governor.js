import { clamp } from "./config.js";

const EVENT_WEIGHTS = Object.freeze({
  shatter: 1.00,
  signalField: 0.85,
  overload: 0.75,
  frameCrush: 0.65,
  tear: 0.45,
  tension: 0.35,
  ghost: 0.32,
  charge: 0.28,
  scanPulse: 0.22,
  bodyScan: 0.10,
  boot: 0.08,
  shutdown: 0,
});

export function compositeBudgetAt(activeEvents = [], frameIndex = 0, config = {}) {
  let stackEnergy = 0;
  let maximumEventEnergy = 0;
  let macroCount = 0;
  for (const event of activeEvents) {
    const weight = EVENT_WEIGHTS[event?.type] ?? 0.18;
    if (weight <= 0) continue;
    const progress = clamp(
      (frameIndex - Number(event.startFrame ?? 0)) / Math.max(1, Number(event.frameCount ?? 1) - 1),
      0,
      1,
    );
    const lifecycle = 0.32 + Math.sin(Math.PI * progress) * 0.68;
    const energy = clamp(Number(event.strength) || 0, 0, 1) * weight * lifecycle;
    stackEnergy += energy;
    maximumEventEnergy = Math.max(maximumEventEnergy, energy);
    if (weight >= 0.60 && energy >= 0.18) macroCount += 1;
  }

  const excess = Math.max(0, stackEnergy - 0.90);
  const floor = config.lowFlashMode ? 0.30 : 0.36;
  const microGain = clamp(
    1 - maximumEventEnergy * 0.34 - excess * 0.22,
    floor,
    1,
  );
  return {
    stackEnergy,
    maximumEventEnergy,
    macroCount,
    microGain,
    limiterActive: stackEnergy >= 0.22,
  };
}
