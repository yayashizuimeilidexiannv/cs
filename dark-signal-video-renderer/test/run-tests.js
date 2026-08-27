import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { analyzeAudioPcm, createFallbackBeats } from "../src/audio-analysis.js";
import { stabilizeBeatGrid } from "../src/beat-grid.js";
import { createConfig } from "../src/config.js";
import { resolveEventVector, scheduleEvents, temporalDensityAt } from "../src/event-scheduler.js";
import { buildMatteSequence, buildTemporalMattes } from "../src/subject-matte.js";
import { rgbToGrayFrames } from "../src/ffmpeg.js";
import { analyzeGrayFrames } from "../src/motion-analysis.js";
import { buildMusicReactivity, musicReactivityAt } from "../src/music-reactivity.js";
import { compositeBudgetAt } from "../src/composite-governor.js";
import {
  createSignalTextureState,
  resetSignalTextureState,
  updateSignalTextureState,
} from "../src/signal-texture-state.js";
import { readMatteCache, writeMatteCache } from "../src/matte-provider.js";
import { detectSceneCuts } from "../src/scene-analysis.js";
import {
  kineticAnchorsAt,
  poseKineticsAt,
  readPoseCache,
  stabilizePoseFrames,
  writePoseCache,
} from "../src/pose-analysis.js";
import {
  compareSummaries,
  countEvents,
  summarizeRender,
} from "../src/ab-comparison.js";
import {
  applyFrameCrush,
  applySignalBed,
  applyHighlightLimiter,
  DarkSignalProcessor,
  GestureArcSystem,
  KineticTrailSystem,
  matteDepthReliability,
  signalFieldEnvelope,
} from "../src/effects.js";
import {
  analyzeValidationFrames,
  evaluateOutputQuality,
} from "../src/output-validation.js";

function syntheticPose(wristX, missingWrist = false) {
  const point = (name, x, y, score = 0.92) => ({ name, x, y, score });
  return {
    keypoints: [
      point("nose", 10, 3),
      point("left_shoulder", 7, 7),
      point("right_shoulder", 13, 7),
      point("left_elbow", 6, 11),
      ...(!missingWrist ? [point("left_wrist", wristX, 14)] : []),
      point("right_wrist", 15, 14),
      point("left_hip", 8, 16),
      point("right_hip", 12, 16),
      point("left_ankle", 8, 27),
      point("right_ankle", 12, 27),
    ],
  };
}

const tests = [
  ["fallback beat grid covers an 8-second clip", () => {
    const beats = createFallbackBeats(8);
    assert.ok(beats.length >= 12);
    assert.ok(beats.every((beat) => beat.time > 0 && beat.time < 8));
  }],
  ["silent PCM uses fallback beats", () => {
    const pcm = Buffer.alloc(22050 * 2);
    const result = analyzeAudioPcm(pcm, 22050, 8);
    assert.equal(result.hasAudio, false);
    assert.ok(result.beats.length >= 12);
  }],
  ["phase-locked beat grid reduces jitter without moving strong transients aggressively", () => {
    const beats = [0.49, 1.015, 1.488, 2.018, 2.492, 3.014, 3.487, 4.019]
      .map((time, index) => ({
        time,
        strength: index === 2 ? 0.95 : 0.58,
        bass: index % 4 === 0 ? 1 : 0.4,
        kind: index % 2 === 0 ? "kick" : "snare",
      }));
    const result = stabilizeBeatGrid(beats, 0.5, 5);
    assert.equal(result.stats.enabled, true);
    assert.ok(result.stats.score > 0.9);
    assert.equal(result.stats.lockedBeats, beats.length);
    assert.ok(result.stats.averageAdjustedErrorMs < result.stats.averageGridErrorMs);
    assert.ok(result.stats.maximumShiftMs <= 16);
    assert.ok(result.stats.maximumStrongShiftMs <= 8);
    const strong = result.beats.find((beat) => beat.rawTime === 1.488);
    assert.ok(Math.abs(strong.timingShiftMs) <= 8);
    assert.deepEqual(
      result.beats.filter((beat) => beat.downbeat).map((beat) => beat.gridIndex),
      [0, 4],
    );
  }],
  ["beat grid preserves off-grid strong hits and rejects unsupported weak noise", () => {
    const foundation = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
      .map((time, index) => ({
        time, strength: 0.7, bass: index % 2 === 0 ? 0.8 : 0.3, kind: "kick",
      }));
    const strong = stabilizeBeatGrid(
      [...foundation, { time: 0.62, strength: 0.96, bass: 0.9, kind: "kick" }],
      0.5,
      5,
    );
    const preserved = strong.beats.find((beat) => beat.rawTime === 0.62);
    assert.equal(preserved.timingShiftMs, 0);
    const weak = stabilizeBeatGrid(
      [...foundation, { time: 0.62, strength: 0.34, bass: 0.2, mid: 0.2, high: 0.2 }],
      0.5,
      5,
    );
    assert.equal(weak.stats.rejectedBeats, 1);
    assert.equal(weak.beats.some((beat) => beat.rawTime === 0.62), false);
  }],
  ["music reactivity keeps kick, snare, and hat transients frame-locked", () => {
    const config = createConfig({ duration: 2, fps: 30 });
    const audio = {
      hasAudio: true,
      envelope: [],
      beats: [
        { time: 0.5, strength: 1, kind: "kick", bass: 1, downbeat: true },
        { time: 1.0, strength: 0.9, kind: "snare", mid: 1, high: 1 },
        { time: 1.5, strength: 0.8, kind: "hat", high: 1 },
      ],
    };
    const reactivity = buildMusicReactivity(audio, config);
    const kick = musicReactivityAt(reactivity, 15);
    const snare = musicReactivityAt(reactivity, 30);
    const hat = musicReactivityAt(reactivity, 45);
    assert.ok(kick.kick > kick.snare && kick.kick > 0.9);
    assert.ok(snare.snare > snare.kick && snare.snare > 0.8);
    assert.ok(hat.hat > hat.snare && hat.hat > 0.7);
    assert.ok(snare.hat > 0.2);
    assert.equal(musicReactivityAt(reactivity, 59).pulse, 0);
    assert.equal(reactivity.stats.dominantBand, "kick");
    assert.ok(reactivity.stats.reactiveFrames >= 10);
  }],
  ["spectral signal texture scales by preset and protects the face", () => {
    const base = Buffer.from(Array.from({ length: 24 * 32 * 3 }, (_, index) => 42 + index % 91));
    const music = { kick: 1, snare: 1, hat: 1, pulse: 1 };
    const safeConfig = createConfig({
      stylePreset: "safe", renderWidth: 24, renderHeight: 32, fps: 30, intensity: 1,
    });
    const impactConfig = createConfig({
      stylePreset: "impact", renderWidth: 24, renderHeight: 32, fps: 30, intensity: 1,
    });
    const safeFrame = Buffer.from(base);
    const impactFrame = Buffer.from(base);
    const safeResult = applySignalBed(safeFrame, 30, safeConfig, 1, music, null);
    const impactResult = applySignalBed(impactFrame, 30, impactConfig, 1, music, null);
    assert.ok(impactResult.energy > safeResult.energy);
    assert.ok(impactResult.chromaRows >= safeResult.chromaRows);
    assert.notDeepEqual(impactFrame, safeFrame);

    const protectedFrame = Buffer.from(base);
    const geometry = {
      face: { x: 12, y: 16, radiusX: 24, radiusY: 32 },
      torso: { x: 12, y: 16, radiusX: 24, radiusY: 32 },
      segments: [],
    };
    applySignalBed(protectedFrame, 30, impactConfig, 1, music, geometry);
    const distance = (frame) => frame.reduce(
      (sum, value, index) => sum + Math.abs(value - base[index]), 0,
    );
    assert.ok(distance(protectedFrame) < distance(impactFrame));
  }],
  ["music signal tracks persist, drift with motion, and clean up deterministically", () => {
    const config = createConfig({ fps: 30, signalDensity: 1, musicResponse: 1 });
    const state = createSignalTextureState(42);
    const first = updateSignalTextureState(
      state, { snare: 1, hat: 0.8 }, 10, config, { y: 0.8 },
    );
    const firstY = first.chromaTracks[0].y;
    assert.equal(first.spawnedChromaTracks, 4);
    assert.equal(first.spawnedHatTracks, 3);

    const second = updateSignalTextureState(
      state, { snare: 0.7, hat: 0.5 }, 11, config, { y: 0.8 },
    );
    assert.equal(second.spawnedChromaTracks, 0);
    assert.equal(second.spawnedHatTracks, 0);
    assert.equal(second.chromaTracks.length, 4);
    assert.ok(second.chromaTracks[0].y > firstY);
    assert.ok(second.maximumRowSpeed > 0);

    let tail = second;
    for (let frameIndex = 12; frameIndex <= 20; frameIndex += 1) {
      tail = updateSignalTextureState(state, {}, frameIndex, config, { y: 0 });
    }
    assert.equal(tail.chromaTracks.length, 0);
    assert.equal(tail.hatTracks.length, 0);
    resetSignalTextureState(state);
    assert.equal(state.resetCount, 1);
  }],
  ["shutdown clears music-reactive texture on the final frame", () => {
    const config = createConfig({
      duration: 1, renderWidth: 8, renderHeight: 8, fps: 24, intensity: 1,
    });
    const shutdown = {
      type: "shutdown",
      time: 0,
      startFrame: 0,
      frameCount: 10,
      endFrame: 10,
      strength: 1,
      direction: 0,
    };
    const musicReactivity = {
      frames: Array.from({ length: 24 }, () => ({
        kick: 1, snare: 1, hat: 1, pulse: 1, accent: 1,
      })),
    };
    const processor = new DarkSignalProcessor(
      config, [shutdown], null, null, [], musicReactivity,
    );
    const output = processor.process(Buffer.alloc(8 * 8 * 3, 120), 9);
    assert.ok(output.every((value) => value === 0));
  }],
  ["composite budget sidechains micro texture under stacked macro events", () => {
    const config = createConfig({ lowFlashMode: "on" });
    const quiet = compositeBudgetAt([{
      type: "scanPulse", strength: 0.5, startFrame: 0, frameCount: 10,
    }], 5, config);
    const peak = compositeBudgetAt([
      { type: "signalField", strength: 0.92, startFrame: 0, frameCount: 10 },
      { type: "overload", strength: 0.88, startFrame: 0, frameCount: 10 },
      { type: "shatter", strength: 1, startFrame: 0, frameCount: 10 },
    ], 5, config);
    assert.ok(peak.stackEnergy > quiet.stackEnergy * 8);
    assert.ok(peak.microGain < quiet.microGain);
    assert.ok(peak.microGain >= 0.3);
    assert.equal(peak.macroCount, 3);
    assert.equal(peak.limiterActive, true);
  }],
  ["highlight limiter compresses generated white and cyan while preserving alert red", () => {
    const config = createConfig({
      renderWidth: 4, renderHeight: 2, intensity: 1, lowFlashMode: "on",
    });
    const reference = Buffer.alloc(4 * 2 * 3, 30);
    const frame = Buffer.from([
      255, 255, 255, 0, 255, 255, 255, 20, 77, 50, 50, 50,
      255, 255, 255, 0, 255, 255, 255, 20, 77, 50, 50, 50,
    ]);
    const geometry = { face: { x: 0, y: 0, radiusX: 0.2, radiusY: 0.2 } };
    const result = applyHighlightLimiter(
      frame,
      config,
      geometry,
      { stackEnergy: 1.8, limiterActive: true },
      { pulse: 1 },
      reference,
    );
    assert.equal(result.compressedPixels, 4);
    assert.equal(frame[4], frame[5]);
    assert.deepEqual([...frame.subarray(6, 9)], [255, 20, 77]);
    assert.ok(frame[0] < frame[12]);
    assert.ok(result.maximumReduction > 0 && result.maximumReduction < 0.15);
  }],
  ["processor reports music ducking when climax events stack", () => {
    const config = createConfig({
      duration: 1, renderWidth: 96, renderHeight: 128, fps: 24, intensity: 1,
    });
    const events = [
      { type: "signalField", strength: 0.92, startFrame: 0, frameCount: 12, endFrame: 12, time: 0, impactTime: 0.2 },
      { type: "overload", strength: 0.88, startFrame: 0, frameCount: 12, endFrame: 12, time: 0 },
      { type: "shatter", strength: 1, startFrame: 0, frameCount: 12, endFrame: 12, time: 0 },
    ];
    const musicReactivity = {
      frames: Array.from({ length: 24 }, () => ({
        kick: 1, snare: 0.8, hat: 0.4, pulse: 1, accent: 1,
      })),
    };
    const processor = new DarkSignalProcessor(
      config, events, null, null, [], musicReactivity,
    );
    processor.process(Buffer.alloc(96 * 128 * 3, 24), 5);
    const diagnostics = processor.getDiagnostics();
    assert.ok(diagnostics.maximumStackEnergy > 1.5);
    assert.ok(diagnostics.minimumMicroGain < 0.65);
    assert.equal(diagnostics.maximumMacroCount, 3);
    assert.equal(diagnostics.musicDuckedFrames, 1);
    assert.ok(diagnostics.duckedMusicEnergy > 0.3);
    assert.equal(diagnostics.coherentSignalFrames, 1);
    assert.ok(diagnostics.signalTrackSpawns >= 2);
    assert.ok(diagnostics.maximumChromaTracks >= 1);
    assert.ok(diagnostics.maximumHatTracks >= 1);
  }],
  ["event schedule includes one shatter and a shutdown", () => {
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
    assert.ok(events.filter((event) => event.type === "frameCrush").length <= 4);
    const charges = events.filter((event) => event.type === "charge");
    assert.ok(charges.length >= 1 && charges.length <= 4);
    assert.ok(charges.every((event) => event.startFrame < Math.round(event.impactTime * config.fps)));
    assert.ok(charges.every((event) => Math.abs(event.endFrame - Math.round(event.impactTime * config.fps)) <= 1));
    const tension = events.find((event) => event.type === "tension");
    const signalField = events.find((event) => event.type === "signalField");
    const shatter = events.find((event) => event.type === "shatter");
    assert.ok(tension);
    assert.ok(signalField);
    assert.ok(tension.startFrame < shatter.startFrame);
    assert.ok(signalField.startFrame < shatter.startFrame);
    assert.ok(signalField.endFrame > shatter.startFrame);
    assert.equal(signalField.impactTime, shatter.time);
  }],
  ["frequency-aware analysis recognizes low-frequency beats", () => {
    const sampleRate = 22050;
    const duration = 4;
    const pcm = Buffer.alloc(sampleRate * duration * 2);
    for (let i = 0; i < sampleRate * duration; i += 1) {
      const time = i / sampleRate;
      const phase = time % 0.5;
      const value = phase < 0.10 ? Math.sin(2 * Math.PI * 82 * time) * 0.88 : 0;
      pcm.writeInt16LE(Math.round(value * 32767), i * 2);
    }
    const result = analyzeAudioPcm(pcm, sampleRate, duration);
    assert.equal(result.hasAudio, true);
    assert.ok(result.beats.some((beat) => beat.kind === "kick"));
    assert.equal(result.beatGrid.enabled, true);
    assert.ok(result.beatGrid.score > 0.8);
    assert.ok(result.beatGrid.lockedBeats >= 5);
    assert.ok(result.beatGrid.maximumShiftMs <= 24);
    assert.ok(result.beatGrid.maximumStrongShiftMs <= 8);
    assert.ok(result.beatGrid.averageAdjustedErrorMs <= result.beatGrid.averageGridErrorMs);
    assert.ok(result.tempoBpm >= 80 && result.tempoBpm <= 200);
    assert.equal(result.timingOffsetMs, -11.61);
    const closestToOneSecond = result.beats.reduce(
      (closest, beat) => Math.abs(beat.time - 1) < Math.abs(closest.time - 1) ? beat : closest,
    );
    assert.ok(Math.abs(closestToOneSecond.time - 1) < 0.025);
  }],
  ["temporal matte follows a moving subject region", () => {
    const config = createConfig({
      duration: 2,
      analysisWidth: 30,
      analysisHeight: 40,
      analysisFps: 5,
    });
    const frameSize = config.analysisWidth * config.analysisHeight;
    const buffer = Buffer.alloc(frameSize * 10, 10);
    for (let frame = 0; frame < 10; frame += 1) {
      const x0 = 7 + Math.floor(frame * 0.7);
      for (let y = 8; y < 34; y += 1) {
        for (let x = x0; x < Math.min(config.analysisWidth, x0 + 8); x += 1) {
          buffer[frame * frameSize + y * config.analysisWidth + x] = 220;
        }
      }
    }
    const mattes = buildTemporalMattes(buffer, config);
    assert.equal(mattes.frames.length, 10);
    assert.ok(mattes.stats.averageConfidence > 0);
    assert.ok(mattes.boxes.every((box) => box.x1 > box.x0 && box.y1 > box.y0));
  }],
  ["scene cuts prevent matte persistence from leaking across edits", () => {
    const config = createConfig({
      analysisWidth: 5,
      analysisHeight: 5,
      analysisFps: 5,
    });
    const subject = new Uint8Array(25);
    subject[12] = 255;
    const empty = new Uint8Array(25);
    const withoutCut = buildMatteSequence([subject, empty], config, { persistence: 0.8 });
    const withCut = buildMatteSequence([subject, empty], config, {
      persistence: 0.8,
      sceneCuts: [{ frameIndex: 1, time: 0.2 }],
    });
    const sum = (frame) => frame.reduce((total, value) => total + value, 0);
    assert.ok(sum(withoutCut.frames[1]) > 0);
    assert.equal(sum(withCut.frames[1]), 0);
  }],
  ["config keeps defaults when CLI options are undefined", () => {
    const config = createConfig({ intensity: undefined, quality: undefined });
    assert.equal(config.intensity, 0.78);
    assert.equal(config.quality, "standard");
    assert.equal(config.renderWidth, 540);
  }],
  ["low-flash mode defaults on and accepts an explicit off switch", () => {
    assert.equal(createConfig().lowFlashMode, true);
    assert.equal(createConfig({ lowFlashMode: "off" }).lowFlashMode, false);
    assert.equal(createConfig({ lowFlashMode: "on" }).lowFlashMode, true);
    assert.throws(() => createConfig({ lowFlashMode: "maybe" }), /Unknown low-flash mode/);
  }],
  ["high quality preset increases internal render resolution", () => {
    const standard = createConfig({ quality: "standard" });
    const high = createConfig({ quality: "high" });
    assert.ok(high.renderWidth > standard.renderWidth);
    assert.ok(high.crf < standard.crf);
  }],
  ["RGB analysis converts to perceptual grayscale", () => {
    const config = createConfig({ analysisWidth: 2, analysisHeight: 1 });
    const gray = rgbToGrayFrames(Buffer.from([255, 0, 0, 0, 255, 0]), config);
    assert.deepEqual([...gray], [54, 182]);
  }],
  ["matte cache preserves masks, boxes, and provider metadata", async () => {
    const config = createConfig({ analysisWidth: 3, analysisHeight: 2, analysisFps: 5 });
    const sequence = buildMatteSequence([
      Uint8Array.from([0, 255, 0, 0, 255, 0]),
      Uint8Array.from([0, 0, 255, 0, 0, 255]),
    ], config, { provider: "temporal" });
    const cachePath = path.join(os.tmpdir(), `dark-signal-${process.pid}.dsmatte`);
    try {
      await writeMatteCache(cachePath, "unit-signature", sequence);
      const restored = await readMatteCache(cachePath, "unit-signature", "temporal");
      assert.equal(restored.stats.provider, "temporal");
      assert.equal(restored.frames.length, 2);
      assert.deepEqual([...restored.frames[1]], [...sequence.frames[1]]);
      assert.deepEqual(restored.boxes[0].face, sequence.boxes[0].face);
    } finally {
      await fs.rm(cachePath, { force: true });
    }
  }],
  ["explicit matte mode does not accept a mismatched cache provider", async () => {
    const config = createConfig({ analysisWidth: 2, analysisHeight: 2 });
    const sequence = buildMatteSequence([new Uint8Array(4)], config, { provider: "temporal" });
    const cachePath = path.join(os.tmpdir(), `dark-signal-mismatch-${process.pid}.dsmatte`);
    try {
      await writeMatteCache(cachePath, "unit-signature", sequence);
      await assert.rejects(
        readMatteCache(cachePath, "unit-signature", "neural"),
        (error) => error.code === "MATTE_CACHE_MISS",
      );
    } finally {
      await fs.rm(cachePath, { force: true });
    }
  }],
  ["config discards removed matte options", () => {
    const config = createConfig({ matteMode: "mystery", matteCache: "legacy.dsmatte" });
    assert.equal("matteMode" in config || "matteCache" in config, false);
  }],
  ["scene-cut detection finds an abrupt edit without flagging stable frames", () => {
    const config = createConfig({
      analysisWidth: 12,
      analysisHeight: 8,
      analysisFps: 10,
    });
    const frameSize = config.analysisWidth * config.analysisHeight;
    const stable = Buffer.alloc(frameSize * 20, 24);
    assert.deepEqual(detectSceneCuts(stable, config), []);
    const edited = Buffer.alloc(frameSize * 20, 24);
    edited.fill(232, frameSize * 10);
    const cuts = detectSceneCuts(edited, config);
    assert.equal(cuts.length, 1);
    assert.equal(cuts[0].frameIndex, 10);
    assert.ok(cuts[0].score > cuts[0].threshold);
  }],
  ["pose stabilization derives kinetic speed and holds short dropouts", () => {
    const config = createConfig({
      analysisWidth: 20,
      analysisHeight: 32,
      analysisFps: 10,
    });
    const sequence = stabilizePoseFrames([
      syntheticPose(5),
      syntheticPose(10),
      syntheticPose(10, true),
      syntheticPose(10, true),
      syntheticPose(10, true),
    ], config);
    assert.ok(sequence.frames[1].keypoints.left_wrist.speed > 1);
    assert.equal(sequence.frames[2].keypoints.left_wrist.held, true);
    assert.equal(sequence.frames[3].keypoints.left_wrist.missing, 2);
    assert.equal(sequence.frames[4].keypoints.left_wrist, undefined);
    const pose = {
      ...sequence.frames[1],
      width: sequence.width,
      height: sequence.height,
    };
    const anchors = kineticAnchorsAt(pose, 200, 320, 0.1);
    assert.ok(anchors.some((anchor) => anchor.name === "left_wrist"));
    assert.ok(anchors.every((anchor) => anchor.speed >= 0.1));
  }],
  ["scene cuts reset pose dropout history", () => {
    const config = createConfig({
      analysisWidth: 20,
      analysisHeight: 32,
      analysisFps: 10,
    });
    const sequence = stabilizePoseFrames(
      [syntheticPose(5), syntheticPose(10), syntheticPose(10, true)],
      config,
      [{ frameIndex: 2, time: 0.2 }],
    );
    assert.equal(sequence.frames[2].keypoints.left_wrist, undefined);
  }],
  ["pose cache preserves anchors and rejects stale signatures", async () => {
    const config = createConfig({
      analysisWidth: 20,
      analysisHeight: 32,
      analysisFps: 10,
    });
    const sequence = stabilizePoseFrames([syntheticPose(5), syntheticPose(10)], config);
    const cachePath = path.join(os.tmpdir(), `dark-signal-pose-${process.pid}.dspose`);
    try {
      await writePoseCache(cachePath, "pose-unit-signature", sequence);
      const restored = await readPoseCache(cachePath, "pose-unit-signature", "movenet");
      assert.equal(restored.stats.provider, "movenet");
      assert.equal(restored.frames[1].keypoints.left_wrist.x, sequence.frames[1].keypoints.left_wrist.x);
      await assert.rejects(
        readPoseCache(cachePath, "stale-signature", "auto"),
        (error) => error.code === "POSE_CACHE_MISS",
      );
    } finally {
      await fs.rm(cachePath, { force: true });
    }
  }],
  ["pose-driven effects process a frame without leaking outside the buffer", () => {
    const config = createConfig({
      duration: 1,
      renderWidth: 24,
      renderHeight: 32,
      fps: 30,
      intensity: 0.8,
    });
    const poseFrames = Array.from({ length: 15 }, (_, frameIndex) => ({
      time: frameIndex / 15,
      score: 0.9,
      keypoints: {
        left_shoulder: { x: 7, y: 7, score: 0.9, vx: 0, vy: 0, speed: 0 },
        right_shoulder: { x: 13, y: 7, score: 0.9, vx: 0, vy: 0, speed: 0 },
        left_elbow: { x: 6, y: 11, score: 0.9, vx: 0.2, vy: 0.1, speed: 0.22 },
        left_wrist: { x: 5 + frameIndex * 0.2, y: 14, score: 0.9, vx: 0.3, vy: 0.1, speed: 0.32 },
        right_wrist: { x: 15, y: 14, score: 0.9, vx: -0.3, vy: 0.1, speed: 0.32 },
        left_hip: { x: 8, y: 16, score: 0.9, vx: 0, vy: 0, speed: 0 },
        right_hip: { x: 12, y: 16, score: 0.9, vx: 0, vy: 0, speed: 0 },
        left_ankle: { x: 8, y: 27, score: 0.9, vx: 0.1, vy: 0.2, speed: 0.22 },
        right_ankle: { x: 12, y: 27, score: 0.9, vx: -0.1, vy: 0.2, speed: 0.22 },
      },
    }));
    const poses = {
      width: 20,
      height: 32,
      fps: 15,
      frames: poseFrames,
      stats: { provider: "movenet" },
    };
    const processor = new DarkSignalProcessor(config, [{
      type: "scanPulse",
      startFrame: 0,
      frameCount: 12,
      strength: 0.8,
      direction: 1,
    }], null, poses);
    const input = Buffer.alloc(config.renderWidth * config.renderHeight * 3, 32);
    const output = processor.process(input, 4);
    assert.equal(output.length, input.length);
    assert.notDeepEqual(output, input);
  }],
  ["frame motion analysis exposes a coherent diagonal vector", () => {
    const config = createConfig({
      duration: 1.2,
      analysisWidth: 30,
      analysisHeight: 40,
      analysisFps: 5,
    });
    const frameSize = config.analysisWidth * config.analysisHeight;
    const buffer = Buffer.alloc(frameSize * 6, 10);
    for (let frameIndex = 0; frameIndex < 6; frameIndex += 1) {
      const x0 = 6 + frameIndex;
      const y0 = 7 + frameIndex * 2;
      for (let y = y0; y < y0 + 6; y += 1) {
        for (let x = x0; x < x0 + 5; x += 1) {
          buffer[frameIndex * frameSize + y * config.analysisWidth + x] = 240;
        }
      }
    }
    const samples = analyzeGrayFrames(buffer, config);
    assert.ok(Math.max(...samples.map((sample) => sample.vectorX)) > 0.15);
    assert.ok(Math.max(...samples.map((sample) => sample.vectorY)) > 0.25);
    assert.ok(samples.some((sample) => sample.coherence > 0.4));
  }],
  ["pose kinetics preserves vertical and diagonal anchor flow", () => {
    const poses = {
      width: 20,
      height: 32,
      fps: 10,
      stats: { provider: "movenet" },
      frames: [{
        score: 0.92,
        keypoints: {
          left_wrist: {
            x: 6,
            y: 14,
            score: 0.94,
            held: false,
            speed: 0.82,
            vx: 0.46,
            vy: -0.62,
          },
        },
      }],
    };
    const kinetics = poseKineticsAt(poses, 0);
    assert.ok(kinetics.vectorX > 0.45);
    assert.ok(kinetics.vectorY < -0.6);
    assert.equal(kinetics.direction, 1);
  }],
  ["scheduled peak effects inherit the two-dimensional motion vector", () => {
    const config = createConfig({ duration: 8, fps: 30, analysisFps: 10 });
    const audio = {
      hasAudio: true,
      beats: [{ time: 6, strength: 0.92, kind: "kick" }],
    };
    const motion = [{
      time: 6,
      energy: 0.9,
      direction: 1,
      vectorX: 0.18,
      vectorY: 0.82,
      coherence: 0.74,
    }];
    const resolved = resolveEventVector({ motion: motion[0] }, -1);
    assert.equal(resolved.source, "motion");
    assert.equal(resolved.y, 0.82);
    const events = scheduleEvents(audio, motion, config);
    const shatter = events.find((event) => event.type === "shatter");
    assert.equal(shatter.vectorSource, "motion");
    assert.equal(shatter.vectorX, 0.18);
    assert.equal(shatter.vectorY, 0.82);
    assert.ok(shatter.vectorMagnitude > 0.8);
  }],
  ["pose kinetics can promote a large dance move to the visual climax", () => {
    const config = createConfig({ duration: 8, analysisFps: 10 });
    const audio = {
      hasAudio: true,
      beats: [
        { time: 5.4, strength: 0.90, kind: "kick" },
        { time: 6.0, strength: 0.78, kind: "kick" },
      ],
    };
    const motion = Array.from({ length: 80 }, (_, index) => ({
      time: index / 10,
      energy: 0,
      direction: 1,
    }));
    const frames = Array.from({ length: 80 }, (_, index) => {
      const isPeak = index === 60;
      const anchor = (x) => ({
        x,
        y: 20,
        score: 0.95,
        vx: isPeak ? -1.2 : 0,
        vy: 0,
        speed: isPeak ? 2.2 : 0,
        held: false,
      });
      return {
        time: index / 10,
        score: 0.9,
        keypoints: {
          left_wrist: anchor(6),
          right_wrist: anchor(14),
          left_ankle: anchor(8),
          right_ankle: anchor(12),
        },
      };
    });
    const poses = {
      width: 20,
      height: 32,
      fps: 10,
      frames,
      stats: { provider: "movenet" },
    };
    const events = scheduleEvents(audio, motion, config, poses);
    const shatter = events.find((event) => event.type === "shatter");
    assert.equal(shatter.time, 6.0);
    assert.equal(shatter.direction, -1);
    assert.equal(shatter.vectorSource, "pose");
    assert.ok(shatter.vectorX < -0.9);
  }],
  ["layered frame crush keeps the subject stable while shifting the background", () => {
    const config = createConfig({
      renderWidth: 8,
      renderHeight: 4,
      fps: 30,
      intensity: 1,
    });
    const frame = Buffer.alloc(config.renderWidth * config.renderHeight * 3);
    for (let y = 0; y < config.renderHeight; y += 1) {
      for (let x = 0; x < config.renderWidth; x += 1) {
        const index = (y * config.renderWidth + x) * 3;
        frame[index] = x * 24;
        frame[index + 1] = y * 40;
        frame[index + 2] = 80 + x * 8;
      }
    }
    const mask = new Uint8Array(config.renderWidth * config.renderHeight);
    for (let y = 0; y < config.renderHeight; y += 1) {
      mask[y * config.renderWidth + 3] = 255;
      mask[y * config.renderWidth + 4] = 255;
    }
    const matte = {
      mask,
      box: { x0: 3, y0: 0, x1: 4, y1: 3, confidence: 0.92 },
      provider: "neural",
      width: config.renderWidth,
      height: config.renderHeight,
    };
    const event = { startFrame: 0, frameCount: 10, strength: 1, direction: 1 };
    const output = applyFrameCrush(frame, event, 1, config, matte);
    const subjectIndex = (2 * config.renderWidth + 3) * 3;
    const backgroundIndex = (2 * config.renderWidth + 6) * 3;
    assert.ok(matteDepthReliability(matte) > 0.9);
    assert.deepEqual(
      [...output.subarray(subjectIndex, subjectIndex + 3)],
      [...frame.subarray(subjectIndex, subjectIndex + 3)],
    );
    assert.notDeepEqual(
      [...output.subarray(backgroundIndex, backgroundIndex + 3)],
      [...frame.subarray(backgroundIndex, backgroundIndex + 3)],
    );
  }],
  ["frame crush follows vertical action vectors in both directions", () => {
    const config = createConfig({
      renderWidth: 8,
      renderHeight: 8,
      fps: 30,
      intensity: 1,
      lowFlashMode: "off",
    });
    const frame = Buffer.alloc(8 * 8 * 3);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const index = (y * 8 + x) * 3;
        frame[index] = x * 18;
        frame[index + 1] = y * 30;
        frame[index + 2] = 48;
      }
    }
    const baseEvent = { startFrame: 0, frameCount: 10, strength: 1, direction: 1, vectorX: 0 };
    const downward = applyFrameCrush(frame, { ...baseEvent, vectorY: 1 }, 1, config, null);
    const upward = applyFrameCrush(frame, { ...baseEvent, vectorY: -1 }, 1, config, null);
    const sampleIndex = (4 * 8 + 4) * 3 + 1;
    assert.notEqual(downward[sampleIndex], upward[sampleIndex]);
    assert.ok(downward[sampleIndex] < upward[sampleIndex]);
  }],
  ["low-confidence mattes fall back to global frame crush", () => {
    const config = createConfig({ renderWidth: 8, renderHeight: 4, fps: 30, intensity: 1 });
    const frame = Buffer.from(Array.from({ length: 8 * 4 * 3 }, (_, index) => index % 251));
    const matte = {
      mask: new Uint8Array(8 * 4).fill(255),
      box: { x0: 2, y0: 0, x1: 5, y1: 3, confidence: 0.05 },
      provider: "temporal",
      width: 8,
      height: 4,
    };
    const output = applyFrameCrush(
      frame,
      { startFrame: 0, frameCount: 10, strength: 1, direction: 1 },
      1,
      config,
      matte,
    );
    assert.ok(matteDepthReliability(matte) < 0.22);
    assert.notDeepEqual(output, frame);
  }],
  ["kinetic trails clean up within three inactive frames", () => {
    const config = createConfig({ renderWidth: 24, renderHeight: 32, fps: 30, intensity: 0.8 });
    const system = new KineticTrailSystem(config);
    const anchor = (x, vx) => ({
      x,
      y: 16,
      score: 0.92,
      vx,
      vy: 0.1,
      speed: 0.44,
    });
    const pose = {
      width: 20,
      height: 32,
      keypoints: {
        left_wrist: anchor(6, 0.4),
        right_wrist: anchor(14, -0.4),
        left_ankle: anchor(8, 0.2),
        right_ankle: anchor(12, -0.2),
      },
    };
    const event = { type: "charge", startFrame: 0, frameCount: 8, strength: 0.7 };
    const frame = Buffer.alloc(config.renderWidth * config.renderHeight * 3);
    system.updateAndRender(frame, pose, event, 2, () => 0.5);
    assert.ok(system.particleCount > 0);
    for (let frameIndex = 3; frameIndex <= 5; frameIndex += 1) {
      system.updateAndRender(frame, null, null, frameIndex, () => 0.5);
    }
    assert.equal(system.particleCount, 0);
  }],
  ["output frame sampling measures blank runs and image levels", () => {
    const width = 4;
    const height = 4;
    const frameSize = width * height;
    const buffer = Buffer.alloc(frameSize * 4);
    buffer.fill(24, 0, frameSize);
    buffer.fill(0, frameSize, frameSize * 2);
    buffer.fill(48, frameSize * 2, frameSize * 3);
    buffer.fill(72, frameSize * 3);
    const metrics = analyzeValidationFrames(buffer, { width, height, fps: 4 });
    assert.equal(metrics.sampledFrames, 4);
    assert.equal(metrics.blankFrames, 1);
    assert.equal(metrics.maximumConsecutiveBlankFrames, 1);
    assert.equal(metrics.blankFrameRatio, 0.25);
    assert.ok(metrics.averageLuma > 30);
  }],
  ["output quality gate accepts valid exports and rejects broken ones", () => {
    const config = createConfig();
    const base = {
      fileSize: 2_000_000,
      probe: { duration: 8, width: 1080, height: 1920, fps: 30, hasAudio: true },
      frameMetrics: {
        sampleFps: 4,
        sampledFrames: 32,
        averageLuma: 52,
        averageContrast: 28,
        blankFrames: 1,
        blankFrameRatio: 0.031,
        maximumConsecutiveBlankFrames: 1,
      },
      config,
      inputInfo: { hasAudio: true },
      renderResult: { duration: 8, frameCount: 240 },
    };
    assert.equal(evaluateOutputQuality(base).passed, true);
    const broken = evaluateOutputQuality({
      ...base,
      fileSize: 20,
      probe: { ...base.probe, width: 720, hasAudio: false },
      frameMetrics: {
        ...base.frameMetrics,
        blankFrameRatio: 0.6,
        maximumConsecutiveBlankFrames: 5,
      },
    });
    assert.equal(broken.passed, false);
    assert.ok(broken.errors.some((message) => message.includes("resolution")));
    assert.ok(broken.errors.some((message) => message.includes("audio")));
  }],
  ["config rejects unknown pose providers early", () => {
    assert.throws(() => createConfig({ poseMode: "mystery" }), /Unknown pose mode/);
  }],
  ["style presets remain deterministic and explicit overrides win", () => {
    const balanced = createConfig();
    const impact = createConfig({ stylePreset: "impact" });
    const safe = createConfig({ stylePreset: "safe" });
    const custom = createConfig({
      stylePreset: "impact",
      intensity: 0.42,
      lowFlashMode: "on",
    });
    assert.equal(impact.signalDensity, 1.52);
    assert.equal(impact.musicResponse, 1.44);
    assert.equal(impact.trailDensity, 1.72);
    assert.equal(impact.peakField, 1.58);
    assert.equal(safe.signalDensity, 0.82);
    assert.equal(safe.peakField, 0.78);
    assert.equal(safe.musicResponse, 0.78);
    assert.equal(balanced.musicResponse, 1.14);
    assert.equal(balanced.stylePreset, "balanced");
    assert.equal(balanced.intensity, 0.78);
    assert.equal(impact.intensity, 0.9);
    assert.equal(impact.lowFlashMode, false);
    assert.equal(safe.intensity, 0.66);
    assert.equal(safe.lowFlashMode, true);
    assert.equal(custom.intensity, 0.42);
    assert.equal(custom.lowFlashMode, true);
    assert.throws(() => createConfig({ stylePreset: "unknown" }), /Unknown style preset/);
  }],
  ["A/B summaries count events and report right-minus-left deltas", () => {
    const result = {
      output: "balanced.mp4",
      duration: 8,
      frameCount: 240,
      beatCount: 16,
      sceneCutCount: 1,
      config: createConfig(),
    };
    const analysis = {
      events: [
        { type: "scanPulse", time: 1, vectorSource: "motion", vectorY: 0.35 },
        { type: "scanPulse", time: 2, vectorSource: "motion", vectorY: -0.52 },
        { type: "shatter", time: 6.25, vectorSource: "pose", vectorY: -0.78 },
      ],
      audio: {
        reactivity: { source: "detected", maximumPulse: 0.9 },
        beatGrid: { score: 0.9, lockedBeats: 8, adjustedBeats: 6, rejectedBeats: 1, maximumShiftMs: 14, maximumStrongShiftMs: 6, averageGridErrorMs: 28, averageAdjustedErrorMs: 16 },
      },
      matte: { provider: "neural", averageConfidence: 0.82, cacheHit: true },
      pose: { provider: "movenet", detectedFrameRatio: 0.75, averageConfidence: 0.88 },
      outputQuality: { fileSize: 1000, averageLuma: 40, averageContrast: 25 },
      effectDiagnostics: {
        layeredDepthFrames: 12,
        chargeFrames: 8,
        vectorDrivenFrames: 20,
        maximumVerticalVector: 0.78,
        musicReactiveFrames: 50,
        musicTextureEnergy: 12.5,
        spectralChromaFrames: 10,
        maximumChromaRows: 3,
        maximumMusicPulse: 0.9,
        musicDuckedFrames: 6,
        duckedMusicEnergy: 1.4,
        maximumStackEnergy: 1.62,
        minimumMicroGain: 0.55,
        maximumMacroCount: 3,
        highlightLimiterFrames: 12,
        highlightCompressedPixels: 400,
        maximumCompressedPixelRatio: 0.04,
        maximumHighlightReduction: 0.09,
        peakPreLimitLuma: 255,
        coherentSignalFrames: 8,
        signalTrackSpawns: 8,
        maximumChromaTracks: 3,
        maximumHatTracks: 1,
        maximumSignalRowSpeed: 0.00145,
        signalTrackResets: 0,
      },
    };
    assert.deepEqual(countEvents(analysis.events), { scanPulse: 2, shatter: 1 });
    const left = summarizeRender(result, analysis, 1000);
    const right = {
      ...left,
      eventCount: 4,
      peakTime: 6.5,
      renderMs: 1200,
      outputQuality: { fileSize: 1150, averageLuma: 43.25, averageContrast: 27 },
      beatGrid: { score: 0.92, lockedBeats: 9, adjustedBeats: 8, rejectedBeats: 1, maximumShiftMs: 16, maximumStrongShiftMs: 8, averageGridErrorMs: 27, averageAdjustedErrorMs: 14 },
      effectDiagnostics: {
        layeredDepthFrames: 15,
        chargeFrames: 9,
        vectorDrivenFrames: 27,
        maximumVerticalVector: 0.9,
        musicReactiveFrames: 50,
        musicTextureEnergy: 18.75,
        spectralChromaFrames: 14,
        maximumChromaRows: 5,
        maximumMusicPulse: 0.9,
        musicDuckedFrames: 10,
        duckedMusicEnergy: 2.1,
        maximumStackEnergy: 1.85,
        minimumMicroGain: 0.48,
        maximumMacroCount: 4,
        highlightLimiterFrames: 18,
        highlightCompressedPixels: 550,
        maximumCompressedPixelRatio: 0.0525,
        maximumHighlightReduction: 0.11,
        peakPreLimitLuma: 255,
        coherentSignalFrames: 12,
        signalTrackSpawns: 14,
        maximumChromaTracks: 5,
        maximumHatTracks: 2,
        maximumSignalRowSpeed: 0.003,
        signalTrackResets: 1,
      },
    };
    const delta = compareSummaries(left, right);
    assert.equal(left.eventCounts.scanPulse, 2);
    assert.equal(left.peakTime, 6.25);
    assert.equal(left.vectorSources.motion, 2);
    assert.equal(left.vectorSources.pose, 1);
    assert.equal(left.maximumEventVerticalVector, 0.78);
    assert.equal(delta.vectorDrivenFrames, 7);
    assert.equal(left.musicReactivity.source, "detected");
    assert.equal(delta.musicReactiveFrames, 0);
    assert.equal(delta.musicTextureEnergy, 6.25);
    assert.equal(delta.spectralChromaFrames, 4);
    assert.equal(delta.maximumChromaRows, 2);
    assert.equal(delta.maximumMusicPulse, 0);
    assert.equal(delta.musicDuckedFrames, 4);
    assert.equal(delta.duckedMusicEnergy, 0.7);
    assert.equal(delta.maximumStackEnergy, 0.23);
    assert.equal(delta.minimumMicroGain, -0.07);
    assert.equal(delta.maximumMacroCount, 1);
    assert.equal(delta.highlightLimiterFrames, 6);
    assert.equal(delta.highlightCompressedPixels, 150);
    assert.equal(delta.maximumCompressedPixelRatio, 0.0125);
    assert.equal(delta.maximumHighlightReduction, 0.02);
    assert.equal(delta.peakPreLimitLuma, 0);
    assert.equal(delta.coherentSignalFrames, 4);
    assert.equal(delta.signalTrackSpawns, 6);
    assert.equal(delta.maximumChromaTracks, 2);
    assert.equal(delta.maximumHatTracks, 1);
    assert.equal(delta.maximumSignalRowSpeed, 0.00155);
    assert.equal(delta.signalTrackResets, 1);
    assert.equal(delta.eventCount, 1);
    assert.equal(delta.peakTime, 0.25);
    assert.equal(delta.beatGridScore, 0.02);
    assert.equal(delta.beatGridLockedBeats, 1);
    assert.equal(delta.beatGridAdjustedBeats, 2);
    assert.equal(delta.beatGridRejectedBeats, 0);
    assert.equal(delta.beatGridMaximumShiftMs, 2);
    assert.equal(delta.beatGridMaximumStrongShiftMs, 2);
    assert.equal(delta.beatGridAverageErrorMs, -1);
    assert.equal(delta.beatGridAverageAdjustedErrorMs, -2);
    assert.equal(delta.averageLuma, 3.25);
    assert.equal(delta.fileSize, 150);
    assert.equal(delta.layeredDepthFrames, 3);
    assert.equal(delta.renderMs, 200);
    assert.equal(delta.maximumVerticalVector, 0.12);
  }],
  ["temporal density creates a readable establish, peak, and resolve arc", () => {
    const duration = 8;
    const peakTime = 6;
    const establish = temporalDensityAt(0.2, duration, peakTime);
    const build = temporalDensityAt(4, duration, peakTime);
    const peak = temporalDensityAt(peakTime, duration, peakTime);
    const resolve = temporalDensityAt(7.7, duration, peakTime);
    assert.ok(build > establish);
    assert.ok(peak > build);
    assert.ok(resolve < build);
    assert.ok(peak <= 1.2);
  }],
  ["signal field envelope rises into impact and decays immediately after", () => {
    const event = {
      time: 5.66,
      impactTime: 6,
      startFrame: 170,
      endFrame: 191,
    };
    const early = signalFieldEnvelope(event, 171, 30);
    const impact = signalFieldEnvelope(event, 180, 30);
    const decay = signalFieldEnvelope(event, 187, 30);
    assert.ok(impact > early);
    assert.ok(impact > decay);
    assert.ok(decay > 0);
  }],
  ["gesture arcs follow moving anchors and clean up after pose loss", () => {
    const config = createConfig({ renderWidth: 24, renderHeight: 32, fps: 30 });
    const system = new GestureArcSystem(config);
    const pose = (wristX) => ({
      width: 20,
      height: 32,
      keypoints: {
        left_wrist: {
          x: wristX,
          y: 14,
          score: 0.92,
          vx: 0.42,
          vy: 0.08,
          speed: 0.43,
        },
      },
    });
    const event = { type: "signalField", startFrame: 0, frameCount: 12, strength: 0.9 };
    const frame = Buffer.alloc(config.renderWidth * config.renderHeight * 3);
    system.updateAndRender(frame, pose(6), event, 0, 1, null);
    system.updateAndRender(frame, pose(10), event, 1, 1.1, null);
    assert.ok(system.segmentCount > 0);
    assert.ok(frame.some((value) => value > 0));
    for (let frameIndex = 2; frameIndex <= 5; frameIndex += 1) {
      system.updateAndRender(frame, null, null, frameIndex, 1, null);
    }
    assert.equal(system.segmentCount, 0);
  }],
];
let failed = 0;
for (const [name, run] of tests) {
  try {
    await run();
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}
if (failed > 0) process.exitCode = 1;
else console.log(`\n${tests.length} tests passed.`);
