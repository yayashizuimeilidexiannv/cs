import test from "node:test";
import assert from "node:assert/strict";
import { analyzeAudioPcm, createFallbackBeats } from "../src/audio-analysis.js";
import { createConfig } from "../src/config.js";
import { scheduleEvents } from "../src/event-scheduler.js";

test("fallback beat grid covers an 8-second clip", () => {
  const beats = createFallbackBeats(8);
  assert.ok(beats.length >= 12);
  assert.ok(beats.every((beat) => beat.time > 0 && beat.time < 8));
});

test("silent PCM uses fallback beats", () => {
  const pcm = Buffer.alloc(22050 * 2);
  const result = analyzeAudioPcm(pcm, 22050, 8);
  assert.equal(result.hasAudio, false);
  assert.ok(result.beats.length >= 12);
});

test("event schedule includes one shatter and a shutdown", () => {
  const config = createConfig();
  const audio = { beats: createFallbackBeats(8), hasAudio: false };
  const motion = Array.from({ length: 120 }, (_, index) => ({
    time: index / 15,
    energy: index > 75 && index < 100 ? 0.9 : 0.45,
    direction: index % 2 === 0 ? 1 : -1,
  }));
  const events = scheduleEvents(audio, motion, config);
  assert.equal(events.filter((event) => event.type === "shatter").length, 1);
  assert.equal(events.filter((event) => event.type === "shutdown").length, 1);
  assert.ok(events.some((event) => event.type === "tear"));
});
