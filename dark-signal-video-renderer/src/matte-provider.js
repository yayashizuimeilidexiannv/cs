import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { buildMatteSequence, buildTemporalMattes } from "./subject-matte.js";
import { fileURLToPath, pathToFileURL } from "node:url";

const CACHE_MAGIC = "DSMT0200";
const CACHE_VERSION = 4;
const VALID_MODES = new Set(["auto", "neural", "temporal"]);
const localModelFileUrl = pathToFileURL(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../models/bodypix/model-stride16.json",
)).href;
const LOCAL_MODEL_URL = process.platform === "win32" ? localModelFileUrl.replace("file:///", "file://") : localModelFileUrl;

export class TemporalMatteProvider {
  constructor() {
    this.name = "temporal";
  }

  async analyze({ grayFrames, config, sceneCuts = [] }) {
    return buildTemporalMattes(grayFrames, config, sceneCuts);
  }
}

export class BodyPixMatteProvider {
  constructor() {
    this.name = "neural";
  }

  async analyze({ rgbFrames, grayFrames, config, sceneCuts = [], onStatus = () => {} }) {
    if (Number(process.versions.node.split(".")[0]) > 22) {
      throw new Error("TensorFlow.js native backend currently requires Node 18-22.");
    }
    installNodeImageTypes();
    onStatus("Loading BodyPix neural matte model");
    await import("@tensorflow/tfjs-node");
    const tf = await import("@tensorflow/tfjs");
    const bodySegmentation = await import("@tensorflow-models/body-segmentation");
    const segmenter = await bodySegmentation.createSegmenter(
      bodySegmentation.SupportedModels.BodyPix,
      {
        architecture: "MobileNetV1",
        outputStride: 16,
        multiplier: 0.5,
        quantBytes: 2,
        modelUrl: LOCAL_MODEL_URL,
      },
    );

    const width = config.analysisWidth;
    const height = config.analysisHeight;
    const frameSize = width * height * 3;
    const frameCount = Math.floor(rgbFrames.length / frameSize);
    const temporalFallback = buildTemporalMattes(grayFrames, config, sceneCuts);
    const rawMasks = [];
    let previous = null;
    let rejectedFrames = 0;
    const cutFrames = new Set(sceneCuts.map((cut) => cut.frameIndex));

    try {
      for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
        if (cutFrames.has(frameIndex)) previous = null;
        if (frameIndex % Math.max(1, config.analysisFps * 2) === 0) {
          onStatus(`Neural matte ${frameIndex}/${frameCount}`);
        }
        const frame = rgbFrames.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
        const inputTensor = tf.tensor3d(frame, [height, width, 3], "int32");
        let segmentations;
        try {
          segmentations = await segmenter.segmentPeople(inputTensor, {
            multiSegmentation: false,
            segmentBodyParts: false,
            internalResolution: "medium",
            segmentationThreshold: 0.58,
            maxDetections: 1,
            scoreThreshold: 0.25,
            nmsRadius: 20,
          });
        } finally {
          inputTensor.dispose();
        }

        const mask = extractAlphaMask(segmentations[0]?.mask?.mask, width, height);
        const activeRatio = countActive(mask, 96) / Math.max(1, mask.length);
        if (activeRatio < 0.008 || activeRatio > 0.78) {
          rejectedFrames += 1;
          rawMasks.push(previous ? Uint8Array.from(previous) : softenFallback(temporalFallback.frames[frameIndex]));
          continue;
        }
        fuseWeakTemporalSupport(mask, temporalFallback.frames[frameIndex]);
        rawMasks.push(mask);
        previous = mask;
      }
    } finally {
      segmenter.dispose?.();
    }

    const sequence = buildMatteSequence(rawMasks, config, {
      provider: "neural",
      persistence: 0.62,
      nextWeight: 0.16,
      bodyPrior: false,
      sceneCuts,
    });
    const rejectedRatio = rejectedFrames / Math.max(1, frameCount);
    if (rejectedRatio > 0.65) {
      throw new Error(`BodyPix could not find a stable person in ${Math.round(rejectedRatio * 100)}% of frames.`);
    }

    sequence.stats.rejectedFrames = rejectedFrames;
    sequence.stats.model = "BodyPix-MobileNetV1-0.50-q2";
    return sequence;
  }
}

export async function createSubjectMattes({
  inputPath,
  outputPath,
  rgbFrames,
  grayFrames,
  config,
  sceneCuts = [],
  matteMode = "auto",
  matteCache = undefined,
  onStatus = () => {},
}) {
  const requestedMode = normalizeMode(matteMode);
  const cachePath = resolveCachePath(outputPath, matteCache);
  const signature = await createInputSignature(inputPath, config, requestedMode);
  const cacheStart = performance.now();
  if (cachePath) {
    try {
      const cached = await readMatteCache(cachePath, signature, requestedMode);
      cached.stats.cacheHit = true;
      cached.stats.cachePath = cachePath;
      cached.stats.cacheLoadMs = Math.round(performance.now() - cacheStart);
      if (Number.isFinite(cached.stats.analysisMs)) {
        cached.stats.sourceAnalysisMs = cached.stats.analysisMs;
      }
      cached.stats.analysisMs = cached.stats.cacheLoadMs;
      onStatus(`Using cached ${cached.stats.provider} matte`);
      return cached;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "MATTE_CACHE_MISS") {
        onStatus(`Ignoring invalid matte cache: ${error.message}`);
      }
    }
  }

  const startedAt = performance.now();
  let sequence;
  let fallbackReason = null;
  if (requestedMode !== "temporal") {
    try {
      sequence = await new BodyPixMatteProvider().analyze({ rgbFrames, grayFrames, config, sceneCuts, onStatus });
    } catch (error) {
      if (requestedMode === "neural") throw error;
      fallbackReason = error.message;
      onStatus(`Neural matte unavailable; using temporal matte (${error.message})`);
    }
  }
  if (!sequence) {
    sequence = await new TemporalMatteProvider().analyze({ grayFrames, config, sceneCuts });
  }

  sequence.stats.requestedMode = requestedMode;
  sequence.stats.cacheHit = false;
  sequence.stats.analysisMs = Math.round(performance.now() - startedAt);
  if (fallbackReason) sequence.stats.fallbackReason = fallbackReason;
  if (cachePath) {
    try {
      await writeMatteCache(cachePath, signature, sequence);
      sequence.stats.cachePath = cachePath;
    } catch (error) {
      onStatus(`Could not write matte cache: ${error.message}`);
    }
  }
  return sequence;
}

export function resolveCachePath(outputPath, configuredPath) {
  if (configuredPath === false || String(configuredPath).toLowerCase() === "off") return null;
  if (typeof configuredPath === "string" && configuredPath.length > 0) return path.resolve(configuredPath);
  const parsed = path.parse(path.resolve(outputPath));
  return path.join(parsed.dir, `${parsed.name}.dsmatte`);
}

export async function writeMatteCache(cachePath, signature, sequence) {
  const metadata = Buffer.from(JSON.stringify({
    version: CACHE_VERSION,
    signature,
    width: sequence.width,
    height: sequence.height,
    fps: sequence.fps,
    frameCount: sequence.frames.length,
    boxes: sequence.boxes,
    stats: sequence.stats,
  }), "utf8");
  const header = Buffer.alloc(12);
  header.write(CACHE_MAGIC, 0, 8, "ascii");
  header.writeUInt32LE(metadata.length, 8);
  const frames = Buffer.concat(sequence.frames.map((frame) => Buffer.from(frame)));
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, Buffer.concat([header, metadata, frames]));
}

export async function readMatteCache(cachePath, signature, requestedMode = "auto") {
  const data = await fs.readFile(cachePath);
  if (data.length < 12 || data.subarray(0, 8).toString("ascii") !== CACHE_MAGIC) {
    throw cacheMiss("Unsupported matte cache format");
  }
  const metadataLength = data.readUInt32LE(8);
  const metadataEnd = 12 + metadataLength;
  const metadata = JSON.parse(data.subarray(12, metadataEnd).toString("utf8"));
  if (metadata.version !== CACHE_VERSION || metadata.signature !== signature) {
    throw cacheMiss("Matte cache signature changed");
  }
  if (requestedMode !== "auto" && metadata.stats?.provider !== requestedMode) {
    throw cacheMiss("Matte cache provider does not match requested mode");
  }
  const frameSize = metadata.width * metadata.height;
  const expectedLength = metadataEnd + frameSize * metadata.frameCount;
  if (data.length !== expectedLength) throw cacheMiss("Matte cache is truncated");
  const frames = [];
  for (let index = 0; index < metadata.frameCount; index += 1) {
    const start = metadataEnd + index * frameSize;
    frames.push(Uint8Array.from(data.subarray(start, start + frameSize)));
  }
  return {
    width: metadata.width,
    height: metadata.height,
    fps: metadata.fps,
    frames,
    boxes: metadata.boxes,
    stats: metadata.stats,
  };
}

async function createInputSignature(inputPath, config, requestedMode) {
  const stat = await fs.stat(inputPath);
  return createHash("sha256").update(JSON.stringify({
    cacheVersion: CACHE_VERSION,
    size: stat.size,
    mtimeMs: Math.round(stat.mtimeMs),
    duration: config.duration,
    width: config.analysisWidth,
    height: config.analysisHeight,
    fps: config.analysisFps,
    requestedMode,
  })).digest("hex");
}

function normalizeMode(mode) {
  const normalized = String(mode ?? "auto").toLowerCase();
  if (!VALID_MODES.has(normalized)) {
    throw new Error(`Unknown matte mode: ${mode}. Use auto, neural, or temporal.`);
  }
  return normalized;
}

function installNodeImageTypes() {
  globalThis.ImageBitmap ??= class ImageBitmap {};
  globalThis.ImageData ??= class ImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

function extractAlphaMask(imageData, width, height) {
  if (!imageData || imageData.width !== width || imageData.height !== height) {
    return new Uint8Array(width * height);
  }
  const output = new Uint8Array(width * height);
  for (let index = 0; index < output.length; index += 1) {
    output[index] = imageData.data[index * 4 + 3];
  }
  return output;
}

function countActive(mask, threshold) {
  let count = 0;
  for (const value of mask) if (value >= threshold) count += 1;
  return count;
}

function softenFallback(fallback) {
  const output = new Uint8Array(fallback.length);
  for (let index = 0; index < fallback.length; index += 1) {
    output[index] = Math.round(fallback[index] * 0.82);
  }
  return output;
}

function fuseWeakTemporalSupport(mask, temporal) {
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index] > 0) continue;
    mask[index] = Math.round(temporal[index] * 0.18);
  }
}

function cacheMiss(message) {
  const error = new Error(message);
  error.code = "MATTE_CACHE_MISS";
  return error;
}
