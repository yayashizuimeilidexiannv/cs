#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { renderDarkSignal } from "./renderer.js";

const HELP = `
DARK//SIGNAL 8-second dance video VFX renderer

Usage:
  node src/cli.js --input input.mp4 --output output.mp4 [options]
  node src/cli.js input.mp4 output.mp4 [options]

Options:
  --input <path>       Input video (around 8 seconds)
  --output <path>      Output MP4 path
  --analysis <path>    Optional JSON analysis/event timeline
  --preset <name>      balanced, impact, or safe (default: balanced)
  --intensity <0-1>    Master VFX intensity (overrides preset)
  --edge-warp <0-2>   Beat-synced slice deformation (no outline)
  --rgb-split <0-2>   Cyan/magenta RGB separation strength
  --peak-glitch <0-2> Full-slice RGB burst on music peaks
  --heartbeat <0-2>   Beat/action-driven double-pulse zoom
  --retro-scan <0-2>  Uniform vintage CRT texture strength
  --color-boost <0-2> Saturation and neon brightness boost
  --glitch-duration <0.15-1.5> Edge/RGB effect duration in seconds
  --music-response <0-2> Continuous Kick/Snare/Hat texture gain (overrides preset)
  --quality <name>     draft, standard, or high (default: standard)
  --duration <seconds> Maximum duration, up to 8.2 (default: 8)
  --pose-mode <name>   auto, movenet, or off (default: auto)
  --pose-cache <path>  Pose cache path, or off (default: beside output)
  --low-flash <on|off> Reduce peak displacement and charge brightness (default: on)
  --fps <24-60>        Render FPS (default: 30)
  --seed <integer>     Deterministic glitch/particle seed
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
  options.output ??= positional[1];
  return options;
}

function progressBar(progress) {
  const width = 24;
  const completed = Math.round(progress * width);
  return `[${"#".repeat(completed)}${"-".repeat(width - completed)}] ${Math.round(progress * 100)}%`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP.trim());
    return;
  }
  if (!args.input || !args.output) {
    console.error(HELP.trim());
    process.exitCode = 2;
    return;
  }

  let lastProgress = -1;
  const result = await renderDarkSignal({
    inputPath: args.input,
    outputPath: args.output,
    analysisPath: args.analysis,
    options: {
      stylePreset: args.preset ?? undefined,
      musicResponse: args["music-response"] ?? undefined,
      intensity: args.intensity ?? undefined,
      edgeWarpIntensity: args["edge-warp"] ?? undefined,
      rgbSplitIntensity: args["rgb-split"] ?? undefined,
      peakGlitchIntensity: args["peak-glitch"] ?? undefined,
      heartbeatIntensity: args.heartbeat ?? undefined,
      retroScanIntensity: args["retro-scan"] ?? undefined,
      colorBoost: args["color-boost"] ?? undefined,
      glitchDuration: args["glitch-duration"] ?? undefined,
      quality: args.quality ?? undefined,
      duration: args.duration ?? undefined,
      poseMode: args["pose-mode"] ?? undefined,
      poseCache: args["pose-cache"] ?? undefined,
      lowFlashMode: args["low-flash"] ?? undefined,
      fps: args.fps ?? undefined,
      seed: args.seed ?? undefined,
    },
    onStatus: (message) => console.log(`\n${message}...`),
    onProgress: (progress) => {
      const percent = Math.floor(progress * 100);
      if (percent !== lastProgress && percent % 5 === 0) {
        process.stdout.write(`\r${progressBar(progress)}`);
        lastProgress = percent;
      }
    },
  });

  process.stdout.write("\n");
  console.log(`Created: ${path.resolve(result.output)}`);
  console.log(
    `Duration ${result.duration.toFixed(2)}s · ${result.frameCount} frames · `
    + `${result.beatCount} beats · ${result.eventCount} VFX events`,
  );
  console.log(
    `Validated ${result.outputQuality.width}x${result.outputQuality.height} · `
    + `${result.outputQuality.fps} fps · audio ${result.outputQuality.hasAudio ? "preserved" : "absent"}`,
  );
}

main().catch((error) => {
  console.error(`\nDARK//SIGNAL failed: ${error.message}`);
  process.exitCode = 1;
});
