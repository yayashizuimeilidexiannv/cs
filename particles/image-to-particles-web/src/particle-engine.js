const vertexShader = `#version 300 es
precision highp float;

layout(location=0) in vec3 aHome;
layout(location=1) in vec4 aColor;
layout(location=2) in vec4 aSeed;

uniform float uTime;
uniform float uSpeed;
uniform float uPointSize;
uniform float uTurbulence;
uniform float uAttraction;
uniform float uDetailLock;
uniform float uWarmth;
uniform float uDpr;
uniform float uBloomPass;
uniform vec2 uPointer;

out vec4 vColor;
out float vAlpha;

float ease(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

void main() {
  float cycle = mod(uTime * uSpeed, 9.0);
  float stagger = aSeed.z * 0.62;
  float gather = ease((cycle - stagger) / 1.65);
  float dissolve = ease((cycle - 5.45 - stagger * 0.45) / 1.7);
  float blackout = ease((cycle - 7.65) / 0.72);

  float angle = aSeed.x * 6.283185 + sin(aSeed.y * 19.0) * 1.4;
  float radius = 0.42 + aSeed.y * 1.55;
  vec2 scatter = vec2(cos(angle), sin(angle)) * radius;
  scatter += vec2((aSeed.z - 0.5) * 0.8, (aSeed.w - 0.5) * 0.6);

  float anchorStrength = 1.0 - pow(1.0 - uAttraction, 2.0) * 0.35;
  vec2 p = mix(scatter, aHome.xy, gather * anchorStrength);
  float waveA = sin(aHome.y * 8.0 + uTime * 0.73 + aSeed.x * 8.0);
  float waveB = cos(aHome.x * 7.0 - uTime * 0.58 + aSeed.y * 7.0);
  vec2 curl = vec2(waveA + waveB * 0.35, waveB - waveA * 0.35);
  float edgeEnergy = 0.35 + length(aHome.xy) * 0.55;
  float structure = smoothstep(0.52, 0.92, aColor.a) * uDetailLock;
  float motionRetention = mix(1.0, 0.12, structure);
  p += curl * uTurbulence * (0.012 + 0.026 * edgeEnergy) * motionRetention;
  p += uPointer * (0.012 + aHome.z * 0.018) * mix(1.0, 0.25, structure);

  vec2 outward = normalize(aHome.xy + vec2(0.001));
  vec2 dissolveVector = outward * (0.12 + aSeed.x * 0.65) + vec2(curl.x * 0.34, 0.18 + aSeed.y * 0.7);
  p += dissolveVector * dissolve;

  float z = aHome.z + sin(uTime * 0.4 + aSeed.x * 11.0) * 0.08;
  float perspective = 1.0 / (1.0 + z * 0.11);
  gl_Position = vec4(p * perspective, 0.0, 1.0);

  float sizeVariation = 0.68 + aSeed.w * 0.68;
  float pulse = 0.88 + 0.12 * sin(uTime * 2.1 + aSeed.z * 14.0);
  float bloomMask = step(0.001, uBloomPass);
  float bloomScale = mix(1.0, 3.25, bloomMask);
  gl_PointSize = max(1.0, uPointSize * uDpr * sizeVariation * pulse * bloomScale);

  vec3 warm = vec3(aColor.r * 1.08, aColor.g * 0.94, aColor.b * 0.82);
  vec3 graded = mix(aColor.rgb, warm, uWarmth * 0.75);
  vColor = vec4(graded, aColor.a);

  float birth = smoothstep(stagger, stagger + 0.45, cycle);
  float flicker = 0.78 + 0.22 * sin(aSeed.x * 43.0 + uTime * (2.0 + aSeed.y));
  vAlpha = birth * (1.0 - blackout) * (1.0 - dissolve * (0.38 + aSeed.z * 0.56));
  vAlpha *= flicker * mix(1.0, uBloomPass * 0.16, bloomMask);
}`;

const fragmentShader = `#version 300 es
precision highp float;
in vec4 vColor;
in float vAlpha;
uniform float uBloomPass;
out vec4 outColor;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv) * 2.0;
  float core = smoothstep(1.0, 0.05, d);
  float halo = exp(-d * d * 3.7);
  float bloomMask = step(0.001, uBloomPass);
  float shape = mix(core * core, halo, bloomMask);
  if (shape < 0.012) discard;
  vec3 color = vColor.rgb;
  outColor = vec4(color, shape * vAlpha * vColor.a);
}`;

const fadeVertex = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const fadeFragment = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uPrevious;
uniform float uDecay;
out vec4 outColor;
void main() {
  vec3 previous = texture(uPrevious, vUv).rgb;
  outColor = vec4(previous * uDecay, 1.0);
}`;

const screenFragment = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uResolution;
uniform float uTime;
out vec4 outColor;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec3 color = clamp(texture(uScene, vUv).rgb, 0.0, 1.0);
  float vignette = 1.0 - smoothstep(0.25, 0.98, length((vUv - 0.5) * vec2(1.0, uResolution.y / uResolution.x)));
  color *= 0.76 + vignette * 0.24;
  float grain = (hash(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.008;
  outColor = vec4(color + grain, 1.0);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || 'Shader compilation failed');
  }
  return shader;
}

function program(gl, vertex, fragment) {
  const result = gl.createProgram();
  gl.attachShader(result, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(result, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(result) || 'Shader link failed');
  }
  return result;
}

function smoothstep(a, b, value) {
  const x = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return x * x * (3 - 2 * x);
}

function hash2(x, y, seed = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

export class ParticleEngine {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance'
    });
    if (!this.gl) throw new Error('当前浏览器不支持 WebGL2');

    this.settings = {
      density: 96,
      threshold: 18,
      pointSize: 0.65,
      turbulence: 20,
      attraction: 99,
      detailLock: 92,
      speed: 0.85,
      trail: 36,
      bloom: 8,
      warmth: 0
    };
    this.time = 1.72;
    this.playing = true;
    this.lastFrame = performance.now();
    this.pointer = [0, 0];
    this.particleCount = 0;
    this.sourceCanvas = document.createElement('canvas');

    this.initGL();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement);
    this.resize();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  initGL() {
    const gl = this.gl;
    this.particleProgram = program(gl, vertexShader, fragmentShader);
    this.fadeProgram = program(gl, fadeVertex, fadeFragment);
    this.screenProgram = program(gl, fadeVertex, screenFragment);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.buffers = [3, 4, 4].map((size, index) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
      return buffer;
    });
    gl.bindVertexArray(null);
  }

  createTarget(width, height) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('无法创建反馈缓冲区');
    }
    return { texture, framebuffer };
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(2, Math.round(rect.width * dpr));
    const height = Math.max(2, Math.round(rect.height * dpr));
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.dpr = dpr;
    if (this.targets) {
      for (const target of this.targets) {
        this.gl.deleteTexture(target.texture);
        this.gl.deleteFramebuffer(target.framebuffer);
      }
    }
    this.targets = [this.createTarget(width, height), this.createTarget(width, height)];
    this.targetIndex = 0;
    this.clearTrails();
    this.callbacks.onResize?.(width, height, dpr);
  }

  setSetting(key, value) {
    this.settings[key] = Number(value);
    if ((key === 'density' || key === 'threshold') && this.sourceCanvas.width) {
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = setTimeout(() => this.buildParticles(), 80);
    }
    if (key === 'trail') this.clearTrails();
  }

  setImage(image) {
    const maxDimension = 640;
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth || image.width, image.naturalHeight || image.height));
    const width = Math.max(2, Math.round((image.naturalWidth || image.width) * scale));
    const height = Math.max(2, Math.round((image.naturalHeight || image.height) * scale));
    this.sourceCanvas.width = width;
    this.sourceCanvas.height = height;
    const context = this.sourceCanvas.getContext('2d', { willReadFrequently: true });
    context.clearRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    this.buildParticles();
    this.restart(1.62);
  }

  buildParticles() {
    const context = this.sourceCanvas.getContext('2d', { willReadFrequently: true });
    const width = this.sourceCanvas.width;
    const height = this.sourceCanvas.height;
    if (!width || !height) return;
    const data = context.getImageData(0, 0, width, height).data;
    const corners = [[0,0], [width-1,0], [0,height-1], [width-1,height-1]];
    const bg = [0, 1, 2].map(channel => corners.reduce((sum, [x,y]) => sum + data[(y * width + x) * 4 + channel], 0) / corners.length);
    const threshold = this.settings.threshold / 100;
    const candidates = [];

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const r = data[index] / 255;
        const g = data[index + 1] / 255;
        const b = data[index + 2] / 255;
        const alpha = data[index + 3] / 255;
        if (alpha < 0.05) continue;
        const dr = r - bg[0] / 255;
        const dg = g - bg[1] / 255;
        const db = b - bg[2] / 255;
        const distance = Math.sqrt(dr * dr + dg * dg + db * db) / 1.732;
        const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
        const separation = smoothstep(threshold * 0.55, threshold + 0.12, distance);
        const weight = threshold < 0.01 ? alpha : alpha * separation;
        if (weight < 0.035) continue;
        const right = (y * width + Math.min(width - 1, x + 1)) * 4;
        const below = (Math.min(height - 1, y + 1) * width + x) * 4;
        const gradient = (
          Math.abs(r - data[right] / 255) + Math.abs(g - data[right + 1] / 255) + Math.abs(b - data[right + 2] / 255) +
          Math.abs(r - data[below] / 255) + Math.abs(g - data[below + 1] / 255) + Math.abs(b - data[below + 2] / 255)
        ) / 3;
        const detail = Math.min(1, gradient * 1.8);
        candidates.push({ x, y, r, g, b, alpha: Math.min(1, 0.3 + weight * 0.9 + luma * 0.18), weight, detail });
      }
    }

    if (candidates.length < 180 && threshold > 0) {
      const old = this.settings.threshold;
      this.settings.threshold = 0;
      this.buildParticles();
      this.settings.threshold = old;
      return;
    }

    const targetCount = Math.round(this.settings.density * 1000);
    const probability = Math.min(1, targetCount / Math.max(1, candidates.length));
    const selected = [];
    if (candidates.length <= targetCount) {
      selected.push(...candidates);
    } else {
      for (const point of candidates) {
        const importance = 0.62 + point.weight * 0.34 + point.detail * 0.78;
        if (hash2(point.x, point.y, 3.1) < probability * importance) selected.push(point);
      }
      if (selected.length > targetCount) {
        selected.sort((a, b) => {
          const rankA = hash2(a.x, a.y, 12.7) / (0.68 + a.weight * 0.34 + a.detail * 0.9);
          const rankB = hash2(b.x, b.y, 12.7) / (0.68 + b.weight * 0.34 + b.detail * 0.9);
          return rankA - rankB;
        });
        selected.length = targetCount;
      }
    }

    const homes = new Float32Array(selected.length * 3);
    const colors = new Float32Array(selected.length * 4);
    const seeds = new Float32Array(selected.length * 4);
    const imageAspect = width / height;
    const stageAspect = this.canvas.width / this.canvas.height;
    let scaleX = 0.8;
    let scaleY = 0.8;
    if (imageAspect > stageAspect) scaleY *= stageAspect / imageAspect;
    else scaleX *= imageAspect / stageAspect;

    selected.forEach((point, i) => {
      const seedA = hash2(point.x, point.y, 0.7);
      const seedB = hash2(point.x, point.y, 1.9);
      const seedC = hash2(point.x, point.y, 4.4);
      const seedD = hash2(point.x, point.y, 8.2);
      const edgeScatter = seedD > 0.985 ? (seedD - 0.985) * 0.35 : 0;
      const homeX = ((point.x + 0.5) / width * 2 - 1) * scaleX + (seedA - 0.5) * edgeScatter;
      const homeY = (1 - (point.y + 0.5) / height * 2) * scaleY + (seedB - 0.5) * edgeScatter;
      homes.set([homeX, homeY, (seedC - 0.5) * 0.8], i * 3);
      colors.set([point.r, point.g, point.b, point.alpha], i * 4);
      seeds.set([seedA, seedB, seedC, seedD], i * 4);
    });

    const gl = this.gl;
    [homes, colors, seeds].forEach((array, index) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[index]);
      gl.bufferData(gl.ARRAY_BUFFER, array, gl.DYNAMIC_DRAW);
    });
    this.particleCount = selected.length;
    this.clearTrails();
    this.callbacks.onParticleCount?.(selected.length, candidates.length);
  }

  clearTrails() {
    if (!this.targets) return;
    const gl = this.gl;
    for (const target of this.targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  restart(offset = 0) {
    this.time = offset;
    this.clearTrails();
  }

  togglePlay(force) {
    this.playing = typeof force === 'boolean' ? force : !this.playing;
    return this.playing;
  }

  setPointer(x, y) {
    this.pointer[0] += (x - this.pointer[0]) * 0.18;
    this.pointer[1] += (y - this.pointer[1]) * 0.18;
  }

  frame(now) {
    const delta = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.playing) this.time += delta;
    this.render();
    this.callbacks.onFrame?.(this.time % 9, this.playing);
    requestAnimationFrame(this.frame);
  }

  render() {
    if (!this.targets) return;
    const gl = this.gl;
    const width = this.canvas.width;
    const height = this.canvas.height;
    const previous = this.targets[this.targetIndex];
    const current = this.targets[1 - this.targetIndex];
    gl.viewport(0, 0, width, height);

    gl.bindFramebuffer(gl.FRAMEBUFFER, current.framebuffer);
    gl.disable(gl.BLEND);
    gl.useProgram(this.fadeProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, previous.texture);
    gl.uniform1i(gl.getUniformLocation(this.fadeProgram, 'uPrevious'), 0);
    const trail = this.settings.trail / 100;
    const decay = trail < 0.01 ? 0 : 0.72 + trail * 0.265;
    gl.uniform1f(gl.getUniformLocation(this.fadeProgram, 'uDecay'), Math.min(0.995, decay));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (this.particleCount) {
      gl.enable(gl.BLEND);
      gl.useProgram(this.particleProgram);
      gl.bindVertexArray(this.vao);
      const uniforms = {
        uTime: this.time,
        uSpeed: this.settings.speed,
        uPointSize: this.settings.pointSize,
        uTurbulence: this.settings.turbulence / 100,
        uAttraction: this.settings.attraction / 100,
        uDetailLock: this.settings.detailLock / 100,
        uWarmth: this.settings.warmth / 100,
        uDpr: this.dpr,
        uPointer: this.pointer
      };
      for (const [name, value] of Object.entries(uniforms)) {
        const location = gl.getUniformLocation(this.particleProgram, name);
        if (Array.isArray(value)) gl.uniform2fv(location, value);
        else gl.uniform1f(location, value);
      }
      const bloom = this.settings.bloom / 100;
      if (bloom > 0.01) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.uniform1f(gl.getUniformLocation(this.particleProgram, 'uBloomPass'), bloom);
        gl.drawArrays(gl.POINTS, 0, this.particleCount);
      }
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(gl.getUniformLocation(this.particleProgram, 'uBloomPass'), 0);
      gl.drawArrays(gl.POINTS, 0, this.particleCount);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.screenProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, current.texture);
    gl.uniform1i(gl.getUniformLocation(this.screenProgram, 'uScene'), 0);
    gl.uniform2f(gl.getUniformLocation(this.screenProgram, 'uResolution'), width, height);
    gl.uniform1f(gl.getUniformLocation(this.screenProgram, 'uTime'), this.time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.targetIndex = 1 - this.targetIndex;
  }

  capture() {
    return new Promise(resolve => this.canvas.toBlob(resolve, 'image/png'));
  }
}
