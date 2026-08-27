import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { ffmpegPath } from "../src/ffmpeg.js";
import { renderDarkSignal } from "../src/renderer.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(projectRoot, "output");
const inputPath = path.join(outputDir, "synthetic-dance-input.mp4");
const outputPath = path.join(outputDir, "synthetic-dark-signal.mp4");
const analysisPath = path.join(outputDir, "synthetic-analysis.json");

async function runFfmpeg(args) {
  const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [code] = await once(child, "close");
  if (code !== 0) throw new Error(stderr);
}

await fs.mkdir(outputDir, { recursive: true });
console.log("Generating synthetic 8-second test video...");
await runFfmpeg([
  "-y",
  "-f", "lavfi",
  "-i", "testsrc2=size=360x640:rate=30:duration=8",
  "-f", "lavfi",
  "-i", "sine=frequency=82:sample_rate=44100:duration=8",
  "-shortest",
  "-c:v", "libx264",
  "-pix_fmt", "yuv420p",
  "-c:a", "aac",
  inputPath,
]);

console.log("Rendering DARK//SIGNAL smoke test...");
const result = await renderDarkSignal({
  inputPath,
  outputPath,
  analysisPath,
  options: { intensity: 0.82, seed: 42 },
  onStatus: (message) => console.log(message),
  onProgress: (progress) => {
    if (Math.round(progress * 100) % 25 === 0) {
      process.stdout.write(`\r${Math.round(progress * 100)}%`);
    }
  },
});
process.stdout.write("\n");

const stat = await fs.stat(outputPath);
if (stat.size < 100_000) throw new Error(`Smoke output is unexpectedly small: ${stat.size}`);
if (result.frameCount < 200) throw new Error(`Smoke output has too few frames: ${result.frameCount}`);
const analysis = JSON.parse(await fs.readFile(analysisPath, "utf8"));
if (!["neural", "temporal"].includes(analysis.matte?.provider)) {
  throw new Error(`Smoke matte provider is invalid: ${analysis.matte?.provider}`);
}
const matteCachePath = path.join(outputDir, "synthetic-dark-signal.dsmatte");
const matteCacheStat = await fs.stat(matteCachePath);
if (matteCacheStat.size < 10_000) throw new Error("Smoke matte cache is unexpectedly small.");
const poseCachePath = path.join(outputDir, "synthetic-dark-signal.dspose");
const poseCacheStat = await fs.stat(poseCachePath);
if (poseCacheStat.size < 1_000) throw new Error("Smoke pose cache is unexpectedly small.");
if (!["movenet", "none"].includes(analysis.pose?.provider)) {
  throw new Error(`Smoke pose provider is invalid: ${analysis.pose?.provider}`);
}
if (!result.outputQuality?.passed || !analysis.outputQuality?.passed) {
  throw new Error("Smoke output quality gate did not pass.");
}
if (analysis.outputQuality.width !== 1080 || analysis.outputQuality.height !== 1920) {
  throw new Error(`Unexpected validated resolution: ${analysis.outputQuality.width}x${analysis.outputQuality.height}`);
}
const crushFrames = (analysis.effectDiagnostics?.layeredDepthFrames ?? 0)
  + (analysis.effectDiagnostics?.globalCrushFrames ?? 0);
if (crushFrames < 1) {
  throw new Error("Smoke render did not exercise the depth-crush path.");
}
if ((analysis.effectDiagnostics?.tensionFrames ?? 0) < 1) {
  throw new Error("Smoke render did not exercise the pre-impact tension path.");
}
if ((analysis.effectDiagnostics?.signalFieldFrames ?? 0) < 1) {
  throw new Error("Smoke render did not exercise the peak signal field.");
}
if ((analysis.effectDiagnostics?.vectorDrivenFrames ?? 0) < 1) {
  throw new Error("Smoke render did not exercise two-dimensional vector-driven effects.");
}
if ((analysis.effectDiagnostics?.maximumVerticalVector ?? 0) < 0.1) {
  throw new Error("Smoke render did not preserve a meaningful vertical motion vector.");
}
if ((analysis.effectDiagnostics?.maximumTemporalDensity ?? 0) < 1.15) {
  throw new Error("Smoke render did not reach the designed temporal peak density.");
}
const musicStats = analysis.audio?.reactivity;
if (!musicStats || musicStats.reactiveFrames < 30) {
  throw new Error("Smoke render did not build a meaningful music-reactivity curve.");
}
if (musicStats.reactiveFrames > result.frameCount * 0.78) {
  throw new Error("Smoke music-reactivity curve is too dense to preserve beat contrast.");
}
if ((analysis.effectDiagnostics?.musicReactiveFrames ?? 0) < 30) {
  throw new Error("Smoke render did not exercise the continuous music-response layer.");
}
if ((analysis.effectDiagnostics?.musicTextureEnergy ?? 0) < 5) {
  throw new Error("Smoke render music texture energy is unexpectedly low.");
}
if ((analysis.effectDiagnostics?.spectralChromaFrames ?? 0) < 1) {
  throw new Error("Smoke render did not exercise snare-driven spectral chroma slices.");
}
if ((analysis.effectDiagnostics?.maximumChromaRows ?? 0) > 8) {
  throw new Error("Smoke render spectral chroma density exceeded the cleanup limit.");
}
if ((analysis.effectDiagnostics?.maximumMusicPulse ?? 0) > 1) {
  throw new Error("Smoke render music pulse exceeded its normalized range.");
}
const diagnostics = analysis.effectDiagnostics ?? {};
if (diagnostics.maximumStackEnergy < 1.2 || diagnostics.maximumMacroCount < 2) {
  throw new Error("Smoke render did not exercise stacked macro-effect governance.");
}
if (diagnostics.minimumMicroGain < 0.3 || diagnostics.minimumMicroGain >= 0.8) {
  throw new Error("Smoke render composite sidechain gain is outside the designed range.");
}
if (diagnostics.musicDuckedFrames < 1 || diagnostics.duckedMusicEnergy <= 0) {
  throw new Error("Smoke render did not duck music texture under macro effects.");
}
if (diagnostics.highlightLimiterFrames < 1 || diagnostics.highlightCompressedPixels < 1) {
  throw new Error("Smoke render did not exercise generated-highlight limiting.");
}
if (diagnostics.maximumCompressedPixelRatio > 0.03) {
  throw new Error("Smoke render highlight limiter is affecting too much of the frame.");
}
if (diagnostics.maximumHighlightReduction <= 0 || diagnostics.maximumHighlightReduction > 0.18) {
  throw new Error("Smoke render highlight reduction is outside the detail-preserving range.");
}
if (diagnostics.coherentSignalFrames < diagnostics.spectralChromaFrames) {
  throw new Error("Smoke signal tracks did not preserve their chroma lifecycle.");
}
if (diagnostics.signalTrackSpawns < 4) {
  throw new Error("Smoke render did not trigger enough coherent music-signal tracks.");
}
if (diagnostics.maximumChromaTracks < 1 || diagnostics.maximumChromaTracks > 8) {
  throw new Error("Smoke chroma-track density is outside the readable range.");
}
if (diagnostics.maximumHatTracks < 1 || diagnostics.maximumHatTracks > 4) {
  throw new Error("Smoke Hat micro-track density is outside the readable range.");
}
if (diagnostics.maximumSignalRowSpeed <= 0 || diagnostics.maximumSignalRowSpeed > 0.012) {
  throw new Error("Smoke signal-row drift speed is outside the coherent range.");
}
const beatGrid = analysis.audio?.beatGrid;
if (!beatGrid || typeof beatGrid.enabled !== "boolean") {
  throw new Error("Smoke render did not report beat-grid diagnostics.");
}
if (beatGrid.enabled) {
  if (beatGrid.score < 0.52 || beatGrid.lockedBeats < 3) {
    throw new Error("Smoke beat grid enabled without enough phase evidence.");
  }
  if (beatGrid.maximumShiftMs > 24.01 || beatGrid.maximumStrongShiftMs > 8.01) {
    throw new Error("Smoke beat-grid adjustment exceeded transient-preservation limits.");
  }
  if (beatGrid.averageAdjustedErrorMs > beatGrid.averageGridErrorMs + 0.001) {
    throw new Error("Smoke beat-grid adjustment did not reduce timing error.");
  }
}
if ((analysis.audio?.timingOffsetMs ?? 0) > 0 || (analysis.audio?.timingOffsetMs ?? 0) < -20) {
  throw new Error("Smoke render audio timing compensation is outside the expected range.");
}

console.log(JSON.stringify({
  outputPath,
  bytes: stat.size,
  duration: result.duration,
  frames: result.frameCount,
  events: result.eventCount,
  matteProvider: analysis.matte.provider,
  matteCacheBytes: matteCacheStat.size,
  poseProvider: analysis.pose.provider,
  poseCacheBytes: poseCacheStat.size,
  validation: {
    averageLuma: analysis.outputQuality.averageLuma,
    averageContrast: analysis.outputQuality.averageContrast,
    blankFrameRatio: analysis.outputQuality.blankFrameRatio,
  },
  effectDiagnostics: analysis.effectDiagnostics,
}, null, 2));
