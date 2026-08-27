#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { buildAbReport, summarizeRender } from "../src/ab-comparison.js";
import { createConfig, STYLE_PRESETS } from "../src/config.js";
import { ffmpegPath, probeInput } from "../src/ffmpeg.js";
import { renderDarkSignal } from "../src/renderer.js";

process.stdout.on("error", (error) => {
  if (error.code !== "EPIPE") throw error;
});

const HELP = `
DARK//SIGNAL preset A/B renderer

Usage:
  npm run ab -- --input input.mp4 --output-dir output/ab [options]

Options:
  --input <path>       Input video (around 8 seconds)
  --output-dir <path>  Output directory (default: output/ab)
  --left <preset>      Left preset: balanced, impact, or safe (default: balanced)
  --right <preset>     Right preset: balanced, impact, or safe (default: impact)
  --quality <name>     draft, standard, or high (default: standard)
  --duration <seconds> Maximum duration, up to 8.2 (default: 8)
  --matte-mode <name>  auto, neural, or temporal (default: auto)
  --pose-mode <name>   auto, movenet, or off (default: auto)
  --seed <integer>     Shared deterministic seed (default: 73421)
  --help               Show this help
`;

function parseArgs(argv) {
  const options = {};
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
      options[key] = value;
      index += 1;
    } else positional.push(arg);
  }
  options.input ??= positional[0];
  return options;
}

function safeStem(inputPath) {
  return path.basename(inputPath, path.extname(inputPath))
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "dark-signal";
}

async function runFfmpeg(args, label) {
  const child = spawn(ffmpegPath, args, {
    windowsHide: true,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [code] = await once(child, "close");
  if (code !== 0) throw new Error(`${label} failed with code ${code}.\n${stderr}`);
}

async function createComparisonVideo(leftPath, rightPath, outputPath, config) {
  const panelWidth = Math.max(2, Math.floor(config.outputWidth / 2 / 2) * 2);
  const panelHeight = Math.max(2, Math.floor(config.outputHeight / 2 / 2) * 2);
  const filter = [
    `[0:v]scale=${panelWidth}:${panelHeight}:flags=lanczos[left]`,
    `[1:v]scale=${panelWidth}:${panelHeight}:flags=lanczos[right]`,
    "[left][right]hstack=inputs=2[v]",
  ].join(";");
  await runFfmpeg([
    "-y", "-v", "warning",
    "-i", leftPath,
    "-i", rightPath,
    "-filter_complex", filter,
    "-map", "[v]",
    "-map", "0:a:0?",
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "192k",
    "-shortest",
    "-movflags", "+faststart",
    outputPath,
  ], "A/B comparison encode");
  const [stat, probe] = await Promise.all([
    fs.stat(outputPath),
    probeInput(outputPath),
  ]);
  const expectedWidth = panelWidth * 2;
  if (
    stat.size < 1024
    || probe.width !== expectedWidth
    || probe.height !== panelHeight
    || !probe.hasAudio
  ) {
    throw new Error("A/B comparison output failed validation.");
  }
  return {
    path: path.resolve(outputPath),
    fileSize: stat.size,
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasAudio: probe.hasAudio,
  };

}
async function renderVariant({
  label,
  preset,
  inputPath,
  outputPath,
  analysisPath,
  commonOptions,
  matteCache,
  poseCache,
}) {
  const startedAt = performance.now();
  const result = await renderDarkSignal({
    inputPath,
    outputPath,
    analysisPath,
    options: {
      ...commonOptions,
      stylePreset: preset,
      matteCache,
      poseCache,
    },
    onStatus: (message) => console.log(`[${label}:${preset}] ${message}`),
    onProgress: (progress) => {
      if (Math.round(progress * 100) % 20 === 0) {
        process.stdout.write(`\r[${label}:${preset}] ${Math.round(progress * 100)}%`);
      }
    },
  });
  process.stdout.write("\n");
  const analysis = JSON.parse(await fs.readFile(analysisPath, "utf8"));
  const summary = summarizeRender(result, analysis, performance.now() - startedAt);
  summary.analysis = path.resolve(analysisPath);
  return summary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP.trim());
    return;
  }
  if (!args.input) {
    console.error(HELP.trim());
    process.exitCode = 2;
    return;
  }

  const leftPreset = String(args.left ?? "balanced").toLowerCase();
  const rightPreset = String(args.right ?? "impact").toLowerCase();
  if (!STYLE_PRESETS[leftPreset]) createConfig({ stylePreset: leftPreset });
  if (!STYLE_PRESETS[rightPreset]) createConfig({ stylePreset: rightPreset });
  if (leftPreset === rightPreset) {
    throw new Error("Left and right presets must be different for an A/B comparison.");
  }

  const inputPath = path.resolve(args.input);
  const outputDir = path.resolve(args["output-dir"] ?? "output/ab");
  await fs.mkdir(outputDir, { recursive: true });
  const stem = safeStem(inputPath);
  const leftOutput = path.join(outputDir, `${stem}-A-${leftPreset}.mp4`);
  const rightOutput = path.join(outputDir, `${stem}-B-${rightPreset}.mp4`);
  const leftAnalysis = path.join(outputDir, `${stem}-A-${leftPreset}.analysis.json`);
  const rightAnalysis = path.join(outputDir, `${stem}-B-${rightPreset}.analysis.json`);
  const matteCache = path.join(outputDir, `${stem}-shared.dsmatte`);
  const poseCachePath = path.join(outputDir, `${stem}-shared.dspose`);
  const comparisonVideo = path.join(outputDir, `${stem}-ab-side-by-side.mp4`);
  const reportPath = path.join(outputDir, `${stem}-ab-report.json`);
  const commonOptions = {
    quality: args.quality ?? "standard",
    duration: args.duration ?? 8,
    matteMode: args["matte-mode"] ?? "auto",
    poseMode: args["pose-mode"] ?? "auto",
    seed: args.seed ?? 73421,
  };
  const poseCache = commonOptions.poseMode === "off" ? "off" : poseCachePath;

  const left = await renderVariant({
    label: "A",
    preset: leftPreset,
    inputPath,
    outputPath: leftOutput,
    analysisPath: leftAnalysis,
    commonOptions,
    matteCache,
    poseCache,
  });
  const right = await renderVariant({
    label: "B",
    preset: rightPreset,
    inputPath,
    outputPath: rightOutput,
    analysisPath: rightAnalysis,
    commonOptions,
    matteCache,
    poseCache,
  });

  const comparisonConfig = createConfig({ ...commonOptions, stylePreset: leftPreset });
  console.log("[A/B] Creating side-by-side comparison video");
  const comparisonOutput = await createComparisonVideo(leftOutput, rightOutput, comparisonVideo, comparisonConfig);
  const report = buildAbReport({
    input: inputPath,
    left,
    right,
    comparisonVideo: comparisonOutput,
  });
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(JSON.stringify({
    left: leftOutput,
    right: rightOutput,
    comparisonVideo,
    report: reportPath,
    sharedCaches: { matte: matteCache, pose: poseCache === "off" ? null : poseCache },
    delta: report.delta,
  }, null, 2));
}

main().catch((error) => {
  console.error(`\nDARK//SIGNAL A/B failed: ${error.message}`);
  process.exitCode = 1;
});
