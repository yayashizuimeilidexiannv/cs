import assert from "node:assert/strict";
import test from "node:test";
import { createConfig } from "../src/config.js";
import { DarkSignalProcessor } from "../src/effects.js";
import { applyHeartbeatZoom, heartbeatScaleAt } from "../src/heartbeat-zoom.js";

test("heartbeat timing produces a strong hit, smaller echo, and clean settle", () => {
  const config = createConfig({
    fps: 30,
    intensity: 1,
    heartbeatIntensity: 1.3,
    lowFlashMode: "off",
  });
  const event = { startFrame: 0, frameCount: 15, strength: 1 };
  const firstHit = heartbeatScaleAt(event, 4, config);
  const valley = heartbeatScaleAt(event, 6, config);
  const secondHit = heartbeatScaleAt(event, 8, config);
  const settled = heartbeatScaleAt(event, 14, config);

  assert.ok(firstHit > 1.045);
  assert.ok(secondHit > valley);
  assert.ok(secondHit < firstHit);
  assert.equal(settled, 1);
});

test("heartbeat zoom expands content around the subject centre", () => {
  const width = 32;
  const height = 32;
  const config = createConfig({
    renderWidth: width,
    renderHeight: height,
    fps: 30,
    intensity: 1,
    heartbeatIntensity: 1.5,
    lowFlashMode: "off",
  });
  const frame = Buffer.alloc(width * height * 3, 0);
  for (let y = 12; y < 20; y += 1) {
    for (let x = 12; x < 20; x += 1) {
      frame.fill(240, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  const result = applyHeartbeatZoom(
    frame,
    { startFrame: 0, frameCount: 15, strength: 1 },
    4,
    config,
  );

  assert.ok(result.scale > 1.05);
  assert.notDeepEqual(result.frame, frame);
  assert.equal(result.frame.length, frame.length);
});

test("large pose motion can trigger a heartbeat without a scheduled beat", () => {
  const width = 40;
  const height = 48;
  const config = createConfig({
    duration: 1,
    renderWidth: width,
    renderHeight: height,
    fps: 24,
    intensity: 1,
    heartbeatIntensity: 1,
  });
  const poseFrame = {
    score: 0.9,
    keypoints: {
      left_wrist: {
        x: 10,
        y: 18,
        score: 0.95,
        speed: 0.24,
        vx: 0.2,
        vy: 0.1,
      },
    },
  };
  const poses = {
    width,
    height,
    fps: 24,
    frames: [poseFrame],
    stats: { provider: "movenet" },
  };
  const processor = new DarkSignalProcessor(config, [], null, poses);
  processor.process(Buffer.alloc(width * height * 3, 72), 0);
  const diagnostics = processor.getDiagnostics();

  assert.equal(diagnostics.heartbeatPulses, 1);
  assert.equal(diagnostics.actionHeartbeatPulses, 1);
});

test("heartbeat control clamps and can disable scaling", () => {
  const disabled = createConfig({ heartbeatIntensity: -4 });
  const maximum = createConfig({ heartbeatIntensity: 9 });
  const event = { startFrame: 0, frameCount: 12, strength: 1 };

  assert.equal(disabled.heartbeatIntensity, 0);
  assert.equal(maximum.heartbeatIntensity, 2);
  assert.equal(heartbeatScaleAt(event, 3, disabled), 1);
});
