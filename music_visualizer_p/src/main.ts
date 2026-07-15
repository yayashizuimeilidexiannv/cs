import { AudioEngine } from "./audio/engine";
import { OnsetDetector } from "./audio/onset";
import { YykshRenderer } from "./visual/renderer";
import { mapFeatures, sampleLfo, type Features } from "./sim/uniforms";

function mustEl<T extends Element>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`缺少元素: ${sel}`);
  return el;
}

const canvas = mustEl<HTMLCanvasElement>("#stage");
const fileInput = mustEl<HTMLInputElement>("#fileInput");
const playBtn = mustEl<HTMLButtonElement>("#playBtn");
const demoBtn = mustEl<HTMLButtonElement>("#demoBtn");
const iconPlay = mustEl<SVGElement>("#icon-play");
const iconPause = mustEl<SVGElement>("#icon-pause");
const seek = mustEl<HTMLInputElement>("#seek");
const trackName = mustEl<HTMLElement>("#trackName");
const timeCurrent = mustEl<HTMLElement>("#timeCurrent");
const timeTotal = mustEl<HTMLElement>("#timeTotal");
const sensitivity = mustEl<HTMLInputElement>("#sensitivity");
const dropHint = mustEl<HTMLElement>("#dropHint");
const dock = mustEl<HTMLElement>("#dock");

const engine = new AudioEngine();
const onset = new OnsetDetector();
const visual = new YykshRenderer(canvas);

let demoMode = true;
let hasTrack = false;
let seeking = false;
let lastTs = performance.now();
let hideHintTimer = 0;

demoBtn.classList.add("is-active");

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function setPlayLabel(): void {
  if (engine.playing) {
    iconPlay.style.display = "none";
    iconPause.style.display = "block";
  } else {
    iconPlay.style.display = "block";
    iconPause.style.display = "none";
  }
}

function isAudioFile(file: File): boolean {
  if (file.type.startsWith("audio/")) return true;
  return /\.(mp3|wav|ogg|flac|m4a|aac|opus|webm)$/i.test(file.name);
}

function fadeHintSoon(): void {
  window.clearTimeout(hideHintTimer);
  hideHintTimer = window.setTimeout(() => {
    dropHint.classList.add("is-faded");
  }, 2800);
}

fadeHintSoon();

function setDemoMode(on: boolean): void {
  demoMode = on;
  demoBtn.classList.toggle("is-active", on);
  if (on) {
    engine.pause();
    setPlayLabel();
    trackName.textContent = hasTrack ? `${trackName.textContent?.replace(/^\[Demo\]\s*/, "") ?? ""} · Demo` : "LFO Demo";
    if (!hasTrack) trackName.textContent = "LFO Demo";
    else trackName.textContent = "Demo 模式（音频已暂停）";
  } else if (hasTrack) {
    trackName.textContent = engine.audio.src ? fileInput.files?.[0]?.name ?? "音频模式" : "音频模式";
  }
}

async function loadFile(file: File): Promise<void> {
  if (!isAudioFile(file)) {
    trackName.textContent = "请选择音频文件";
    return;
  }
  await engine.loadFile(file);
  hasTrack = true;
  trackName.textContent = file.name;
  playBtn.disabled = false;
  seek.disabled = false;
  timeTotal.textContent = formatTime(engine.duration);
  seek.value = "0";
  setDemoMode(false);
  dropHint.classList.add("is-faded");
  await engine.play();
  setPlayLabel();
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  void loadFile(file).catch((err) => {
    console.error(err);
    trackName.textContent = "加载失败，请换一个文件";
  });
});

playBtn.addEventListener("click", () => {
  if (!hasTrack) return;
  if (demoMode) setDemoMode(false);
  void (async () => {
    if (engine.playing) {
      engine.pause();
    } else {
      await engine.play();
    }
    setPlayLabel();
  })();
});

demoBtn.addEventListener("click", () => {
  setDemoMode(!demoMode);
});

sensitivity.addEventListener("input", () => {
  onset.setSensitivity(Number(sensitivity.value) / 100);
});

seek.addEventListener("pointerdown", () => {
  seeking = true;
});
seek.addEventListener("pointerup", () => {
  seeking = false;
  if (!hasTrack) return;
  const t = (Number(seek.value) / 1000) * engine.duration;
  engine.seek(t);
});
seek.addEventListener("input", () => {
  if (!hasTrack || !seeking) return;
  const t = (Number(seek.value) / 1000) * engine.duration;
  timeCurrent.textContent = formatTime(t);
});

function onDrag(e: DragEvent): void {
  e.preventDefault();
}
window.addEventListener("dragover", onDrag);
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  void loadFile(file).catch(console.error);
});

function resize(): void {
  visual.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener("resize", resize);
resize();

let dockHide = 0;
function pokeDock(): void {
  dock.style.opacity = "1";
  window.clearTimeout(dockHide);
  dockHide = window.setTimeout(() => {
    if (!seeking) dock.style.opacity = "0.35";
  }, 3200);
}
dock.style.transition = "opacity 0.4s ease";
window.addEventListener("pointermove", pokeDock);
pokeDock();

function featuresFromAudio(dt: number, nowMs: number): Features {
  const frame = engine.sample();
  if (!frame) return sampleLfo(nowMs * 0.001);
  const o = onset.update(frame, nowMs, dt);
  return {
    low: frame.bass * 0.7 + frame.lowMid * 0.3,
    mid: frame.mid,
    high: frame.high,
    kick: Math.max(o.bassPulse, o.beatPulse * 0.85),
    snare: Math.max(o.midPulse, o.highPulse * 0.5),
  };
}

function frame(ts: number): void {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;

  const feat = demoMode ? sampleLfo(ts * 0.001) : featuresFromAudio(dt, ts);
  const u = mapFeatures(feat, dt, ts * 0.001);
  visual.render(dt, u);

  if (hasTrack && !seeking) {
    const dur = engine.duration;
    if (dur > 0) {
      seek.value = String(Math.floor((engine.currentTime / dur) * 1000));
      timeCurrent.textContent = formatTime(engine.currentTime);
      timeTotal.textContent = formatTime(dur);
    }
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
