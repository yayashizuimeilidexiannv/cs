import fs from "node:fs/promises";
import path from "node:path";
import { createConfig } from "./config.js";
import {
  extractAudioPcm,
  extractAnalysisRgbFrames,
  rgbToGrayFrames,
  probeInput,
  renderVideo,
} from "./ffmpeg.js";
import { analyzeAudioPcm } from "./audio-analysis.js";
import { analyzeGrayFrames } from "./motion-analysis.js";
import { scheduleEvents } from "./event-scheduler.js";
import { DarkSignalProcessor } from "./effects.js";
import { detectSceneCuts } from "./scene-analysis.js";
import { createPoseAnalysis } from "./pose-analysis.js";
import { validateRenderedOutput } from "./output-validation.js";
import { buildMusicReactivity } from "./music-reactivity.js";

export async function renderDarkSignal({
  inputPath,
  outputPath,
  options = {},
  analysisPath = null,
  onStatus = () => {},
  onProgress = () => {},
}) {
  const absoluteInput = path.resolve(inputPath);
  const absoluteOutput = path.resolve(outputPath);
  const inputStat = await fs.stat(absoluteInput);
  if (!inputStat.isFile()) throw new Error(`Input is not a file: ${absoluteInput}`);
  if (absoluteInput === absoluteOutput) throw new Error("Input and output paths must be different.");

  await fs.mkdir(path.dirname(absoluteOutput), { recursive: true });
  const probe = await probeInput(absoluteInput);
  if (probe.duration !== null && probe.duration < 1) {
    throw new Error(`Input video is too short (${probe.duration.toFixed(2)}s).`);
  }

  const requestedConfig = createConfig(options);
  const config = createConfig({
    ...requestedConfig,
    duration: probe.duration
      ? Math.min(requestedConfig.duration, probe.duration)
      : requestedConfig.duration,
  });

  onStatus("Analyzing music and motion");
  const [pcm, rgbFrames] = await Promise.all([
    extractAudioPcm(absoluteInput, config),
    extractAnalysisRgbFrames(absoluteInput, config),
  ]);
  const grayFrames = rgbToGrayFrames(rgbFrames, config);
  const audio = analyzeAudioPcm(pcm, config.audioSampleRate, config.duration);
  const musicReactivity = buildMusicReactivity(audio, config);
  const motion = analyzeGrayFrames(grayFrames, config);
  const sceneCuts = detectSceneCuts(grayFrames, config);
  const poses = await createPoseAnalysis({
    inputPath: absoluteInput,
    outputPath: absoluteOutput,
    rgbFrames,
    config,
    sceneCuts,
    poseMode: config.poseMode,
    poseCache: options.poseCache,
    onStatus,
  });
  const events = scheduleEvents(audio, motion, config, poses);
  const analysis = {
    input: absoluteInput,
    output: absoluteOutput,
    inputInfo: probe,
    config,
    audio: {
      hasAudio: audio.hasAudio,
      beatCount: audio.beats.length,
      tempoBpm: audio.tempoBpm,
      timingOffsetMs: audio.timingOffsetMs,
      beatGrid: audio.beatGrid,
      beats: audio.beats,
      reactivity: musicReactivity.stats,
    },
    motion,
    matte: {
      provider: "off",
      requestedMode: "off",
      frameCount: 0,
      averageConfidence: 0,
      cacheHit: false,
      reason: "Pose-only renderer: pixel subject mattes are disabled",
    },
    pose: poses.stats,
    sceneCuts,
    events,
  };


  onStatus(`Rendering ${events.length} beat-synced events`);
  const processor = new DarkSignalProcessor(
    config, events, null, poses, sceneCuts, musicReactivity,
  );
  const renderResult = await renderVideo({
    inputPath: absoluteInput,
    outputPath: absoluteOutput,
    config,
    processFrame: (frame, frameIndex) => processor.process(frame, frameIndex),
    onProgress,
  });
  const effectDiagnostics = processor.getDiagnostics();
  analysis.effectDiagnostics = effectDiagnostics;
  const outputQuality = await validateRenderedOutput({
    outputPath: absoluteOutput,
    config,
    inputInfo: probe,
    renderResult,
    onStatus,
  });
  analysis.outputQuality = outputQuality;

  if (analysisPath) {
    const absoluteAnalysisPath = path.resolve(analysisPath);
    await fs.mkdir(path.dirname(absoluteAnalysisPath), { recursive: true });
    await fs.writeFile(absoluteAnalysisPath, `${JSON.stringify(analysis, null, 2)}\n`, "utf8");
  }

  return {
    ...renderResult,
    input: absoluteInput,
    output: absoluteOutput,
    inputInfo: probe,
    config,
    audioDetected: audio.hasAudio,
    beatCount: audio.beats.length,
    eventCount: events.length,
    events,
    sceneCutCount: sceneCuts.length,
    outputQuality,
    effectDiagnostics,
    poseProvider: poses.stats.provider,
  };
}
