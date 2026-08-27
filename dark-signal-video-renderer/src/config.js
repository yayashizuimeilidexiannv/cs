export const PALETTE = {
  black: [2, 3, 7],
  gunmetalBlue: [9, 17, 29],
  signalCyan: [0, 231, 255],
  electricBlue: [49, 92, 255],
  alertRed: [255, 18, 92],
  signalMagenta: [255, 18, 160],
  retroGreen: [42, 255, 164],
  highlight: [234, 253, 255],
};

export const QUALITY_PRESETS = {
  draft: {
    renderWidth: 360,
    renderHeight: 640,
    outputWidth: 720,
    outputHeight: 1280,
    fps: 24,
    crf: 23,
    encoderPreset: "veryfast",
  },
  standard: {
    renderWidth: 540,
    renderHeight: 960,
    outputWidth: 1080,
    outputHeight: 1920,
    fps: 30,
    crf: 18,
    encoderPreset: "medium",
  },
  high: {
    renderWidth: 720,
    renderHeight: 1280,
    outputWidth: 1080,
    outputHeight: 1920,
    fps: 30,
    crf: 16,
    encoderPreset: "slow",
  },
};
export const STYLE_PRESETS = {
  balanced: {
    intensity: 0.78,
    lowFlashMode: true,
    signalDensity: 1.12,
    trailDensity: 1.30,
    peakField: 1.10,
    musicResponse: 1.14,
    edgeWarpIntensity: 1.12,
    rgbSplitIntensity: 1.42,
    peakGlitchIntensity: 1.34,
    heartbeatIntensity: 1.12,
    retroScanIntensity: 0.98,
    colorBoost: 1.24,
    glitchDuration: 1,
  },
  impact: {
    intensity: 0.9,
    lowFlashMode: false,
    signalDensity: 1.52,
    trailDensity: 1.72,
    peakField: 1.58,
    musicResponse: 1.44,
    edgeWarpIntensity: 1.58,
    rgbSplitIntensity: 1.92,
    peakGlitchIntensity: 1.86,
    heartbeatIntensity: 1.66,
    retroScanIntensity: 1.38,
    colorBoost: 1.54,
    glitchDuration: 1,
  },
  safe: {
    intensity: 0.66,
    lowFlashMode: true,
    signalDensity: 0.82,
    trailDensity: 0.94,
    edgeWarpIntensity: 0.68,
    rgbSplitIntensity: 0.86,
    peakGlitchIntensity: 0.78,
    heartbeatIntensity: 0.68,
    retroScanIntensity: 0.64,
    colorBoost: 1.02,
    glitchDuration: 1,
    peakField: 0.78,
    musicResponse: 0.78,
  },
};


export const DEFAULTS = {
  duration: 8,
  analysisWidth: 135,
  analysisHeight: 240,
  analysisFps: 15,
  quality: "standard",
  stylePreset: "balanced",
  intensity: 0.78,
  poseMode: "auto",
  seed: 73421,
  audioSampleRate: 22050,
  lowFlashMode: true,
};

export function createConfig(overrides = {}) {
  const definedOverrides = Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined && value !== null),
  );
  const requestedQuality = String(definedOverrides.quality ?? DEFAULTS.quality).toLowerCase();
  const quality = QUALITY_PRESETS[requestedQuality] ? requestedQuality : DEFAULTS.quality;
  // Pixel mattes were removed in v1.5; silently discard stale saved UI/CLI fields.
  delete definedOverrides.matteMode;
  delete definedOverrides.matteCache;
  const stylePreset = String(
    definedOverrides.stylePreset ?? DEFAULTS.stylePreset,
  ).toLowerCase();
  if (!STYLE_PRESETS[stylePreset]) {
    throw new Error(
      `Unknown style preset: ${stylePreset}. Use balanced, impact, or safe.`,
    );
  }
  const config = {
    ...DEFAULTS,
    ...QUALITY_PRESETS[quality],
    ...STYLE_PRESETS[stylePreset],
    ...definedOverrides,
    quality,
    stylePreset,
  };
  config.musicResponse = clamp(Number(config.musicResponse), 0, 2);
  config.duration = clamp(Number(config.duration), 1, 8.2);
  config.fps = clamp(Math.round(Number(config.fps)), 24, 60);
  config.intensity = clamp(Number(config.intensity), 0, 1);
  config.seed = Math.trunc(Number(config.seed)) || DEFAULTS.seed;
  config.signalDensity = clamp(Number(config.signalDensity), 0, 2);
  config.trailDensity = clamp(Number(config.trailDensity), 0, 2);
  config.edgeWarpIntensity = clamp(Number(config.edgeWarpIntensity), 0, 2);
  config.rgbSplitIntensity = clamp(Number(config.rgbSplitIntensity), 0, 2);
  config.peakGlitchIntensity = clamp(Number(config.peakGlitchIntensity), 0, 2);
  config.heartbeatIntensity = clamp(Number(config.heartbeatIntensity), 0, 2);
  config.retroScanIntensity = clamp(Number(config.retroScanIntensity), 0, 2);
  config.colorBoost = clamp(Number(config.colorBoost), 0, 2);
  config.glitchDuration = clamp(Number(config.glitchDuration), 0.15, 1.5);
  config.peakField = clamp(Number(config.peakField), 0, 2);
  config.crf = clamp(Math.round(Number(config.crf)), 12, 30);
  config.poseMode = String(config.poseMode).toLowerCase();
  if (!["auto", "movenet", "off"].includes(config.poseMode)) {
    throw new Error(`Unknown pose mode: ${config.poseMode}. Use auto, movenet, or off.`);
  }
  if (typeof config.lowFlashMode !== "boolean") {
    const lowFlash = String(config.lowFlashMode).toLowerCase();
    if (["on", "true", "1"].includes(lowFlash)) config.lowFlashMode = true;
    else if (["off", "false", "0"].includes(lowFlash)) config.lowFlashMode = false;
    else {
      throw new Error(`Unknown low-flash mode: ${config.lowFlashMode}. Use on or off.`);
    }
  }
  return config;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
