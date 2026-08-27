const form = document.querySelector("#render-form");
const fileInput = document.querySelector("#video-input");
const dropZone = document.querySelector("#drop-zone");
const sourcePreview = document.querySelector("#source-preview");
const inputVideo = document.querySelector("#input-video");
const fileName = document.querySelector("#file-name");
const fileDetail = document.querySelector("#file-detail");
const replaceFile = document.querySelector("#replace-file");
const renderButton = document.querySelector("#render-button");
const resetControls = document.querySelector("#reset-controls");
const renderIdle = document.querySelector("#render-idle");
const renderProgress = document.querySelector("#render-progress");
const renderResult = document.querySelector("#render-result");
const progressBar = document.querySelector("#progress-bar");
const progressValue = document.querySelector("#progress-value");
const statusLabel = document.querySelector("#status-label");
const statusDetail = document.querySelector("#status-detail");
const outputVideo = document.querySelector("#output-video");
const downloadOutput = document.querySelector("#download-output");
const downloadAnalysis = document.querySelector("#download-analysis");
const resultSummary = document.querySelector("#result-summary");
const errorBox = document.querySelector("#error-box");
const historyList = document.querySelector("#history-list");
const refreshHistory = document.querySelector("#refresh-history");
const queueState = document.querySelector("#queue-state");

const rangeIds = ["intensity", "musicResponse", "peakField", "signalDensity", "trailDensity", "edgeWarpIntensity", "rgbSplitIntensity", "peakGlitchIntensity", "heartbeatIntensity", "retroScanIntensity", "colorBoost", "glitchDuration", "duration"];
const ranges = Object.fromEntries(rangeIds.map((id) => [id, document.getElementById(id)]));
let presets = null;
let currentObjectUrl = null;
let pollTimer = null;
let currentJobId = null;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(new Date(value));
}

function translateStage(stage) {
  const text = String(stage || "正在处理");
  const rules = [
    [/Analyzing music and motion/i, "正在分析音乐节拍与画面运动"],
    [/Rendering (\d+) beat-synced events/i, "已锁定 $1 个卡点事件，开始逐帧合成"],
    [/Loading.*MoveNet/i, "正在加载 MoveNet 姿态追踪模型"],
    [/Detecting.*pose/i, "正在分析腕踝动作轨迹"],
    [/Validating/i, "正在检查成片分辨率、音频与画面质量"],
  ];
  for (const [pattern, replacement] of rules) {
    if (pattern.test(text)) return text.replace(pattern, replacement);
  }
  return text;
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.remove("is-hidden");
}

function clearError() {
  errorBox.textContent = "";
  errorBox.classList.add("is-hidden");
}

function updateRange(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const value = Number(input.value);
  const progress = ((value - min) / (max - min)) * 100;
  input.style.setProperty("--range-progress", `${progress}%`);
  const output = document.querySelector(`output[for="${input.id}"]`);
  if (!output) return;
  output.value = ["duration", "glitchDuration"].includes(input.id) ? `${value.toFixed(1)} s` : value.toFixed(2);
}

function applyPreset(name) {
  const preset = presets?.[name];
  if (!preset) return;
  for (const id of ["intensity", "musicResponse", "signalDensity", "trailDensity", "peakField", "edgeWarpIntensity", "rgbSplitIntensity", "peakGlitchIntensity", "heartbeatIntensity", "retroScanIntensity", "colorBoost", "glitchDuration"]) {
    ranges[id].value = preset[id];
    updateRange(ranges[id]);
  }
  document.querySelector("#lowFlashMode").checked = Boolean(preset.lowFlashMode);
}

function selectedPreset() {
  return form.elements.stylePreset.value || "balanced";
}

function setSelectedFile(file) {
  clearError();
  if (!file) {
    renderButton.disabled = true;
    dropZone.classList.remove("is-hidden");
    sourcePreview.classList.add("is-hidden");
    return;
  }
  if (file.size > 750 * 1024 * 1024) {
    fileInput.value = "";
    showError("视频超过 750 MB，请压缩后重试。");
    return;
  }
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = URL.createObjectURL(file);
  inputVideo.src = currentObjectUrl;
  fileName.textContent = file.name;
  fileDetail.textContent = `${formatBytes(file.size)} · 正在读取时长`;
  dropZone.classList.add("is-hidden");
  sourcePreview.classList.remove("is-hidden");
  renderButton.disabled = false;
}

inputVideo.addEventListener("loadedmetadata", () => {
  const duration = Number(inputVideo.duration);
  fileDetail.textContent = `${formatBytes(fileInput.files[0]?.size)} · ${duration.toFixed(2)} 秒`;
  if (duration < 1) {
    renderButton.disabled = true;
    showError("视频至少需要 1 秒。");
  } else if (duration > 8.2) {
    showError("视频超过 8.2 秒，渲染时会按“处理时长”从开头截取。你仍然可以继续生成。");
  }
});

fileInput.addEventListener("change", () => setSelectedFile(fileInput.files[0]));
replaceFile.addEventListener("click", () => fileInput.click());

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("is-dragging");
  });
}
for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("is-dragging");
  });
}
dropZone.addEventListener("drop", (event) => {
  const file = [...event.dataTransfer.files].find((candidate) => candidate.type.startsWith("video/"));
  if (!file) return showError("拖入的文件不是受支持的视频格式。");
  const transfer = new DataTransfer();
  transfer.items.add(file);
  fileInput.files = transfer.files;
  setSelectedFile(file);
});

for (const input of Object.values(ranges)) {
  input.addEventListener("input", () => updateRange(input));
  updateRange(input);
}

document.querySelectorAll('input[name="stylePreset"]').forEach((input) => {
  input.addEventListener("change", () => applyPreset(input.value));
});
resetControls.addEventListener("click", () => applyPreset(selectedPreset()));

function setProgress(job) {
  const percentage = Math.max(0, Math.min(100, Math.round((job.progress || 0) * 100)));
  progressBar.style.width = `${percentage}%`;
  progressValue.textContent = `${percentage}%`;
  statusLabel.textContent = job.status === "queued" ? "等待渲染" : "正在生成";
  statusDetail.textContent = translateStage(job.stage);
  queueState.textContent = job.status === "queued" ? "任务已进入队列" : "本机逐帧渲染中";
}

function showCompleted(job) {
  renderProgress.classList.add("is-hidden");
  renderResult.classList.remove("is-hidden");
  outputVideo.src = `${job.outputUrl}?v=${encodeURIComponent(job.updatedAt)}`;
  downloadOutput.href = `${job.outputUrl}?download=1`;
  downloadOutput.setAttribute("download", "");
  downloadAnalysis.href = job.analysisUrl;
  const summary = job.summary || {};
  resultSummary.textContent = `${Number(summary.duration || 0).toFixed(2)} 秒 · ${summary.frameCount || 0} 帧 · ${summary.beatCount || 0} 个拍点 · ${summary.eventCount || 0} 个特效事件`;
  renderButton.disabled = false;
  renderButton.querySelector("span").textContent = "使用当前参数再次生成";
  queueState.textContent = "质量检查已通过";
}

async function pollJob(id) {
  clearTimeout(pollTimer);
  try {
    const response = await fetch(`/api/jobs/${id}`, { cache: "no-store" });
    if (!response.ok) throw new Error("无法读取渲染任务。");
    const job = await response.json();
    setProgress(job);
    if (job.status === "completed") {
      showCompleted(job);
      await loadHistory();
      return;
    }
    if (job.status === "failed") {
      renderProgress.classList.add("is-hidden");
      renderIdle.classList.remove("is-hidden");
      renderButton.disabled = false;
      renderButton.querySelector("span").textContent = "重新生成成片";
      showError(job.error || "渲染失败，请检查视频后重试。");
      await loadHistory();
      return;
    }
    pollTimer = setTimeout(() => pollJob(id), 900);
  } catch (error) {
    showError(error.message);
    pollTimer = setTimeout(() => pollJob(id), 2200);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  if (!fileInput.files[0]) return showError("请先选择视频。");

  const data = new FormData(form);
  data.set("lowFlashMode", String(document.querySelector("#lowFlashMode").checked));
  renderButton.disabled = true;
  renderButton.querySelector("span").textContent = "正在上传素材…";
  renderIdle.classList.add("is-hidden");
  renderResult.classList.add("is-hidden");
  outputVideo.removeAttribute("src");
  renderProgress.classList.remove("is-hidden");
  progressBar.style.width = "1%";
  progressValue.textContent = "1%";
  statusLabel.textContent = "正在上传";
  statusDetail.textContent = "视频正在传入本地渲染服务";

  try {
    const response = await fetch("/api/jobs", { method: "POST", body: data });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "提交任务失败。");
    currentJobId = payload.id;
    renderButton.querySelector("span").textContent = "正在生成，请保持页面开启";
    setProgress(payload);
    pollJob(payload.id);
    await loadHistory();
  } catch (error) {
    renderProgress.classList.add("is-hidden");
    renderIdle.classList.remove("is-hidden");
    renderButton.disabled = false;
    renderButton.querySelector("span").textContent = "生成 DARK//SIGNAL 成片";
    showError(error.message);
  }
});

function historyStatus(job) {
  return { queued: "等待中", processing: "生成中", completed: "已完成", failed: "失败" }[job.status] || job.status;
}

async function loadHistory() {
  try {
    const response = await fetch("/api/jobs", { cache: "no-store" });
    const { jobs } = await response.json();
    if (!jobs?.length) {
      historyList.innerHTML = '<p class="history-empty">还没有渲染任务。</p>';
      return;
    }
    historyList.replaceChildren(...jobs.map((job) => {
      const item = document.createElement("article");
      item.className = "history-item";
      const description = document.createElement("div");
      const name = document.createElement("strong");
      const detail = document.createElement("small");
      name.textContent = job.fileName;
      detail.textContent = `${formatDate(job.createdAt)} · ${job.options.stylePreset} · ${job.options.quality}`;
      description.append(name, detail);
      const chip = document.createElement("span");
      chip.className = `status-chip ${job.status}`;
      chip.textContent = historyStatus(job);
      const action = document.createElement("a");
      action.className = "history-action";
      if (job.status === "completed") {
        action.textContent = "下载成片 →";
        action.href = `${job.outputUrl}?download=1`;
        action.setAttribute("download", "");
      } else if (["queued", "processing"].includes(job.status)) {
        action.textContent = "查看进度 →";
        action.href = "#render-title";
        action.addEventListener("click", () => {
          currentJobId = job.id;
          renderIdle.classList.add("is-hidden");
          renderResult.classList.add("is-hidden");
          renderProgress.classList.remove("is-hidden");
          pollJob(job.id);
        });
      } else {
        action.textContent = "查看错误";
        action.href = "#render-title";
        action.addEventListener("click", () => showError(job.error || "任务失败。"));
      }
      item.append(description, chip, action);
      return item;
    }));
  } catch {
    historyList.innerHTML = '<p class="history-empty">暂时无法读取任务记录。</p>';
  }
}

refreshHistory.addEventListener("click", loadHistory);

async function initialize() {
  try {
    const [configResponse, jobsResponse] = await Promise.all([
      fetch("/api/config"),
      fetch("/api/jobs", { cache: "no-store" }),
    ]);
    if (!configResponse.ok) throw new Error("配置服务不可用。");
    const config = await configResponse.json();
    presets = config.presets;
    applyPreset("balanced");
    const history = jobsResponse.ok ? await jobsResponse.json() : { jobs: [] };
    await loadHistory();
    const activeJob = history.jobs?.find((job) => ["queued", "processing"].includes(job.status));
    if (activeJob) {
      currentJobId = activeJob.id;
      renderIdle.classList.add("is-hidden");
      renderProgress.classList.remove("is-hidden");
      pollJob(activeJob.id);
    }
  } catch (error) {
    showError(`无法连接本地渲染服务：${error.message}`);
  }
}

initialize();
