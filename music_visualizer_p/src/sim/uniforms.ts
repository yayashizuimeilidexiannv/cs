/** Visual uniforms — shape modes aligned to reference looks. */

export type Features = {
  low: number;
  mid: number;
  high: number;
  kick: number;
  snare: number;
};

/** Mode0 WingFlow | Mode1 GlitchRing | Mode2 PrismFlower | Mode3 FireBurst */
export type VisualUniforms = {
  low: number;
  mid: number;
  high: number;
  kick: number;
  snare: number;
  ringRadius: number;
  ringThickness: number;
  swirl: number;
  outSpeed: number;
  noiseAmp: number;
  bloomIntensity: number;
  bloomThreshold: number;
  delayWet: number;
  feedbackTheta: number;
  feedbackLambda: number;
  feedbackScale: number;
  kaleidoSegments: number;
  mirrorCore: number;
  mirrorAbsX: number;
  modeWeights: [number, number, number, number];
  verticalWisp: number;
  prismAmount: number;
  glitchAmount: number;
  gridOpacity: number;
  glowColor: [number, number, number];
  particleCountHint: number;
};

/** Demo LFO — cycles modes so Demo never looks like a static ring. */
export function sampleLfo(tSec: number): Features {
  const phase = (tSec % 16) / 16;
  // Soft base energy
  let low = 0.45 + 0.35 * Math.sin(tSec * 0.5);
  let mid = 0.35 + 0.35 * Math.sin(tSec * 0.85 + 1.1);
  let high = 0.3 + 0.4 * Math.sin(tSec * 1.6 + 0.3);
  let kick = 0;
  let snare = 0;

  // 0–4s: WingFlow (default) — gentle kick
  if (phase < 0.25) {
    low = 0.55 + 0.3 * Math.sin(tSec * 0.6);
    mid = 0.35;
    high = 0.4 + 0.2 * Math.sin(tSec * 2.0);
    kick = Math.pow(Math.max(0, Math.sin(tSec * Math.PI * 0.9)), 10) * 0.35;
  }
  // 4–8s: PrismFlower — mid dominant
  else if (phase < 0.5) {
    mid = 0.75 + 0.2 * Math.sin(tSec * 1.1);
    low = 0.4;
    high = 0.45 + 0.25 * Math.sin(tSec * 2.2);
    kick = Math.pow(Math.max(0, Math.sin(tSec * Math.PI * 1.0)), 12) * 0.25;
  }
  // 8–12s: GlitchRing — snare/kick pulses
  else if (phase < 0.75) {
    kick = Math.pow(Math.max(0, Math.sin(tSec * Math.PI * 1.4)), 8) * 0.95;
    snare = Math.pow(Math.max(0, Math.sin(tSec * Math.PI * 2.8 + 0.6)), 10) * 0.8;
    mid = 0.4;
    high = 0.55 + kick * 0.3;
    low = 0.5 + kick * 0.2;
  }
  // 12–16s: FireBurst — strong kick peaks
  else {
    kick = Math.pow(Math.max(0, Math.sin(tSec * Math.PI * 1.2)), 6) * 1.0;
    low = 0.7 + kick * 0.25;
    mid = 0.45;
    high = 0.35 + kick * 0.2;
    snare = Math.pow(Math.max(0, Math.sin(tSec * Math.PI * 2.4)), 14) * 0.4;
  }

  return { low, mid, high, kick, snare };
}

let mode0Weight = 1.0;
let mode1Weight = 0.0;
let mode2Weight = 0.0;
let mode3Weight = 0.0;
let verticalWisp = 0.0;

function lerp4(a: number, b: number, c: number, d: number, w: [number, number, number, number]): number {
  return a * w[0] + b * w[1] + c * w[2] + d * w[3];
}

export function mapFeatures(f: Features, dt = 0.016, tSec = 0): VisualUniforms {
  // Targets: 0 WingFlow | 1 GlitchRing | 2 PrismFlower | 3 FireBurst
  let target0 = 0.15;
  let target1 = 0.0;
  let target2 = 0.0;
  let target3 = 0.0;

  const strongKick = f.kick > 0.55;
  const isBeat = f.kick > 0.3 || f.snare > 0.4;
  const isMid = f.mid > f.low * 0.95 && f.mid > f.high * 0.9 && f.kick < 0.4;
  const isHighSpike = f.high > 0.55 && f.high > f.mid;

  if (strongKick) {
    target3 = Math.min(1, f.kick * 1.15);
    target1 = Math.min(0.45, f.snare * 0.9);
    target0 = 0.1;
    target2 = 0.15;
  } else if (isBeat) {
    target1 = Math.min(1, Math.max(f.kick * 1.1, f.snare * 1.05));
    target0 = 0.2;
    target2 = 0.15;
    target3 = f.kick > 0.45 ? 0.35 : 0.05;
  } else if (isMid) {
    target2 = Math.min(0.95, f.mid * 1.15);
    target0 = 0.25;
    target1 = 0.05;
    target3 = 0.05;
  } else {
    target0 = 1.0;
    target1 = 0.0;
    target2 = 0.1 * f.mid;
    target3 = 0.05 * f.low;
  }

  const attack = isBeat || strongKick ? 18 : 7;
  const decay = isBeat ? 2.8 : 3.5;
  const ease = (cur: number, tgt: number) =>
    1 - Math.exp(-dt * (tgt > cur ? attack : decay));

  mode0Weight += (target0 - mode0Weight) * ease(mode0Weight, target0);
  mode1Weight += (target1 - mode1Weight) * ease(mode1Weight, target1);
  mode2Weight += (target2 - mode2Weight) * ease(mode2Weight, target2);
  mode3Weight += (target3 - mode3Weight) * ease(mode3Weight, target3);

  const sum = mode0Weight + mode1Weight + mode2Weight + mode3Weight;
  if (sum > 1e-3) {
    mode0Weight /= sum;
    mode1Weight /= sum;
    mode2Weight /= sum;
    mode3Weight /= sum;
  } else {
    mode0Weight = 1;
    mode1Weight = mode2Weight = mode3Weight = 0;
  }

  const w: [number, number, number, number] = [
    mode0Weight,
    mode1Weight,
    mode2Weight,
    mode3Weight,
  ];

  // Vertical wisps — high spike overlay (not a primary mode)
  const vwTarget = isHighSpike ? Math.min(0.85, f.high * 0.9) : 0;
  verticalWisp += (vwTarget - verticalWisp) * (1 - Math.exp(-dt * 6));

  const breath = 0.01 * Math.sin(tSec * 0.4);

  const ringRadius = lerp4(
    0.2 + f.low * 0.08 + breath,
    0.26 + f.kick * 0.1,
    0.22 + f.mid * 0.06,
    0.18 + f.kick * 0.14,
    w,
  );
  const ringThickness = lerp4(0.05, 0.07 + f.kick * 0.04, 0.04, 0.09 + f.kick * 0.05, w);
  const swirl = lerp4(0.55 + f.mid * 0.3, 0.25, 0.9 + f.mid * 0.4, 1.4 + f.kick * 0.6, w);
  const outSpeed = lerp4(
    0.22 + f.low * 0.15,
    0.35 + f.kick * 1.2,
    0.2 + f.mid * 0.2,
    0.55 + f.kick * 1.6,
    w,
  );
  const noiseAmp = lerp4(
    0.18 + f.high * 0.15,
    0.22 + f.kick * 0.15,
    0.14 + f.mid * 0.1,
    0.28 + f.kick * 0.2,
    w,
  );

  const bloomIntensity = lerp4(
    0.65 + f.kick * 0.4,
    0.75 + f.kick * 0.9,
    0.85 + f.mid * 0.35,
    1.15 + f.kick * 1.2,
    w,
  );
  const bloomThreshold = lerp4(0.32, 0.22 - f.kick * 0.08, 0.28, 0.18 - f.kick * 0.1, w);

  const delayWet = lerp4(0.75 + f.high * 0.2, 0.9, 0.95, 0.7, w);

  // Silk trails: small rotation, long decay — except glitch (short trails)
  const feedbackTheta = lerp4(-0.045, -0.02 - f.kick * 0.04, -0.06, -0.08 - f.kick * 0.05, w);
  const feedbackLambda = lerp4(0.955 - f.low * 0.015, 0.9, 0.945, 0.91, w);
  const feedbackScale = lerp4(1.0015, 1.004 + f.kick * 0.006, 1.002, 1.008 + f.kick * 0.01, w);

  // Kaleido OFF by default — only PrismFlower turns it on
  const kaleidoSegments = lerp4(1.0, 1.0, 6.5 + f.mid * 1.5, 1.0, w);
  const mirrorCore = lerp4(0.08, 0.14, 0.16, 0.12, w);
  const mirrorAbsX = lerp4(0.0, 0.0, 0.35, 0.0, w); // mild L/R only in flower

  const prismAmount = lerp4(
    0.35 + f.high * 0.35,
    0.55 + f.kick * 0.4,
    0.85 + f.mid * 0.3,
    0.4 + f.kick * 0.25,
    w,
  );
  const glitchAmount = Math.min(
    1,
    mode1Weight * (0.55 + f.kick * 0.7 + f.snare * 0.5) + f.kick * 0.15 + f.snare * 0.2,
  );
  const gridOpacity = lerp4(0.12, 0.04, 0.02, 0.0, w) * (0.7 + f.low * 0.3);

  // Glow: blue-purple vs fire orange
  const glowR = lerp4(0.35, 0.55, 0.55, 1.0, w);
  const glowG = lerp4(0.4, 0.35, 0.35, 0.55, w);
  const glowB = lerp4(1.0, 0.85, 0.95, 0.2, w);

  return {
    low: f.low,
    mid: f.mid,
    high: f.high,
    kick: f.kick,
    snare: f.snare,
    ringRadius,
    ringThickness,
    swirl,
    outSpeed,
    noiseAmp,
    bloomIntensity,
    bloomThreshold,
    delayWet,
    feedbackTheta,
    feedbackLambda,
    feedbackScale,
    kaleidoSegments,
    mirrorCore,
    mirrorAbsX,
    modeWeights: w,
    verticalWisp,
    prismAmount,
    glitchAmount,
    gridOpacity,
    glowColor: [glowR, glowG, glowB],
    particleCountHint: 42000,
  };
}

export const PRESET = {
  particleCount: 42000,
  delayFrames: 20,
  delayR: 14,
  delayG: 8,
  delayB: 3,
  glowColor: { r: 0.4, g: 0.45, b: 1.0 },
} as const;
