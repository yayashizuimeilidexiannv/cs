import assert from "node:assert/strict";
import test from "node:test";
import { createConfig } from "../src/config.js";
import { applyFrameCrush, DarkSignalProcessor } from "../src/effects.js";

function gradientFrame(width, height) {
  const frame = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      frame[index] = x * 7;
      frame[index + 1] = y * 5;
      frame[index + 2] = (x + y) * 3;
    }
  }
  return frame;
}

test("slice deformation control moves the image without invoking edge outlining", () => {
  const width = 24;
  const height = 32;
  const event = {
    type: "frameCrush",
    startFrame: 0,
    frameCount: 12,
    strength: 1,
    direction: 1,
    vectorX: 0.8,
    vectorY: 0.3,
  };
  const input = gradientFrame(width, height);
  const disabled = createConfig({
    renderWidth: width,
    renderHeight: height,
    intensity: 1,
    edgeWarpIntensity: 0,
  });
  const enabled = createConfig({
    renderWidth: width,
    renderHeight: height,
    intensity: 1,
    edgeWarpIntensity: 1.5,
  });

  assert.deepEqual(applyFrameCrush(input, event, 2, disabled, null), input);
  assert.notDeepEqual(applyFrameCrush(input, event, 2, enabled, null), input);

  const processor = new DarkSignalProcessor(enabled, [event], null, null);
  processor.process(input, 2);
  const diagnostics = processor.getDiagnostics();
  assert.equal(diagnostics.edgeWarpFrames, 0);
  assert.equal(diagnostics.edgeWarpPixels, 0);
  assert.equal(diagnostics.gestureArcFrames, 0);
  assert.equal(diagnostics.poseCircuitFrames, 0);
  assert.equal(diagnostics.layeredDepthFrames, 0);
  assert.equal(diagnostics.globalCrushFrames, 0);
});
test("coarse subject mattes cannot create a moving color-grade panel", () => {
  const width = 24;
  const height = 32;
  const config = createConfig({ renderWidth: width, renderHeight: height, intensity: 1 });
  const processor = new DarkSignalProcessor(config, [], null, null);
  const withoutMatte = gradientFrame(width, height);
  const withCoarseMatte = Buffer.from(withoutMatte);
  const mask = new Uint8Array(6 * 8);
  for (let y = 1; y < 6; y += 1) {
    for (let x = 2; x < 5; x += 1) mask[y * 6 + x] = 255;
  }
  const matte = {
    width: 6,
    height: 8,
    mask,
    box: { x0: 2, y0: 1, x1: 5, y1: 6, confidence: 0.9 },
  };

  processor.applyColorGrade(withoutMatte, null);
  processor.applyColorGrade(withCoarseMatte, matte);

  assert.deepEqual(withCoarseMatte, withoutMatte);
});