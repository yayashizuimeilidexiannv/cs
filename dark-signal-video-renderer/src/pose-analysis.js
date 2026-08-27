import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { clamp } from "./config.js";

const POSE_CACHE_VERSION = 1;
const VALID_POSE_MODES = new Set(["auto", "movenet", "off"]);
const KEYPOINT_NAMES = [
  "nose", "left_eye", "right_eye", "left_ear", "right_ear",
  "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
  "left_wrist", "right_wrist", "left_hip", "right_hip",
  "left_knee", "right_knee", "left_ankle", "right_ankle",
];
export const POSE_EDGES = [
  ["left_shoulder", "right_shoulder"],
  ["left_shoulder", "left_elbow"], ["left_elbow", "left_wrist"],
  ["right_shoulder", "right_elbow"], ["right_elbow", "right_wrist"],
  ["left_shoulder", "left_hip"], ["right_shoulder", "right_hip"],
  ["left_hip", "right_hip"],
  ["left_hip", "left_knee"], ["left_knee", "left_ankle"],
  ["right_hip", "right_knee"], ["right_knee", "right_ankle"],
];
export const KINETIC_ANCHORS = ["left_wrist", "right_wrist", "left_ankle", "right_ankle"];

const localModelFileUrl = pathToFileURL(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../models/movenet-lightning/model.json",
)).href;
const LOCAL_MOVENET_URL = process.platform === "win32"
  ? localModelFileUrl.replace("file:///", "file://")
  : localModelFileUrl;

export async function createPoseAnalysis({
  inputPath,
  outputPath,
  rgbFrames,
  config,
  sceneCuts = [],
  poseMode = "auto",
  poseCache = undefined,
  onStatus = () => {},
}) {
  const requestedMode = normalizePoseMode(poseMode);
  const frameSize = config.analysisWidth * config.analysisHeight * 3;
  const frameCount = Math.floor(rgbFrames.length / frameSize);
  if (requestedMode === "off") {
    return emptyPoseSequence(config, frameCount, "Pose analysis disabled.", requestedMode);
  }

  const cachePath = resolvePoseCachePath(outputPath, poseCache);
  const signature = await createPoseSignature(inputPath, config, requestedMode);
  const cacheStarted = performance.now();
  if (cachePath) {
    try {
      const cached = await readPoseCache(cachePath, signature, requestedMode);
      cached.stats.cacheHit = true;
      cached.stats.cachePath = cachePath;
      cached.stats.cacheLoadMs = Math.round(performance.now() - cacheStarted);
      cached.stats.sourceAnalysisMs = cached.stats.analysisMs;
      cached.stats.analysisMs = cached.stats.cacheLoadMs;
      onStatus(`Using cached ${cached.stats.provider} pose analysis`);
      return cached;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "POSE_CACHE_MISS") {
        onStatus(`Ignoring invalid pose cache: ${error.message}`);
      }
    }
  }

  const startedAt = performance.now();
  let sequence;
  try {
    sequence = await analyzeMoveNet({ rgbFrames, config, sceneCuts, onStatus });
    if (sequence.stats.detectedFrameRatio < 0.15) {
      throw new Error(`MoveNet found a stable pose in only ${Math.round(sequence.stats.detectedFrameRatio * 100)}% of frames.`);
    }
  } catch (error) {
    if (requestedMode === "movenet") throw error;
    sequence = emptyPoseSequence(config, frameCount, error.message, requestedMode);
    onStatus(`Pose analysis unavailable; continuing without pose anchors (${error.message})`);
  }

  sequence.stats.requestedMode = requestedMode;
  sequence.stats.cacheHit = false;
  sequence.stats.analysisMs = Math.round(performance.now() - startedAt);
  if (cachePath) {
    try {
      await writePoseCache(cachePath, signature, sequence);
      sequence.stats.cachePath = cachePath;
    } catch (error) {
      onStatus(`Could not write pose cache: ${error.message}`);
    }
  }
  return sequence;
}

export async function analyzeMoveNet({ rgbFrames, config, sceneCuts = [], onStatus = () => {} }) {
  if (Number(process.versions.node.split(".")[0]) > 22) {
    throw new Error("TensorFlow.js native pose backend currently requires Node 18-22.");
  }
  await import("@tensorflow/tfjs-node");
  const tf = await import("@tensorflow/tfjs");
  const poseDetection = await import("@tensorflow-models/pose-detection");
  onStatus("Loading local MoveNet pose model");
  const detector = await poseDetection.createDetector(
    poseDetection.SupportedModels.MoveNet,
    {
      modelType: poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING,
      enableSmoothing: true,
      minPoseScore: 0.20,
      modelUrl: LOCAL_MOVENET_URL,
    },
  );

  const width = config.analysisWidth;
  const height = config.analysisHeight;
  const frameSize = width * height * 3;
  const frameCount = Math.floor(rgbFrames.length / frameSize);
  const cutFrames = new Set(sceneCuts.map((cut) => cut.frameIndex));
  const rawPoses = [];
  try {
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      if (cutFrames.has(frameIndex)) detector.reset?.();
      if (frameIndex % Math.max(1, config.analysisFps * 2) === 0) {
        onStatus(`Pose analysis ${frameIndex}/${frameCount}`);
      }
      const frame = rgbFrames.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
      const tensor = tf.tensor3d(frame, [height, width, 3], "int32");
      try {
        const poses = await detector.estimatePoses(
          tensor,
          { flipHorizontal: false },
          frameIndex * 1000 / config.analysisFps,
        );
        rawPoses.push(poses[0] ?? null);
      } finally {
        tensor.dispose();
      }
    }
  } finally {
    detector.dispose?.();
  }
  return stabilizePoseFrames(rawPoses, config, sceneCuts);
}

export function stabilizePoseFrames(rawPoses, config, sceneCuts = []) {
  const width = config.analysisWidth;
  const height = config.analysisHeight;
  const fps = config.analysisFps;
  const cutFrames = new Set(sceneCuts.map((cut) => cut.frameIndex));
  const frames = [];
  let previous = new Map();
  let detectedFrames = 0;
  let confidenceSum = 0;
  let maximumAnchorSpeed = 0;

  for (let frameIndex = 0; frameIndex < rawPoses.length; frameIndex += 1) {
    if (cutFrames.has(frameIndex)) previous = new Map();
    const rawPose = rawPoses[frameIndex];
    const rawByName = new Map((rawPose?.keypoints ?? []).map((point, index) => [point.name ?? KEYPOINT_NAMES[index], point]));
    const keypoints = {};
    let visiblePoints = 0;
    let frameConfidence = 0;

    for (const name of KEYPOINT_NAMES) {
      const candidate = rawByName.get(name);
      const prior = previous.get(name);
      const score = Number(candidate?.score ?? 0);
      let point = null;
      if (candidate && score >= 0.18 && Number.isFinite(candidate.x) && Number.isFinite(candidate.y)) {
        const alpha = prior ? clamp(0.34 + score * 0.42, 0.42, 0.78) : 1;
        const x = prior ? prior.x * (1 - alpha) + candidate.x * alpha : candidate.x;
        const y = prior ? prior.y * (1 - alpha) + candidate.y * alpha : candidate.y;
        const rawVx = prior ? (x - prior.x) * fps / width : 0;
        const rawVy = prior ? (y - prior.y) * fps / height : 0;
        const vx = prior ? prior.vx * 0.42 + rawVx * 0.58 : 0;
        const vy = prior ? prior.vy * 0.42 + rawVy * 0.58 : 0;
        point = {
          x: round4(clamp(x, 0, width - 1)),
          y: round4(clamp(y, 0, height - 1)),
          score: round4(score),
          vx: round4(vx),
          vy: round4(vy),
          speed: round4(Math.hypot(vx, vy)),
          held: false,
          missing: 0,
        };
      } else if (prior && prior.score >= 0.28 && prior.missing < 2) {
        point = {
          ...prior,
          x: round4(clamp(prior.x + prior.vx * width / fps * 0.35, 0, width - 1)),
          y: round4(clamp(prior.y + prior.vy * height / fps * 0.35, 0, height - 1)),
          score: round4(prior.score * 0.68),
          vx: round4(prior.vx * 0.55),
          vy: round4(prior.vy * 0.55),
          speed: round4(prior.speed * 0.55),
          held: true,
          missing: prior.missing + 1,
        };
      }
      if (!point) continue;
      keypoints[name] = point;
      previous.set(name, point);
      if (!point.held && point.score >= 0.25) {
        visiblePoints += 1;
        frameConfidence += point.score;
      }
      if (KINETIC_ANCHORS.includes(name)) maximumAnchorSpeed = Math.max(maximumAnchorSpeed, point.speed);
    }

    const score = visiblePoints > 0 ? frameConfidence / visiblePoints : 0;
    if (visiblePoints >= 6 && score >= 0.25) {
      detectedFrames += 1;
      confidenceSum += score;
    }
    frames.push({
      time: frameIndex / fps,
      score: round4(score),
      keypoints,
    });
  }

  return {
    width,
    height,
    fps,
    frames,
    stats: {
      provider: "movenet",
      model: "MoveNet-SinglePose-Lightning-v4",
      frameCount: frames.length,
      detectedFrames,
      detectedFrameRatio: frames.length > 0 ? detectedFrames / frames.length : 0,
      averageConfidence: detectedFrames > 0 ? confidenceSum / detectedFrames : 0,
      maximumAnchorSpeed,
      sceneCutCount: sceneCuts.length,
    },
  };
}

export function poseAt(sequence, renderFrameIndex, renderFps) {
  if (!sequence?.frames?.length || sequence.stats?.provider === "none") return null;
  const index = clamp(Math.round(renderFrameIndex / renderFps * sequence.fps), 0, sequence.frames.length - 1);
  const frame = sequence.frames[index];
  return frame?.score >= 0.18 ? { ...frame, width: sequence.width, height: sequence.height } : null;
}

export function kineticAnchorsAt(pose, renderWidth, renderHeight, minimumSpeed = 0.10) {
  if (!pose) return [];
  return KINETIC_ANCHORS.flatMap((name) => {
    const point = pose.keypoints[name];
    if (!point || point.score < 0.25 || point.speed < minimumSpeed) return [];
    return [{
      name,
      x: point.x * renderWidth / pose.width,
      y: point.y * renderHeight / pose.height,
      score: point.score,
      vx: point.vx * renderWidth,
      vy: point.vy * renderHeight,
      speed: point.speed,
    }];
  });
}


export function poseKineticsAt(sequence, time) {
  if (!sequence?.frames?.length || sequence.stats?.provider !== "movenet") {
    return { energy: 0, direction: 0, vectorX: 0, vectorY: 0, anchorCount: 0, dominantAnchor: null };
  }
  const index = clamp(Math.round(time * sequence.fps), 0, sequence.frames.length - 1);
  const frame = sequence.frames[index];
  const anchors = KINETIC_ANCHORS.flatMap((name) => {
    const point = frame?.keypoints?.[name];
    if (!point || point.score < 0.25) return [];
    const reliability = point.score * (point.held ? 0.45 : 1);
    return [{ name, ...point, reliability }];
  });
  if (anchors.length === 0) {
    return { energy: 0, direction: 0, vectorX: 0, vectorY: 0, anchorCount: 0, dominantAnchor: null };
  }
  let weightedEnergy = 0;
  let totalWeight = 0;
  let velocityX = 0;
  let velocityY = 0;
  let dominant = anchors[0];
  for (const anchor of anchors) {
    weightedEnergy += clamp(anchor.speed / 1.35, 0, 1) * anchor.reliability;
    totalWeight += anchor.reliability;
    velocityX += anchor.vx * anchor.reliability;
    velocityY += anchor.vy * anchor.reliability;
    if (anchor.speed * anchor.reliability > dominant.speed * dominant.reliability) dominant = anchor;
  }
  const meanEnergy = weightedEnergy / Math.max(0.001, totalWeight);
  const peakEnergy = clamp(dominant.speed / 2.2, 0, 1);
  const vectorX = clamp(velocityX / Math.max(0.001, totalWeight) / 0.9, -1, 1);
  const vectorY = clamp(velocityY / Math.max(0.001, totalWeight) / 0.9, -1, 1);
  return {
    energy: round4(clamp(meanEnergy * 0.58 + peakEnergy * 0.42, 0, 1)),
    direction: Math.abs(vectorX) < 0.04 ? 0 : Math.sign(vectorX),
    vectorX: round4(Math.abs(vectorX) < 0.025 ? 0 : vectorX),
    vectorY: round4(Math.abs(vectorY) < 0.025 ? 0 : vectorY),
    anchorCount: anchors.length,
    dominantAnchor: dominant.name,
  };
}
export function resolvePoseCachePath(outputPath, configuredPath) {
  if (configuredPath === false || String(configuredPath).toLowerCase() === "off") return null;
  if (typeof configuredPath === "string" && configuredPath.length > 0) return path.resolve(configuredPath);
  const parsed = path.parse(path.resolve(outputPath));
  return path.join(parsed.dir, `${parsed.name}.dspose`);
}

export async function writePoseCache(cachePath, signature, sequence) {
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, `${JSON.stringify({
    version: POSE_CACHE_VERSION,
    signature,
    sequence,
  })}\n`, "utf8");
}

export async function readPoseCache(cachePath, signature, requestedMode = "auto") {
  const payload = JSON.parse(await fs.readFile(cachePath, "utf8"));
  if (payload.version !== POSE_CACHE_VERSION || payload.signature !== signature) {
    throw poseCacheMiss("Pose cache signature changed");
  }
  if (requestedMode === "movenet" && payload.sequence?.stats?.provider !== "movenet") {
    throw poseCacheMiss("Pose cache does not contain MoveNet data");
  }
  return payload.sequence;
}

async function createPoseSignature(inputPath, config, requestedMode) {
  const stat = await fs.stat(inputPath);
  return createHash("sha256").update(JSON.stringify({
    cacheVersion: POSE_CACHE_VERSION,
    size: stat.size,
    mtimeMs: Math.round(stat.mtimeMs),
    duration: config.duration,
    width: config.analysisWidth,
    height: config.analysisHeight,
    fps: config.analysisFps,
    requestedMode,
  })).digest("hex");
}

function emptyPoseSequence(config, frameCount, reason, requestedMode) {
  return {
    width: config.analysisWidth,
    height: config.analysisHeight,
    fps: config.analysisFps,
    frames: Array.from({ length: frameCount }, (_, frameIndex) => ({
      time: frameIndex / config.analysisFps,
      score: 0,
      keypoints: {},
    })),
    stats: {
      provider: "none",
      requestedMode,
      model: null,
      frameCount,
      detectedFrames: 0,
      detectedFrameRatio: 0,
      averageConfidence: 0,
      maximumAnchorSpeed: 0,
      fallbackReason: reason,
    },
  };
}

function normalizePoseMode(mode) {
  const normalized = String(mode ?? "auto").toLowerCase();
  if (!VALID_POSE_MODES.has(normalized)) {
    throw new Error(`Unknown pose mode: ${mode}. Use auto, movenet, or off.`);
  }
  return normalized;
}

function poseCacheMiss(message) {
  const error = new Error(message);
  error.code = "POSE_CACHE_MISS";
  return error;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}
