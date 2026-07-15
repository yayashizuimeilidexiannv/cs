import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "standalone");

mkdirSync(outDir, { recursive: true });

const result = await build({
  entryPoints: [join(root, "src/main.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  write: false,
  logLevel: "info",
});

const js = result.outputFiles?.[0]?.text ?? "";
const css = readFileSync(join(root, "src/style.css"), "utf8");

const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>YYKSH — Ring Spiral Visualizer</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&family=JetBrains+Mono:wght@400;500&display=swap"
      rel="stylesheet"
    />
    <style>
${css}
    </style>
  </head>
  <body>
    <div id="app">
      <canvas id="stage" aria-label="YYKSH 音乐可视化"></canvas>

      <div class="drop-hint" id="dropHint">
        <p class="drop-hint__title">Demo 模式已运行</p>
        <p class="drop-hint__meta">拖入音频可挂 Web Audio · 对齐前 5 秒气质</p>
      </div>

      <footer class="dock" id="dock">
        <button type="button" class="btn icon-btn" id="demoBtn" aria-label="切换 Demo / 音频">
          DEMO
        </button>
        <button type="button" class="btn icon-btn" id="playBtn" disabled aria-label="播放/暂停">
          <svg id="icon-play" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
          <svg id="icon-pause" viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2" fill="none" style="display:none"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
        </button>
        <label class="btn file-btn">
          上传
          <input id="fileInput" type="file" accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a,.aac" hidden />
        </label>
        <div class="track">
          <span class="track__name" id="trackName">LFO Demo</span>
          <input id="seek" class="seek" type="range" min="0" max="1000" value="0" disabled />
          <div class="track__time">
            <span id="timeCurrent">0:00</span>
            <span id="timeTotal">0:00</span>
          </div>
        </div>
        <label class="slider-wrap" title="灵敏度">
          <span>SENS</span>
          <input id="sensitivity" type="range" min="50" max="200" value="100" />
        </label>
      </footer>
    </div>
    <script>
${js}
    </script>
  </body>
</html>
`;

writeFileSync(join(outDir, "index.html"), html, "utf8");
writeFileSync(join(root, "双击打开-YYKSH.html"), html, "utf8");
console.log("Wrote standalone/index.html and 双击打开-YYKSH.html");
