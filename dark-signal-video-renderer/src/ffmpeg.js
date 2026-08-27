import { spawn } from "node:child_process";
import { once } from "node:events";
import ffmpegPath from "ffmpeg-static";

if (!ffmpegPath) {
  throw new Error("ffmpeg-static did not provide an executable for this platform.");
}

function spawnFfmpeg(args, options = {}) {
  return spawn(ffmpegPath, args, {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });
}

async function waitForProcess(child, label, allowFailure = false) {
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const [code, signal] = await once(child, "close");
  if (!allowFailure && code !== 0) {
    throw new Error(`${label} failed with code ${code}${signal ? ` (${signal})` : ""}.\n${stderr}`);
  }
  return { code, stderr };
}

async function collectStdout(args, label, allowFailure = false) {
  const child = spawnFfmpeg(args);
  child.stdin.end();
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(chunk));
  const result = await waitForProcess(child, label, allowFailure);
  return { buffer: Buffer.concat(chunks), ...result };
}

export async function probeInput(inputPath) {
  const { stderr } = await collectStdout(
    ["-hide_banner", "-i", inputPath],
    "FFmpeg probe",
    true,
  );
  const durationMatch = stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  const videoMatch = stderr.match(/Video:.*?(\d{2,5})x(\d{2,5}).*?(\d+(?:\.\d+)?)\s*fps/);
  return {
    duration: durationMatch
      ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
      : null,
    width: videoMatch ? Number(videoMatch[1]) : null,
    height: videoMatch ? Number(videoMatch[2]) : null,
    fps: videoMatch ? Number(videoMatch[3]) : null,
    hasAudio: /Audio:/.test(stderr),
  };
}

export async function extractAudioPcm(inputPath, config) {
  const args = [
    "-v", "error",
    "-i", inputPath,
    "-vn",
    "-t", String(config.duration),
    "-ac", "1",
    "-ar", String(config.audioSampleRate),
    "-f", "s16le",
    "pipe:1",
  ];
  const result = await collectStdout(args, "Audio extraction", true);
  return result.code === 0 ? result.buffer : Buffer.alloc(0);
}

export async function extractGrayFrames(inputPath, config) {
  const filter = [
    `fps=${config.analysisFps}`,
    `scale=${config.analysisWidth}:${config.analysisHeight}:force_original_aspect_ratio=decrease`,
    `pad=${config.analysisWidth}:${config.analysisHeight}:(ow-iw)/2:(oh-ih)/2:black`,
    "format=gray",
  ].join(",");
  const args = [
    "-v", "error",
    "-i", inputPath,
    "-an",
    "-t", String(config.duration),
    "-vf", filter,
    "-f", "rawvideo",
    "-pix_fmt", "gray",
    "pipe:1",
  ];
  const result = await collectStdout(args, "Motion analysis decode");
  return result.buffer;
}

export async function extractAnalysisRgbFrames(inputPath, config) {
  const filter = [
    `fps=${config.analysisFps}`,
    `scale=${config.analysisWidth}:${config.analysisHeight}:force_original_aspect_ratio=decrease`,
    `pad=${config.analysisWidth}:${config.analysisHeight}:(ow-iw)/2:(oh-ih)/2:black`,
    "format=rgb24",
  ].join(",");
  const args = [
    "-v", "error",
    "-i", inputPath,
    "-an",
    "-t", String(config.duration),
    "-vf", filter,
    "-f", "rawvideo",
    "-pix_fmt", "rgb24",
    "pipe:1",
  ];
  const result = await collectStdout(args, "RGB analysis decode");
  return result.buffer;
}

export function rgbToGrayFrames(rgbBuffer, config) {
  const pixelCount = Math.floor(rgbBuffer.length / 3);
  const gray = Buffer.allocUnsafe(pixelCount);
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 3;
    gray[pixel] = Math.round(
      rgbBuffer[offset] * 0.2126
      + rgbBuffer[offset + 1] * 0.7152
      + rgbBuffer[offset + 2] * 0.0722,
    );
  }
  const frameSize = config.analysisWidth * config.analysisHeight;
  const completeLength = Math.floor(gray.length / frameSize) * frameSize;
  return gray.subarray(0, completeLength);
}

export async function extractValidationGrayFrames(inputPath, duration, options = {}) {
  const fps = options.fps ?? 4;
  const width = options.width ?? 64;
  const height = options.height ?? 114;
  const filter = [
    `fps=${fps}`,
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`,
    "format=gray",
  ].join(",");
  const result = await collectStdout([
    "-v", "error",
    "-i", inputPath,
    "-an",
    "-t", String(duration),
    "-vf", filter,
    "-f", "rawvideo",
    "-pix_fmt", "gray",
    "pipe:1",
  ], "Output validation decode");
  return { buffer: result.buffer, fps, width, height };
}
export async function renderVideo({
  inputPath,
  outputPath,
  config,
  processFrame,
  onProgress,
}) {
  const decodeFilter = [
    `fps=${config.fps}`,
    `scale=${config.renderWidth}:${config.renderHeight}:force_original_aspect_ratio=decrease`,
    `pad=${config.renderWidth}:${config.renderHeight}:(ow-iw)/2:(oh-ih)/2:black`,
    "format=rgb24",
  ].join(",");

  const decoder = spawnFfmpeg([
    "-v", "error",
    "-i", inputPath,
    "-an",
    "-t", String(config.duration),
    "-vf", decodeFilter,
    "-f", "rawvideo",
    "-pix_fmt", "rgb24",
    "pipe:1",
  ]);
  decoder.stdin.end();

  const encoder = spawnFfmpeg([
    "-y",
    "-v", "warning",
    "-f", "rawvideo",
    "-pix_fmt", "rgb24",
    "-s:v", `${config.renderWidth}x${config.renderHeight}`,
    "-r", String(config.fps),
    "-i", "pipe:0",
    "-i", inputPath,
    "-map", "0:v:0",
    "-map", "1:a:0?",
    "-t", String(config.duration),
    "-vf", `scale=${config.outputWidth}:${config.outputHeight}:flags=lanczos`,
    "-c:v", "libx264",
    "-preset", config.encoderPreset,
    "-crf", String(config.crf),
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "192k",
    "-shortest",
    "-movflags", "+faststart",
    outputPath,
  ]);
  encoder.stdout.resume();

  const decoderDone = waitForProcess(decoder, "Video decoder");
  const encoderDone = waitForProcess(encoder, "Video encoder");
  const frameSize = config.renderWidth * config.renderHeight * 3;
  const expectedFrames = Math.max(1, Math.round(config.duration * config.fps));
  let pending = Buffer.alloc(0);
  let frameIndex = 0;

  for await (const chunk of decoder.stdout) {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    while (pending.length >= frameSize) {
      const rawFrame = Buffer.from(pending.subarray(0, frameSize));
      pending = pending.subarray(frameSize);
      const outputFrame = processFrame(rawFrame, frameIndex);
      if (!encoder.stdin.write(outputFrame)) {
        await once(encoder.stdin, "drain");
      }
      frameIndex += 1;
      if (onProgress && (frameIndex % config.fps === 0 || frameIndex === expectedFrames)) {
        onProgress(Math.min(1, frameIndex / expectedFrames));
      }
    }
  }

  encoder.stdin.end();
  await decoderDone;
  await encoderDone;
  return { frameCount: frameIndex, duration: frameIndex / config.fps };
}

export { ffmpegPath };

