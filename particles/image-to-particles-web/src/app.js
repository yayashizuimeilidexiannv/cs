import { ParticleEngine } from './particle-engine.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const canvas = $('#particleCanvas');
const fileInput = $('#fileInput');
const uploadCard = $('#uploadCard');
const sourcePreview = $('#sourcePreview');
const canvasWrap = $('#canvasWrap');
const toast = $('#toast');
let toastTimer;
let engine;

const formats = {
  density: value => `${Math.round(value)}K`,
  threshold: value => `${Math.round(value)}%`,
  pointSize: value => Number(value).toFixed(2).replace(/0$/, ''),
  turbulence: value => `${Math.round(value)}%`,
  attraction: value => `${Math.round(value)}%`,
  detailLock: value => `${Math.round(value)}%`,
  speed: value => `${Number(value).toFixed(2).replace(/0$/, '')}×`,
  trail: value => `${Math.round(value)}%`,
  bloom: value => `${Math.round(value)}%`,
  warmth: value => `${Math.round(value)}%`
};

const presets = {
  title: { density: 96, threshold: 18, pointSize: 0.65, turbulence: 20, attraction: 99, detailLock: 92, speed: 0.85, trail: 36, bloom: 8, warmth: 0 },
  cloud: { density: 140, threshold: 10, pointSize: 0.45, turbulence: 6, attraction: 100, detailLock: 100, speed: 0.55, trail: 8, bloom: 2, warmth: 0 },
  dissolve: { density: 76, threshold: 22, pointSize: 0.9, turbulence: 58, attraction: 90, detailLock: 70, speed: 0.78, trail: 72, bloom: 18, warmth: 6 }
};

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
}

function updateRange(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const ratio = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.setProperty('--fill', `${ratio}%`);
  const key = input.dataset.control;
  const output = document.querySelector(`[data-output="${key}"]`);
  if (output) output.value = formats[key]?.(input.value) ?? input.value;
}

function setControl(key, value, notify = true) {
  const input = document.querySelector(`[data-control="${key}"]`);
  if (!input) return;
  input.value = value;
  updateRange(input);
  if (notify) engine?.setSetting(key, value);
}

function applyPreset(name) {
  Object.entries(presets[name]).forEach(([key, value]) => setControl(key, value));
  $$('.preset').forEach(button => button.classList.toggle('active', button.dataset.preset === name));
  engine.restart(name === 'cloud' ? 2.1 : 0.05);
  showToast(name === 'title' ? '已应用：片头聚合' : name === 'cloud' ? '已应用：细节还原' : '已应用：雾化溶解');
}

function readImage(file) {
  if (!file || !file.type.startsWith('image/')) {
    showToast('请选择 JPG、PNG 或 WebP 图片');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast('图片不能超过 20 MB');
    return;
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    sourcePreview.src = url;
    engine.setImage(image);
    $('#statusText').textContent = 'SOURCE FIELD REBUILT';
    showToast(`已生成 ${file.name} 的粒子场`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  image.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('无法读取这张图片');
  };
  image.src = url;
}

function updatePlayUI(playing) {
  $('#playButton').textContent = playing ? 'Ⅱ' : '▶';
  $('#playButton').title = playing ? '暂停' : '播放';
  $('#timelinePlay').textContent = playing ? 'Ⅱ' : '▶';
}

async function init() {
  try {
    engine = new ParticleEngine(canvas, {
      onParticleCount(count, candidates) {
        $('#particleCount').textContent = `${count.toLocaleString()} PARTICLES`;
        $('#statusText').textContent = count ? 'PARTICLE FIELD LIVE' : 'NO VISIBLE SOURCE PIXELS';
        if (!count && candidates === 0) showToast('未检测到主体，请降低“背景剔除”');
      },
      onResize(width, height, dpr) {
        $('#resolutionLabel').textContent = `${Math.round(width / dpr)} × ${Math.round(height / dpr)}`;
      },
      onFrame(time, playing) {
        $('#timelineProgress').style.width = `${time / 9 * 100}%`;
        $('#currentTime').textContent = `00:0${Math.floor(time)}.${Math.floor(time % 1 * 10)}`;
        updatePlayUI(playing);
      }
    });
  } catch (error) {
    $('#statusText').textContent = 'WEBGL2 UNAVAILABLE';
    showToast(error.message);
    throw error;
  }

  $$('[data-control]').forEach(input => {
    updateRange(input);
    engine.setSetting(input.dataset.control, input.value);
    input.addEventListener('input', () => {
      updateRange(input);
      engine.setSetting(input.dataset.control, input.value);
      $$('.preset').forEach(button => button.classList.remove('active'));
    });
  });

  $$('.preset').forEach(button => button.addEventListener('click', () => applyPreset(button.dataset.preset)));
  uploadCard.addEventListener('click', () => fileInput.click());
  uploadCard.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') fileInput.click();
  });
  fileInput.addEventListener('change', () => readImage(fileInput.files[0]));

  let dragDepth = 0;
  window.addEventListener('dragenter', event => {
    event.preventDefault();
    dragDepth += 1;
    canvasWrap.classList.add('dragging');
  });
  window.addEventListener('dragleave', event => {
    event.preventDefault();
    dragDepth -= 1;
    if (dragDepth <= 0) canvasWrap.classList.remove('dragging');
  });
  window.addEventListener('dragover', event => event.preventDefault());
  window.addEventListener('drop', event => {
    event.preventDefault();
    dragDepth = 0;
    canvasWrap.classList.remove('dragging');
    readImage(event.dataTransfer.files[0]);
  });

  canvasWrap.addEventListener('pointermove', event => {
    const rect = canvasWrap.getBoundingClientRect();
    engine.setPointer((event.clientX / rect.width - rect.left / rect.width - 0.5) * 2, -(event.clientY / rect.height - rect.top / rect.height - 0.5) * 2);
  });
  canvasWrap.addEventListener('pointerleave', () => engine.setPointer(0, 0));

  $('#restartButton').addEventListener('click', () => engine.restart(0));
  $('#playButton').addEventListener('click', () => updatePlayUI(engine.togglePlay()));
  $('#timelinePlay').addEventListener('click', () => updatePlayUI(engine.togglePlay()));
  $('#captureButton').addEventListener('click', async () => {
    const blob = await engine.capture();
    if (!blob) return showToast('导出失败，请重试');
    const link = document.createElement('a');
    link.download = `particle-frame-${Date.now()}.png`;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    showToast('当前画面已导出为 PNG');
  });

  const referencePanel = $('#referencePanel');
  const referenceButton = $('#referenceButton');
  function toggleReference(force) {
    const open = typeof force === 'boolean' ? force : !referencePanel.classList.contains('open');
    referencePanel.classList.toggle('open', open);
    referencePanel.setAttribute('aria-hidden', String(!open));
    referenceButton.setAttribute('aria-pressed', String(open));
  }
  referenceButton.addEventListener('click', () => toggleReference());
  $('#closeReference').addEventListener('click', () => toggleReference(false));

  const demo = new Image();
  demo.onload = () => {
    sourcePreview.src = demo.src;
    engine.setImage(demo);

  };
  demo.onerror = () => showToast('示例图片加载失败，请上传一张图片');
  demo.src = './assets/reference-target.jpg';

}

init();
