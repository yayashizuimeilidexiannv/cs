import assert from "node:assert/strict";
import test from "node:test";
import { createConfig } from "../src/config.js";
import { applyBeatEdgeWarp, applyPeakGlitchBurst } from "../src/glitch-edge.js";

function edgeFrame(width, height) {
  const frame = Buffer.alloc(width * height * 3, 8);
  for (let y = 3; y < height - 3; y += 1) {
    for (let x = 9; x < width - 9; x += 1) {
      const index = (y * width + x) * 3;
      frame[index] = 228;
      frame[index + 1] = 228;
      frame[index + 2] = 228;
    }
  }
  return frame;
}

test("beat edge warp creates a high-saturation RGB displacement", () => {
  const width = 40;
  const height = 32;
  const config = createConfig({
    stylePreset: "impact",
    renderWidth: width,
    renderHeight: height,
    fps: 30,
    intensity: 1,
    lowFlashMode: "off",
  });
  const frame = edgeFrame(width, height);
  const original = Buffer.from(frame);
  const result = applyBeatEdgeWarp(
    frame,
    { startFrame: 0, frameCount: 30, strength: 1, direction: 1 },
    1,
    config,
  );

  assert.ok(result.warpedPixels > 0);
  assert.ok(result.maximumOffset >= 4);
  assert.notDeepEqual(frame, original);
  assert.ok(frame.some((value, index) => index % 3 === 0 && value > original[index]));
});

test("edge warp remains visible through most of a one-second envelope", () => {
  const width = 40;
  const height = 32;
  const config = createConfig({
    renderWidth: width,
    renderHeight: height,
    fps: 30,
    intensity: 1,
    glitchDuration: 1,
  });
  const event = { startFrame: 0, frameCount: 30, strength: 1, direction: 1 };
  const sustained = applyBeatEdgeWarp(edgeFrame(width, height), event, 24, config);
  const ended = applyBeatEdgeWarp(edgeFrame(width, height), event, 29, config);

  assert.ok(sustained.warpedPixels > 0);
  assert.equal(ended.warpedPixels, 0);
});

test("edge warp and RGB split controls can fully disable the transient", () => {
  const width = 40;
  const height = 32;
  const config = createConfig({
    renderWidth: width,
    renderHeight: height,
    intensity: 1,
    edgeWarpIntensity: 0,
    rgbSplitIntensity: 0,
  });
  const frame = edgeFrame(width, height);
  const original = Buffer.from(frame);
  const result = applyBeatEdgeWarp(
    frame,
    { startFrame: 0, frameCount: 30, strength: 1, direction: -1 },
    1,
    config,
  );

  assert.equal(result.warpedPixels, 0);
  assert.deepEqual(frame, original);
});

test("glitch controls clamp to the supported web range", () => {
  const config = createConfig({
    edgeWarpIntensity: 9,
    rgbSplitIntensity: -1,
    colorBoost: 4,
    glitchDuration: 9,
  });
  assert.equal(config.edgeWarpIntensity, 2);
  assert.equal(config.rgbSplitIntensity, 0);
  assert.equal(config.colorBoost, 2);
  assert.equal(config.glitchDuration, 1.5);
});

test("peak glitch burst creates wide full-slice RGB ghosts", () => {
  const width = 64;
  const height = 48;
  const config = createConfig({
    stylePreset: "impact",
    renderWidth: width,
    renderHeight: height,
    fps: 30,
    intensity: 1,
    lowFlashMode: "off",
  });
  const frame = edgeFrame(width, height);
  const original = Buffer.from(frame);
  const result = applyPeakGlitchBurst(
    frame,
    { startFrame: 0, frameCount: 30, strength: 1, direction: 1 },
    2,
    config,
  );

  assert.ok(result.affectedPixels > width * height * 0.45);
  assert.ok(result.maximumSplit >= 5);
  assert.ok(result.energy > 0);
  assert.notDeepEqual(frame, original);
});

test("peak glitch intensity can disable the music-peak burst", () => {
  const width = 48;
  const height = 36;
  const config = createConfig({
    renderWidth: width,
    renderHeight: height,
    peakGlitchIntensity: 0,
  });
  const frame = edgeFrame(width, height);
  const original = Buffer.from(frame);
  const result = applyPeakGlitchBurst(
    frame,
    { startFrame: 0, frameCount: 30, strength: 1, direction: -1 },
    2,
    config,
  );

  assert.equal(result.affectedPixels, 0);
  assert.deepEqual(frame, original);
});