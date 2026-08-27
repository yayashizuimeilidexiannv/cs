import { createConfig, STYLE_PRESETS } from "./config.js";

export const WEB_PARAMETER_SCHEMA = {
  intensity: { min: 0, max: 1, step: 0.01 },
  musicResponse: { min: 0, max: 2, step: 0.01 },
  signalDensity: { min: 0, max: 2, step: 0.01 },
  trailDensity: { min: 0, max: 2, step: 0.01 },
  peakField: { min: 0, max: 2, step: 0.01 },
  edgeWarpIntensity: { min: 0, max: 2, step: 0.01 },
  rgbSplitIntensity: { min: 0, max: 2, step: 0.01 },
  peakGlitchIntensity: { min: 0, max: 2, step: 0.01 },
  heartbeatIntensity: { min: 0, max: 2, step: 0.01 },
  retroScanIntensity: { min: 0, max: 2, step: 0.01 },
  colorBoost: { min: 0, max: 2, step: 0.01 },
  glitchDuration: { min: 0.15, max: 1.5, step: 0.05 },
  duration: { min: 1, max: 8.2, step: 0.1 },
  fps: { min: 24, max: 60, step: 1 },
};

const numericFields = Object.keys(WEB_PARAMETER_SCHEMA);

function optionalText(value) {
  if (value === undefined || value === null || value === "") return undefined;
  return String(value);
}

export function normalizeWebOptions(fields = {}) {
  const options = {
    stylePreset: optionalText(fields.stylePreset),
    quality: optionalText(fields.quality),
    poseMode: optionalText(fields.poseMode),
    seed: optionalText(fields.seed),
  };

  for (const field of numericFields) {
    const rawValue = optionalText(fields[field]);
    if (rawValue === undefined) continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) throw new Error(`${field} 必须是有效数字。`);
    options[field] = value;
  }

  const lowFlash = optionalText(fields.lowFlashMode);
  if (lowFlash !== undefined) {
    options.lowFlashMode = ["true", "1", "on", "yes"].includes(lowFlash.toLowerCase());
  }

  return createConfig(options);
}

export function getWebConfig() {
  return {
    presets: STYLE_PRESETS,
    parameters: WEB_PARAMETER_SCHEMA,
    defaults: createConfig(),
    choices: {
      quality: ["draft", "standard", "high"],
      poseMode: ["auto", "movenet", "off"],
    },
  };
}
