import assert from "node:assert/strict";
import test from "node:test";
import { createConfig } from "../src/config.js";
import { applyRetroScanBand } from "../src/effects.js";

test("retro scan band creates multiple fine CRT stripes instead of one solid line", () => {
  const width = 64;
  const height = 48;
  const config = createConfig({
    renderWidth: width,
    renderHeight: height,
    intensity: 1,
    retroScanIntensity: 1.2,
  });
  const frame = Buffer.alloc(width * height * 3, 80);
  const original = Buffer.from(frame);
  const result = applyRetroScanBand(frame, 24, 1, 7, config, null, 6);
  const changedRows = [];
  for (let y = 0; y < height; y += 1) {
    const start = y * width * 3;
    const end = start + width * 3;
    if (!frame.subarray(start, end).equals(original.subarray(start, end))) {
      changedRows.push(y);
    }
  }

  assert.ok(result.stripeRows >= 6);
  assert.ok(result.maximumJitter >= 1);
  assert.ok(changedRows.length >= 6);
  assert.ok(changedRows.some((row, index) => index > 0 && row - changedRows[index - 1] > 1));
});

test("retro scan control can disable the stripe band", () => {
  const width = 32;
  const height = 24;
  const config = createConfig({
    renderWidth: width,
    renderHeight: height,
    retroScanIntensity: 0,
  });
  const frame = Buffer.alloc(width * height * 3, 90);
  const original = Buffer.from(frame);
  const result = applyRetroScanBand(frame, 12, 1, 3, config);

  assert.equal(result.stripeRows, 0);
  assert.deepEqual(frame, original);
});
