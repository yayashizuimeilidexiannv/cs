import assert from "node:assert/strict";
import test from "node:test";
import { getWebConfig, normalizeWebOptions } from "../src/web-params.js";

test("web parameters preserve explicit effect strengths", () => {
  const config = normalizeWebOptions({
    stylePreset: "impact",
    intensity: "0.42",
    musicResponse: "1.11",
    signalDensity: "0.88",
    trailDensity: "0.76",
    peakField: "1.33",
    duration: "7.5",
    fps: "60",
    lowFlashMode: "true",
  });

  assert.equal(config.stylePreset, "impact");
  assert.equal(config.intensity, 0.42);
  assert.equal(config.musicResponse, 1.11);
  assert.equal(config.signalDensity, 0.88);
  assert.equal(config.trailDensity, 0.76);
  assert.equal(config.peakField, 1.33);
  assert.equal(config.duration, 7.5);
  assert.equal(config.fps, 60);
  assert.equal(config.lowFlashMode, true);
});

test("web parameters clamp unsafe values through the renderer config", () => {
  const config = normalizeWebOptions({
    intensity: "8",
    musicResponse: "-2",
    signalDensity: "9",
    duration: "99",
    fps: "120",
    lowFlashMode: "false",
  });

  assert.equal(config.intensity, 1);
  assert.equal(config.musicResponse, 0);
  assert.equal(config.signalDensity, 2);
  assert.equal(config.duration, 8.2);
  assert.equal(config.fps, 60);
  assert.equal(config.lowFlashMode, false);
});

test("web configuration exposes presets and slider ranges", () => {
  const config = getWebConfig();
  assert.deepEqual(Object.keys(config.presets), ["balanced", "impact", "safe"]);
  assert.equal(config.parameters.intensity.max, 1);
  assert.equal(config.parameters.peakField.max, 2);
  assert.equal("matteMode" in config.choices, false);
  assert.equal(config.defaults.quality, "standard");
});

test("web parameters reject non-numeric slider input", () => {
  assert.throws(
    () => normalizeWebOptions({ intensity: "very strong" }),
    /intensity/,
  );
});
