import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import multer from "multer";
import { renderDarkSignal } from "./renderer.js";
import { getWebConfig, normalizeWebOptions } from "./web-params.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "..");
const webRoot = path.join(projectRoot, "web");
const storageRoot = path.join(projectRoot, "output", "web");
const uploadRoot = path.join(storageRoot, "_uploads");
const MAX_UPLOAD_BYTES = 750 * 1024 * 1024;
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

const jobs = new Map();
const queue = [];
let activeJobId = null;

function nowIso() {
  return new Date().toISOString();
}

function publicJob(job) {
  return {
    id: job.id,
    fileName: job.fileName,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    options: job.options,
    error: job.error ?? null,
    summary: job.summary ?? null,
    outputUrl: job.status === "completed" ? `/api/jobs/${job.id}/output` : null,
    analysisUrl: job.status === "completed" ? `/api/jobs/${job.id}/analysis` : null,
  };
}

async function persistJob(job) {
  await fs.mkdir(job.jobDir, { recursive: true });
  await fs.writeFile(
    path.join(job.jobDir, "job.json"),
    `${JSON.stringify(publicJob(job), null, 2)}\n`,
    "utf8",
  );
}

async function setJobState(job, changes, persist = true) {
  Object.assign(job, changes, { updatedAt: nowIso() });
  if (persist) await persistJob(job);
}

function progressForStatus(message, currentProgress) {
  const text = String(message).toLowerCase();
  if (text.includes("analyz")) return Math.max(currentProgress, 0.06);
  if (text.includes("pose") || text.includes("movenet")) return Math.max(currentProgress, 0.2);
  if (text.includes("render")) return Math.max(currentProgress, 0.25);
  if (text.includes("validat") || text.includes("quality")) return Math.max(currentProgress, 0.94);
  return currentProgress;
}

async function runJob(job) {
  let lastPersistAt = 0;
  await setJobState(job, {
    status: "processing",
    stage: "正在分析音乐、动作与姿态",
    progress: 0.04,
  });
  try {
    const result = await renderDarkSignal({
      inputPath: job.inputPath,
      outputPath: job.outputPath,
      analysisPath: job.analysisPath,
      options: job.options,
      onStatus(message) {
        job.stage = String(message);
        job.progress = progressForStatus(message, job.progress);
        job.updatedAt = nowIso();
        const timestamp = Date.now();
        if (timestamp - lastPersistAt > 800) {
          lastPersistAt = timestamp;
          void persistJob(job);
        }
      },
      onProgress(value) {
        const renderProgress = Math.max(0, Math.min(1, Number(value) || 0));
        job.status = "processing";
        job.stage = "正在逐帧合成暗黑信号特效";
        job.progress = 0.25 + renderProgress * 0.68;
        job.updatedAt = nowIso();
        const timestamp = Date.now();
        if (timestamp - lastPersistAt > 800) {
          lastPersistAt = timestamp;
          void persistJob(job);
        }
      },
    });

    await setJobState(job, {
      status: "completed",
      stage: "渲染完成，可以预览和下载",
      progress: 1,
      summary: {
        duration: result.duration,
        frameCount: result.frameCount,
        beatCount: result.beatCount,
        eventCount: result.eventCount,
        sceneCutCount: result.sceneCutCount,
        audioDetected: result.audioDetected,
        poseProvider: result.poseProvider,
      },
    });
  } catch (error) {
    await setJobState(job, {
      status: "failed",
      stage: "渲染失败",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function pumpQueue() {
  if (activeJobId || queue.length === 0) return;
  const nextId = queue.shift();
  const job = jobs.get(nextId);
  if (!job) return void pumpQueue();
  activeJobId = nextId;
  await runJob(job);
  activeJobId = null;
  void pumpQueue();
}

async function loadExistingJobs() {
  await fs.mkdir(uploadRoot, { recursive: true });
  const entries = await fs.readdir(storageRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith("_")) continue;
    const jobDir = path.join(storageRoot, entry.name);
    try {
      const metadata = JSON.parse(await fs.readFile(path.join(jobDir, "job.json"), "utf8"));
      const job = {
        ...metadata,
        jobDir,
        outputPath: path.join(jobDir, "dark-signal.mp4"),
        analysisPath: path.join(jobDir, "analysis.json"),
      };
      if (["queued", "processing"].includes(job.status)) {
        job.status = "failed";
        job.stage = "服务重启，任务已中断，请重新提交";
        job.error = "渲染过程因服务重启而中断。";
        job.updatedAt = nowIso();
        await persistJob(job);
      }
      jobs.set(job.id, job);
    } catch {
      // Ignore folders that are not valid web jobs.
    }
  }
}

function isAllowedVideo(file) {
  const extension = path.extname(file.originalname).toLowerCase();
  return file.mimetype.startsWith("video/") || VIDEO_EXTENSIONS.has(extension);
}

const upload = multer({
  dest: uploadRoot,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter(_request, file, callback) {
    const allowed = isAllowedVideo(file);
    callback(allowed ? null : new Error("请选择 MP4、MOV、WebM、MKV 或 AVI 视频。"), allowed);
  },
});

export async function createWebApp() {
  await loadExistingJobs();
  const app = express();
  app.disable("x-powered-by");

  app.get("/api/health", (_request, response) => {
    response.json({ ok: true, service: "dark-signal-video-renderer", rendererVersion: "1.5.0-pose-only-cyber", activeJobId, queued: queue.length });
  });

  app.get("/api/config", (_request, response) => {
    response.json({ ...getWebConfig(), maxUploadBytes: MAX_UPLOAD_BYTES });
  });

  app.get("/api/jobs", (_request, response) => {
    const history = [...jobs.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 20)
      .map(publicJob);
    response.json({ jobs: history });
  });

  app.get("/api/jobs/:id", (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job) return response.status(404).json({ error: "任务不存在。" });
    return response.json(publicJob(job));
  });

  app.post("/api/jobs", upload.single("video"), async (request, response, next) => {
    if (!request.file) return response.status(400).json({ error: "请先选择一个视频文件。" });
    try {
      const options = normalizeWebOptions(request.body);
      const id = crypto.randomUUID();
      const jobDir = path.join(storageRoot, id);
      await fs.mkdir(jobDir, { recursive: true });
      const originalExtension = path.extname(request.file.originalname).toLowerCase();
      const extension = VIDEO_EXTENSIONS.has(originalExtension) ? originalExtension : ".mp4";
      const inputPath = path.join(jobDir, `input${extension}`);
      await fs.rename(request.file.path, inputPath);
      const createdAt = nowIso();
      const job = {
        id,
        fileName: path.basename(request.file.originalname),
        status: "queued",
        stage: activeJobId ? `已加入队列，前方还有 ${queue.length + 1} 个任务` : "任务已接收，准备分析",
        progress: 0,
        createdAt,
        updatedAt: createdAt,
        options,
        jobDir,
        inputPath,
        outputPath: path.join(jobDir, "dark-signal.mp4"),
        analysisPath: path.join(jobDir, "analysis.json"),
      };
      jobs.set(id, job);
      queue.push(id);
      await persistJob(job);
      void pumpQueue();
      return response.status(202).json(publicJob(job));
    } catch (error) {
      await fs.rm(request.file.path, { force: true }).catch(() => {});
      return next(error);
    }
  });

  app.get("/api/jobs/:id/output", (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job || job.status !== "completed") {
      return response.status(404).json({ error: "成片尚不可用。" });
    }
    if (request.query.download === "1") return response.download(job.outputPath, `dark-signal-${job.id.slice(0, 8)}.mp4`);
    return response.sendFile(job.outputPath);
  });

  app.get("/api/jobs/:id/analysis", (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job || job.status !== "completed") {
      return response.status(404).json({ error: "分析文件尚不可用。" });
    }
    return response.download(job.analysisPath, `dark-signal-analysis-${job.id.slice(0, 8)}.json`);
  });

  app.use(express.static(webRoot, { extensions: ["html"] }));
  app.use("/api", (_request, response) => response.status(404).json({ error: "API not found." }));
  app.use((_request, response) => response.sendFile(path.join(webRoot, "index.html")));

  app.use((error, _request, response, _next) => {
    const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
    const message = tooLarge ? "视频不能超过 750 MB。" : error.message || "请求处理失败。";
    response.status(tooLarge ? 413 : 400).json({ error: message });
  });

  return app;
}

export async function startWebServer({
  host = process.env.WEB_HOST || "127.0.0.1",
  port = Number(process.env.WEB_PORT) || 4173,
} = {}) {
  const app = await createWebApp();
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      console.log(`DARK//SIGNAL WEB  http://${host}:${port}`);
      console.log(`渲染文件保存在 ${storageRoot}`);
      resolve(server);
    });
  });
}

const isEntryPoint = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntryPoint) await startWebServer();
