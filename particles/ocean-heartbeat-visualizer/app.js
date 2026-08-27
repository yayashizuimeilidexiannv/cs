(() => {
  "use strict";

  const canvas = document.querySelector("#oceanCanvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  const ui = {
    experience: document.querySelector("#experience"),
    hero: document.querySelector(".hero"),
    signal: document.querySelector("#signalState"),
    signalText: document.querySelector("#signalText"),
    bassValue: document.querySelector("#bassValue"),
    bassMeter: document.querySelector("#bassMeter"),
    energyValue: document.querySelector("#energyValue"),
    energyMeter: document.querySelector("#energyMeter"),
    heartValue: document.querySelector("#heartValue"),
    heartGlyph: document.querySelector("#heartGlyph"),
    canvasHint: document.querySelector("#canvasHint"),
    playButton: document.querySelector("#playButton"),
    pulseButton: document.querySelector("#pulseButton"),
    micButton: document.querySelector("#micButton"),
    audioFile: document.querySelector("#audioFile"),
    audio: document.querySelector("#audioElement"),
    trackName: document.querySelector("#trackName"),
    trackProgress: document.querySelector("#trackProgress"),
    intensity: document.querySelector("#intensityRange"),
    intensityOutput: document.querySelector("#intensityOutput"),
    sensitivity: document.querySelector("#sensitivityRange"),
    sensitivityOutput: document.querySelector("#sensitivityOutput"),
    toast: document.querySelector("#toast"),
  };

  const TAU = Math.PI * 2;
  const mobileQuery = matchMedia("(max-width: 720px)");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const state = {
    width: innerWidth,
    height: innerHeight,
    dpr: Math.min(devicePixelRatio || 1, 2),
    running: true,
    elapsed: 0,
    lastTime: performance.now(),
    bass: 0.28,
    smoothBass: 0.28,
    energy: 0.18,
    smoothEnergy: 0.18,
    treble: 0.1,
    flash: 0,
    impactGlow: 0,
    impactX: 0.795,
    impactY: 0.665,
    beatPulse: 0,
    demoKick: 0,
    colorPhase: 0,
    impactSerial: 0,
    fieldCenters: [
      { x: 0.2, depth: 0.32 },
      { x: 0.5, depth: 0.56 },
      { x: 0.8, depth: 0.72 },
    ],
    nextNaturalWave: 1.4,
    sourceMode: "demo",
    beatCooldown: 0,
    lastBeatAt: 0,
    beatAverage: 0.18,
    spectralFlux: 0,
    fluxAverage: 0.014,
    previousBassRaw: 0.28,
    previousEnergyRaw: 0.18,
    lastBloomOffset: 0.08,
    beatCount: 0,
    micStream: null,
    userInteracted: false,
    intensity: 0.72,
    sensitivity: 0.64,
  };

  let audioContext = null;
  let analyser = null;
  let frequencyData = null;
  let previousFrequencyData = null;
  let mediaSource = null;
  let micSource = null;
  let animationFrame = 0;
  let toastTimer = 0;

  const stars = [];
  const seaPoints = [];
  const waveFronts = [];
  const rings = [];
  const splashes = [];
  const foam = [];
  const caustics = [];

  const shore = {
    x: 0.795,
    y: 0.665,
  };

  function clamp(value, min = 0, max = 1) {
    return Math.min(max, Math.max(min, value));
  }

  function lerp(a, b, amount) {
    return a + (b - a) * amount;
  }

  function smoothstep(edge0, edge1, value) {
    const x = clamp((value - edge0) / (edge1 - edge0));
    return x * x * (3 - 2 * x);
  }

  function seededRandom(seed) {
    const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function resize() {
    state.width = innerWidth;
    state.height = innerHeight;
    state.dpr = Math.min(devicePixelRatio || 1, mobileQuery.matches ? 1.5 : 2);
    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    canvas.style.width = `${state.width}px`;
    canvas.style.height = `${state.height}px`;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    buildScene();
  }

  function buildScene() {
    stars.length = 0;
    seaPoints.length = 0;
    caustics.length = 0;

    const starCount = mobileQuery.matches ? 45 : 85;
    for (let i = 0; i < starCount; i += 1) {
      stars.push({
        x: seededRandom(i + 31),
        y: seededRandom(i + 97) * 0.53 + 0.035,
        size: 0.35 + seededRandom(i + 211) * 1.1,
        alpha: 0.05 + seededRandom(i + 441) * 0.24,
        phase: seededRandom(i + 707) * TAU,
      });
    }

    const cols = mobileQuery.matches ? 122 : Math.min(232, Math.floor(state.width / 6.6));
    const rows = mobileQuery.matches ? 46 : Math.min(72, Math.floor(state.height / 9.2));

    for (let row = 0; row < rows; row += 1) {
      const depth = row / Math.max(rows - 1, 1);
      const easedDepth = Math.pow(depth, 1.55);
      const jitterScale = lerp(0.003, 0.006, depth);

      for (let col = 0; col < cols; col += 1) {
        const id = row * cols + col;
        const x = col / Math.max(cols - 1, 1);
        seaPoints.push({
          x: x + (seededRandom(id + 103) - 0.5) * jitterScale,
          depth,
          easedDepth,
          phase: seededRandom(id + 210) * TAU,
          phase2: seededRandom(id + 712) * TAU,
          random: seededRandom(id + 992),
          size: lerp(0.38, 1.42, easedDepth) * (0.58 + seededRandom(id + 431) * 0.62),
        });
      }
    }

    for (let i = 0; i < 26; i += 1) {
      caustics.push({
        x: seededRandom(i + 133),
        y: seededRandom(i + 514),
        length: 0.03 + seededRandom(i + 611) * 0.09,
        speed: 0.008 + seededRandom(i + 788) * 0.012,
        phase: seededRandom(i + 901) * TAU,
      });
    }
  }

  function showToast(message, duration = 2600) {
    clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.add("is-visible");
    toastTimer = setTimeout(() => ui.toast.classList.remove("is-visible"), duration);
  }

  function setSignal(mode, text) {
    if (ui.signal) ui.signal.dataset.state = mode;
    if (ui.signalText) ui.signalText.textContent = text;
  }

  function ensureAudioGraph() {
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        showToast("当前浏览器不支持 Web Audio API");
        return false;
      }

      audioContext = new AudioContextClass();
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.62;
      frequencyData = new Uint8Array(analyser.frequencyBinCount);
      previousFrequencyData = new Uint8Array(analyser.frequencyBinCount);
    }

    if (audioContext.state === "suspended") {
      audioContext.resume();
    }
    return true;
  }

  function connectAudioElement() {
    if (!ensureAudioGraph()) return false;
    if (!mediaSource) {
      mediaSource = audioContext.createMediaElementSource(ui.audio);
      mediaSource.connect(analyser);
      analyser.connect(audioContext.destination);
    }
    return true;
  }

  async function startMicrophone() {
    if (!ensureAudioGraph()) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast("麦克风需要通过 localhost 或 HTTPS 打开页面");
      return;
    }

    try {
      if (state.micStream) {
        stopMicrophone();
        state.sourceMode = "demo";
        ui.trackName.textContent = "深海呼吸 · 自动演示";
        setSignal("demo", "自动潮汐");
        showToast("已关闭麦克风，返回自动潮汐");
        return;
      }

      ui.audio.pause();
      state.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      micSource = audioContext.createMediaStreamSource(state.micStream);
      micSource.connect(analyser);
      state.sourceMode = "mic";
      state.running = true;
      ui.playButton.classList.add("is-playing");
      ui.trackName.textContent = "现场声音 · 麦克风输入";
      setSignal("mic", "实时音频");
      showToast("麦克风已接入：低频控制海浪，鼓点触发心跳");
    } catch (error) {
      console.warn("Microphone unavailable:", error);
      showToast("无法使用麦克风，请检查浏览器权限或改用本地服务器");
    }
  }

  function stopMicrophone() {
    micSource?.disconnect();
    micSource = null;
    state.micStream?.getTracks().forEach((track) => track.stop());
    state.micStream = null;
  }

  function analyzeAudio(time) {
    let currentFlux = 0;
    const hasLiveAudio =
      (state.sourceMode === "file" || state.sourceMode === "mic") && analyser;

    if (hasLiveAudio) {
      analyser.getByteFrequencyData(frequencyData);

      const nyquist = audioContext.sampleRate / 2;
      const hzPerBin = nyquist / frequencyData.length;
      const averageBand = (minHz, maxHz) => {
        const start = Math.max(0, Math.floor(minHz / hzPerBin));
        const end = Math.min(frequencyData.length - 1, Math.ceil(maxHz / hzPerBin));
        let total = 0;
        for (let i = start; i <= end; i += 1) total += frequencyData[i];
        return total / Math.max(1, end - start + 1) / 255;
      };

      const fluxEnd = Math.min(
        frequencyData.length - 1,
        Math.ceil(1400 / hzPerBin),
      );
      for (let i = 1; i <= fluxEnd; i += 1) {
        const rise = (frequencyData[i] - previousFrequencyData[i]) / 255;
        if (rise > 0) currentFlux += rise;
      }
      currentFlux /= Math.max(1, fluxEnd);
      previousFrequencyData.set(frequencyData);

      state.bass = averageBand(28, 150);
      state.energy = averageBand(150, 1800);
      state.treble = averageBand(1800, 8200);
      state.demoKick = 0;
    } else {
      const breath = Math.sin(time * 0.56) * 0.5 + 0.5;
      const slow = Math.sin(time * 0.19 + 1.2) * 0.5 + 0.5;
      const demoBeat = Math.pow(Math.max(0, Math.sin(time * 2.55)), 12);
      state.demoKick = demoBeat;
      state.bass = 0.2 + breath * 0.15 + demoBeat * 0.29;
      state.energy = 0.12 + slow * 0.11 + demoBeat * 0.18;
      state.treble = 0.08 + Math.sin(time * 1.1) * 0.03;
      currentFlux = demoBeat * 0.12;
    }

    const previousBass = state.smoothBass;
    const rawBassRise = Math.max(0, state.bass - state.previousBassRaw);
    const rawEnergyRise = Math.max(0, state.energy - state.previousEnergyRaw);
    state.previousBassRaw = state.bass;
    state.previousEnergyRaw = state.energy;
    state.spectralFlux = currentFlux * 0.72 + rawBassRise * 0.2 + rawEnergyRise * 0.08;
    state.fluxAverage = lerp(state.fluxAverage, state.spectralFlux, 0.035);
    state.smoothBass = lerp(
      state.smoothBass,
      state.bass,
      state.bass > state.smoothBass ? 0.23 : 0.075,
    );
    state.smoothEnergy = lerp(state.smoothEnergy, state.energy, 0.1);
    state.beatAverage = lerp(state.beatAverage, state.bass, 0.018);

    const levelThreshold = lerp(1.52, 1.08, state.sensitivity);
    const fluxThreshold = lerp(2.3, 1.22, state.sensitivity);
    const bassJump = state.bass - previousBass;
    const onsetBeat =
      state.spectralFlux > Math.max(0.008, state.fluxAverage * fluxThreshold) &&
      (state.bass > 0.075 || state.energy > 0.08);
    const levelBeat =
      state.bass > Math.max(0.13, state.beatAverage * levelThreshold) &&
      bassJump > lerp(0.105, 0.025, state.sensitivity);
    const rhythmicEnergy = state.bass * 0.72 + state.energy * 0.28;
    const fallbackInterval =
      lerp(1.35, 0.78, state.sensitivity) - clamp(rhythmicEnergy * 0.22, 0, 0.12);
    const sustainedBeat =
      hasLiveAudio &&
      rhythmicEnergy > 0.11 &&
      state.elapsed - state.lastBeatAt > fallbackInterval;
    const isDemoBeat = state.sourceMode === "demo" && state.demoKick > 0.82;
    const minGap = lerp(0.42, 0.22, state.sensitivity);

    if (
      (onsetBeat || levelBeat || sustainedBeat || isDemoBeat) &&
      state.elapsed - state.lastBeatAt > minGap &&
      (state.sourceMode !== "demo" || state.elapsed > 0.8)
    ) {
      state.lastBeatAt = state.elapsed;
      const fluxBoost = clamp(state.spectralFlux * 3.2, 0, 0.32);
      triggerBeatBloom(
        clamp(0.76 + state.bass * 0.82 + state.energy * 0.24 + fluxBoost),
      );
    }
  }

  function spawnWave(strength = 0.75, beatDriven = false) {
    waveFronts.push({
      x: -0.08,
      speed: lerp(0.14, 0.2, strength),
      width: lerp(0.042, 0.027, strength),
      amplitude: strength,
      age: 0,
      impactDone: false,
      beatDriven,
    });
  }

  function triggerBeatBloom(strength = 1) {
    const clusterSeed = (state.beatCount + 1) * 409 + Math.floor(state.elapsed * 53);
    const extraByEnergy = Math.floor(clamp(state.smoothEnergy * 3.2, 0, 3));
    const count = Math.min(6, 3 + extraByEnergy);
    const goldenStep = 0.38196601125;
    const offsetJitter = (seededRandom(clusterSeed + 29) - 0.5) * 0.16;
    const baseOffset = (state.lastBloomOffset + goldenStep + offsetJitter + 1) % 1;
    state.lastBloomOffset = baseOffset;
    const impacts = [];
    state.beatPulse = Math.max(state.beatPulse, 1.2);

    for (let i = 0; i < count; i += 1) {
      const spacing = i / count;
      const spreadJitter = (seededRandom(clusterSeed + i * 83) - 0.5) * 0.11;
      const normalizedX = (baseOffset + spacing + spreadJitter + 1) % 1;
      const x = 0.075 + normalizedX * 0.85;
      const depth = 0.16 + seededRandom(clusterSeed + i * 137 + 71) * 0.67;
      const y = 0.555 + Math.pow(depth, 1.16) * 0.255;
      const scale = i === 0
        ? lerp(0.96, 1.12, seededRandom(clusterSeed + 311))
        : lerp(0.66, 0.96, seededRandom(clusterSeed + i * 193));
      impacts.push({ x, y, depth, strength: strength * scale });
    }

    state.fieldCenters = impacts.slice(0, 3).map(({ x, depth }) => ({ x, depth }));
    impacts.forEach((impact, index) => {
      triggerImpact(impact.x, impact.y, impact.strength, true, index === 0);
    });
  }

  function triggerImpact(xNorm = shore.x, yNorm = shore.y, strength = 1, beatDriven = false, registerBeat = true) {
    const intensity = state.intensity;
    const beatBoost = beatDriven ? 1.16 : 1;
    const power = clamp(strength * intensity * beatBoost, 0.35, 1.55);
    const x = xNorm * state.width;
    const y = yNorm * state.height;
    state.impactX = xNorm;
    state.impactY = yNorm;
    state.impactSerial += 1;
    const impactSeed = state.impactSerial * 977;

    rings.push(
      { x, y, radius: 0, speed: 162 + power * 62, life: 1, maxLife: 1.35, power, delay: 0, core: true },
      { x, y, radius: 0, speed: 126 + power * 48, life: 1, maxLife: 1.7, power: power * 0.72, delay: 0.11 },
      { x, y, radius: 0, speed: 96 + power * 38, life: 1, maxLife: 2, power: power * 0.48, delay: 0.25 },
    );

    const splashCount = Math.round(lerp(105, beatDriven ? 270 : 215, clamp(power / 1.4)));
    for (let i = 0; i < splashCount; i += 1) {
      const angle = lerp(-Math.PI * 0.91, -Math.PI * 0.09, seededRandom(i + impactSeed + 211));
      const fineSpray = seededRandom(i + impactSeed + 1511) > 0.68;
      const speed = lerp(fineSpray ? 95 : 48, fineSpray ? 285 : 235, seededRandom(i + impactSeed + 419)) * power;
      const sideBias = (seededRandom(i + impactSeed + 617) - 0.5) * 0.45;
      splashes.push({
        x: x + (seededRandom(i + 82) - 0.5) * (fineSpray ? 46 : 30),
        y: y + (seededRandom(i + 191) - 0.5) * 13,
        vx: Math.cos(angle) * speed + sideBias * speed,
        vy: Math.sin(angle) * speed * lerp(0.78, 1.36, seededRandom(i + 307)),
        gravity: lerp(fineSpray ? 225 : 180, fineSpray ? 330 : 285, seededRandom(i + 772)),
        drag: lerp(0.968, 0.988, seededRandom(i + 911)),
        life: lerp(fineSpray ? 0.46 : 0.7, fineSpray ? 1.25 : 1.7, seededRandom(i + 1031)),
        maxLife: 1,
        size: lerp(fineSpray ? 0.35 : 0.65, fineSpray ? 1.2 : 2.7, seededRandom(i + 1211)) * Math.min(1.22, power),
        pearl: seededRandom(i + 1401) > 0.55,
        fineSpray,
      });
    }

    const foamCount = Math.round(54 + power * 72);
    for (let i = 0; i < foamCount; i += 1) {
      foam.push({
        x: x + (seededRandom(i + 1501 + impactSeed) - 0.5) * 126,
        y: y + (seededRandom(i + 1701 + impactSeed) - 0.5) * 24,
        vx: (seededRandom(i + 1811) - 0.5) * 42,
        vy: lerp(-8, 6, seededRandom(i + 1901)),
        life: lerp(0.6, 1.45, seededRandom(i + 2003)),
        size: lerp(0.65, 2.55, seededRandom(i + 2111)),
      });
    }

    state.flash = Math.max(state.flash, 0.17 + power * 0.15);
    state.impactGlow = Math.max(state.impactGlow, power);
    state.beatPulse = Math.max(state.beatPulse, beatDriven ? 1.2 : 0.82);

    if (registerBeat) {
      state.beatCount += 1;
      ui.heartValue.textContent = String(state.beatCount).padStart(2, "0");
      ui.heartGlyph.classList.remove("is-beating");
      void ui.heartGlyph.offsetWidth;
      ui.heartGlyph.classList.add("is-beating");
      setTimeout(() => ui.heartGlyph.classList.remove("is-beating"), 650);
    }

    if (beatDriven && registerBeat && state.beatCount % 2 === 0) {
      spawnWave(clamp(0.64 + state.bass * 0.62), true);
    }

    if (splashes.length > 2800) splashes.splice(0, splashes.length - 2800);
    if (foam.length > 1400) foam.splice(0, foam.length - 1400);
    if (rings.length > 42) rings.splice(0, rings.length - 42);
  }

  function update(dt) {
    state.elapsed += dt;
    state.flash = Math.max(0, state.flash - dt * 0.72);
    state.impactGlow = Math.max(0, state.impactGlow - dt * 1.25);
    state.beatPulse = Math.max(0, state.beatPulse - dt * 2.35);
    state.colorPhase += dt * (0.11 + state.smoothEnergy * 0.24 + state.beatPulse * 0.09);
    analyzeAudio(state.elapsed);

    if (state.elapsed >= state.nextNaturalWave) {
      spawnWave(clamp(0.5 + state.smoothBass * 0.85));
      const musicVariation = state.sourceMode === "demo" ? 0.35 : 0.55 - state.smoothBass * 0.25;
      state.nextNaturalWave = state.elapsed + 2.25 + Math.random() * musicVariation;
    }

    for (let i = waveFronts.length - 1; i >= 0; i -= 1) {
      const wave = waveFronts[i];
      wave.age += dt;
      wave.x += wave.speed * dt * (0.92 + state.smoothBass * 0.55);
      if (!wave.impactDone && wave.x >= shore.x) {
        wave.impactDone = true;
      }
      if (wave.x > 1.15) waveFronts.splice(i, 1);
    }

    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const ring = rings[i];
      if (ring.delay > 0) {
        ring.delay -= dt;
        continue;
      }
      ring.radius += ring.speed * dt;
      ring.life -= dt / ring.maxLife;
      if (ring.life <= 0) rings.splice(i, 1);
    }

    for (let i = splashes.length - 1; i >= 0; i -= 1) {
      const particle = splashes[i];
      particle.vx *= Math.pow(particle.drag, dt * 60);
      particle.vy += particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.life -= dt / lerp(0.8, 1.6, particle.size / 2.4);
      if (particle.life <= 0 || particle.y > state.height * 0.92) splashes.splice(i, 1);
    }

    for (let i = foam.length - 1; i >= 0; i -= 1) {
      const mote = foam[i];
      mote.x += mote.vx * dt;
      mote.y += mote.vy * dt;
      mote.vx *= Math.pow(0.982, dt * 60);
      mote.life -= dt * 0.75;
      if (mote.life <= 0) foam.splice(i, 1);
    }

    updateUi();
  }

  function updateUi() {
    const bassPercent = Math.round(clamp(state.smoothBass) * 100);
    const energyPercent = Math.round(clamp(state.smoothEnergy) * 100);
    ui.bassValue.textContent = bassPercent;
    ui.energyValue.textContent = energyPercent;
    ui.bassMeter.style.width = `${Math.max(3, bassPercent)}%`;
    ui.energyMeter.style.width = `${Math.max(3, energyPercent)}%`;

    if (state.sourceMode === "file" && Number.isFinite(ui.audio.duration)) {
      const progress = clamp(ui.audio.currentTime / ui.audio.duration);
      ui.trackProgress.style.width = `${progress * 100}%`;
    } else {
      ui.trackProgress.style.width = `${(state.elapsed * 2.2) % 100}%`;
    }
  }

  function drawSky(time) {
    const width = state.width;
    const height = state.height;
    const horizonY = height * 0.545;
    const hueShift = Math.sin(state.colorPhase * 0.72) * 7 + state.smoothEnergy * 8;
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, `hsl(${207 + hueShift * 0.25}, 62%, 4%)`);
    gradient.addColorStop(0.32, `hsl(${201 + hueShift * 0.35}, 66%, 6%)`);
    gradient.addColorStop(0.49, `hsl(${196 + hueShift * 0.48}, 67%, 8%)`);
    gradient.addColorStop(0.61, `hsl(${190 + hueShift * 0.62}, 68%, 10%)`);
    gradient.addColorStop(0.78, `hsl(${190 + hueShift * 0.55}, 72%, 9%)`);
    gradient.addColorStop(1, `hsl(${202 + hueShift * 0.28}, 72%, 5%)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    const halo = ctx.createRadialGradient(
      width * 0.66,
      horizonY,
      0,
      width * 0.66,
      horizonY,
      width * 0.48,
    );
    halo.addColorStop(0, `rgba(75, 214, 198, ${0.045 + state.smoothBass * 0.045 + state.beatPulse * 0.012})`);
    halo.addColorStop(0.34, `rgba(24, 120, 123, ${0.024 + state.smoothEnergy * 0.025})`);
    halo.addColorStop(0.72, "rgba(8, 48, 59, 0.012)");
    halo.addColorStop(1, "rgba(1, 9, 14, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(0, horizonY - height * 0.34, width, height * 0.68);

    ctx.save();
    for (const star of stars) {
      const twinkle = 0.6 + Math.sin(time * 0.7 + star.phase) * 0.4;
      const horizonFade = 1 - smoothstep(0.42, 0.56, star.y);
      ctx.globalAlpha = star.alpha * twinkle * horizonFade;
      ctx.fillStyle = star.random > 0.8 ? "#cffff6" : "#73afa9";
      ctx.beginPath();
      ctx.arc(star.x * width, star.y * height, star.size, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawDistantMist(time) {
    const width = state.width;
    const height = state.height;
    const horizonY = height * 0.548;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.filter = "blur(5px)";

    for (let layer = 0; layer < 3; layer += 1) {
      ctx.beginPath();
      const offset = time * (3.5 + layer * 1.2);
      for (let x = -60; x <= width + 60; x += 18) {
        const y =
          horizonY +
          Math.sin(x * 0.012 + offset * 0.02 + layer) * (3 + layer * 2) +
          layer * 8;
        if (x === -60) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(73, 176, 166, ${0.018 - layer * 0.003})`;
      ctx.lineWidth = 7 + layer * 3;
      ctx.stroke();
    }
    ctx.restore();
  }

  function getSeaPoint(point, time) {
    const horizon =
      state.height * 0.535 +
      Math.sin(point.x * 7.5 + time * 0.16) * 7 +
      Math.sin(point.x * 19 - time * 0.09) * 2.5;
    const seaBottom = state.height * 1.035;
    const rawBaseY = lerp(horizon, seaBottom, point.easedDepth);
    const perspective = lerp(0.16, 1, point.easedDepth);
    const beatLife = clamp(state.beatPulse / 1.2);
    const fieldPhase = 1 - beatLife;
    const rhythmField = Math.sin(fieldPhase * TAU) * beatLife;
    const clusterIndex = Math.min(2, Math.floor(point.random * 3));
    const cluster = state.fieldCenters[clusterIndex] || state.fieldCenters[0];
    const clusterX = cluster.x;
    const clusterDepth = cluster.depth;
    const clusterY = lerp(state.height * 0.525, seaBottom, Math.pow(clusterDepth, 1.55));
    const fieldStrength = rhythmField * lerp(0.09, 0.34, perspective) * state.intensity;
    let screenX = clamp(point.x + (clusterX - point.x) * fieldStrength, -0.04, 1.04) * state.width;
    const baseY = rawBaseY + (clusterY - rawBaseY) * fieldStrength * 0.52;
    screenX += Math.sin(point.phase + time * (1.2 + state.treble * 2.4)) * state.smoothEnergy * perspective * 1.8;
    const musicSpeed = 0.58 + state.smoothEnergy * 0.88 + state.beatPulse * 0.16;
    const bassLift =
      (state.smoothBass * 1.25 + state.beatPulse * 0.34) *
      lerp(2.5, 20, point.easedDepth) *
      state.intensity;

    let displacement =
      Math.sin(point.x * 18 + time * musicSpeed + point.phase) * (1.5 + 5.7 * perspective) +
      Math.sin(point.x * 39 - time * (0.4 + state.smoothEnergy * 0.82) + point.phase2) * (0.8 + 3.1 * perspective) +
      Math.sin(point.x * 8 + point.depth * 10 + time * 0.28) * (1 + bassLift) +
      Math.sin(point.depth * 17 - time * (1.15 + state.smoothBass * 1.8) + point.x * 5) *
        state.beatPulse *
        perspective *
        7.5;

    let crest = 0;
    for (const wave of waveFronts) {
      const distance = point.x - wave.x;
      const sigma = wave.width * lerp(0.7, 1.3, point.depth);
      const envelope = Math.exp(-(distance * distance) / (2 * sigma * sigma));
      const depthShape = smoothstep(0.08, 0.76, point.depth) * (1 - smoothstep(0.86, 1, point.depth));
      const waveHeight =
        envelope *
        depthShape *
        wave.amplitude *
        state.intensity *
        lerp(5, 43, point.easedDepth);
      displacement -= waveHeight;
      crest = Math.max(crest, envelope * depthShape * wave.amplitude);
    }

    let ringMotion = 0;
    for (const ring of rings) {
      if (ring.delay > 0) continue;
      const dx = screenX - ring.x;
      const dy = (baseY - ring.y) * 2.3;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const band = Math.exp(-Math.abs(distance - ring.radius) * 0.055);
      ringMotion += Math.sin(distance * 0.12 - time * 7.8) * band * ring.life * ring.power * 8.5;
    }

    return {
      x: screenX,
      y: baseY + displacement + ringMotion,
      crest,
      perspective,
      motion: clamp(Math.abs(displacement + ringMotion) / 28),
      rhythm: rhythmField,
    };
  }

  function drawSeaColorWash(time) {
    const hueShift = Math.sin(state.colorPhase) * 12 + state.smoothEnergy * 14;
    const vertical = ctx.createLinearGradient(0, 0, 0, state.height);
    vertical.addColorStop(0, `hsla(${202 + hueShift * 0.3}, 66%, 8%, 0)`);
    vertical.addColorStop(0.28, `hsla(${198 + hueShift * 0.48}, 70%, 12%, 0.006)`);
    vertical.addColorStop(0.44, `hsla(${193 + hueShift * 0.66}, 72%, 17%, ${0.018 + state.smoothBass * 0.012})`);
    vertical.addColorStop(0.58, `hsla(${188 + hueShift * 0.72}, 75%, 21%, ${0.05 + state.smoothBass * 0.032})`);
    vertical.addColorStop(0.76, `hsla(${184 + hueShift * 0.52}, 78%, 24%, ${0.1 + state.smoothBass * 0.065})`);
    vertical.addColorStop(1, `hsla(${202 + hueShift * 0.34}, 76%, 12%, 0.2)`);
    ctx.fillStyle = vertical;
    ctx.fillRect(0, 0, state.width, state.height);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const lateral = ctx.createLinearGradient(0, 0, state.width, 0);
    lateral.addColorStop(0, "rgba(20, 102, 146, 0.012)");
    lateral.addColorStop(0.45 + Math.sin(time * 0.11) * 0.1, `rgba(44, 207, 189, ${0.026 + state.smoothEnergy * 0.07})`);
    lateral.addColorStop(1, "rgba(35, 126, 177, 0.016)");
    ctx.fillStyle = lateral;
    ctx.fillRect(0, 0, state.width, state.height);
    ctx.restore();
  }

  function drawSea(time) {
    drawSeaColorWash(time);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";

    for (const point of seaPoints) {
      const pos = getSeaPoint(point, time);
      if (pos.y < 0 || pos.y > state.height + 5) continue;

      const horizonFade = smoothstep(0.015, 0.18, point.depth);
      const depthAlpha = lerp(0.04, 0.68, point.easedDepth) * horizonFade;
      const specularBand =
        Math.sin(point.x * 51 - time * (1.05 + state.smoothEnergy * 1.8) + point.phase * 0.45) +
        Math.sin(point.depth * 38 + time * 0.72 + point.phase2) * 0.58;
      const shimmer =
        Math.pow(Math.max(0, specularBand / 1.58), 12) *
        (0.48 + state.smoothEnergy * 1.7 + state.beatPulse * 0.6);
      const crestLight = pos.crest * lerp(0.18, 0.95, point.easedDepth);
      const colorWave =
        Math.sin(point.x * 5.4 + point.depth * 2.7 - state.colorPhase * 2.2 + pos.rhythm * 2.4) * 0.5 + 0.5;
      const musicTint = clamp(
        state.smoothBass * 0.5 + state.smoothEnergy * 0.7 + pos.motion * 0.35 + Math.abs(pos.rhythm) * 0.35,
      );
      const alpha = clamp(
        depthAlpha * (0.45 + point.random * 0.55) +
          shimmer * 0.36 +
          crestLight * 0.46 +
          state.beatPulse * point.easedDepth * 0.035 +
          Math.abs(pos.rhythm) * point.easedDepth * 0.055,
      );
      const red = Math.round(lerp(19 + colorWave * 17, 174, crestLight + shimmer * 0.32));
      const green = Math.round(lerp(110 + colorWave * 62 + musicTint * 20, 244, crestLight + shimmer * 0.32));
      const blue = Math.round(lerp(145 + colorWave * 37 + musicTint * 16, 235, crestLight + shimmer * 0.32));

      ctx.globalAlpha = alpha;
      ctx.fillStyle = `rgb(${red}, ${green}, ${blue})`;
      ctx.beginPath();
      const size = point.size * (1 + crestLight * 0.8 + shimmer * 0.45);
      ctx.arc(pos.x, pos.y, size, 0, TAU);
      ctx.fill();
    }

    ctx.restore();
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";
    for (const point of seaPoints) {
      if (point.random < 0.62 || point.depth < 0.12) continue;
      const sparkleBand =
        Math.sin(point.x * 55 - time * (1.35 + state.smoothEnergy * 1.9) + point.phase) +
        Math.sin(point.depth * 43 + time * 0.65 + point.phase2) * 0.62;
      const sparkle = Math.pow(Math.max(0, sparkleBand / 1.6), 16) *
        (0.72 + state.smoothEnergy * 2 + state.beatPulse * 0.8);
      if (sparkle < 0.075) continue;
      const pos = getSeaPoint(point, time);
      const width = lerp(2, 11, point.easedDepth) * (0.7 + sparkle);
      ctx.globalAlpha = clamp(sparkle * lerp(0.22, 0.8, point.easedDepth));
      ctx.strokeStyle = sparkle > 0.48 ? "#eafffa" : "#6debd8";
      ctx.lineWidth = lerp(0.35, 1.15, point.easedDepth);
      ctx.beginPath();
      ctx.moveTo(pos.x - width * 0.5, pos.y);
      ctx.lineTo(pos.x + width * 0.5, pos.y + Math.sin(point.phase) * 0.55);
      ctx.stroke();
    }
    ctx.restore();
    drawWaveCrests(time);
    drawCaustics(time);
  }

  function drawWaveCrests(time) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    for (const wave of waveFronts) {
      if (wave.x < -0.03 || wave.x > 1.02) continue;
      const x = wave.x * state.width;
      const lifeAtShore = 1 - smoothstep(shore.x, 1.02, wave.x);
      const alpha = wave.amplitude * lifeAtShore;
      const gradient = ctx.createLinearGradient(x, 0, x + 45, 0);
      gradient.addColorStop(0, "rgba(151, 255, 239, 0)");
      gradient.addColorStop(0.48, `rgba(147, 255, 239, ${alpha * 0.2})`);
      gradient.addColorStop(0.58, `rgba(214, 255, 248, ${alpha * 0.44})`);
      gradient.addColorStop(1, "rgba(62, 187, 177, 0)");

      ctx.strokeStyle = gradient;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let depth = 0.08; depth <= 0.93; depth += 0.025) {
        const easedDepth = Math.pow(depth, 1.55);
        const y =
          lerp(state.height * 0.552, state.height * 1.035, easedDepth) +
          Math.sin(depth * 32 + time * 1.5) * lerp(0.5, 3.5, depth);
        const curveX = x - Math.pow(depth, 1.7) * state.width * 0.027;
        if (depth === 0.08) ctx.moveTo(curveX, y);
        else ctx.lineTo(curveX, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCaustics(time) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.lineCap = "round";

    for (const ray of caustics) {
      const x = ((ray.x + time * ray.speed) % 1.05) * state.width;
      const depth = ray.y;
      const y = lerp(state.height * 0.59, state.height * 0.98, Math.pow(depth, 1.35));
      const alpha =
        (0.026 + state.smoothEnergy * 0.085 + state.beatPulse * 0.025) *
        (0.48 + Math.sin(time * (0.9 + state.smoothEnergy) + ray.phase) * 0.46);
      const length = ray.length * state.width * lerp(0.45, 1.12, depth);
      ctx.strokeStyle = `rgba(111, 239, 222, ${Math.max(0, alpha)})`;
      ctx.lineWidth = lerp(0.45, 1.35, depth);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + length, y + 2);
      ctx.stroke();
      if (depth > 0.48) {
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(x + length * 0.18, y + 4);
        ctx.lineTo(x + length * 0.72, y + 5);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  function drawRings() {
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    for (const ring of rings) {
      if (ring.delay > 0) continue;
      const alpha = Math.pow(clamp(ring.life), 1.3) * ring.power;
      const squash = lerp(0.12, 0.28, clamp(ring.radius / 260));

      ctx.save();
      ctx.translate(ring.x, ring.y);
      ctx.scale(1, squash);

      const glow = ctx.createRadialGradient(0, 0, ring.radius * 0.88, 0, 0, ring.radius * 1.08);
      glow.addColorStop(0, "rgba(77, 215, 200, 0)");
      glow.addColorStop(0.72, `rgba(85, 236, 216, ${alpha * 0.05})`);
      glow.addColorStop(0.92, `rgba(172, 255, 242, ${alpha * 0.42})`);
      glow.addColorStop(1, "rgba(101, 233, 215, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, ring.radius * 1.08, 0, TAU);
      ctx.fill();

      ctx.strokeStyle = `rgba(185, 255, 245, ${alpha * 0.52})`;
      ctx.lineWidth = lerp(0.35, 1.5, ring.life) / squash;
      ctx.beginPath();
      ctx.arc(0, 0, ring.radius, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawSplash() {
    ctx.save();
    ctx.globalCompositeOperation = "screen";

    for (const mote of foam) {
      const alpha = clamp(mote.life) * 0.42;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#83e9da";
      ctx.beginPath();
      ctx.arc(mote.x, mote.y, mote.size, 0, TAU);
      ctx.fill();
    }

    ctx.lineCap = "round";
    for (const particle of splashes) {
      const life = clamp(particle.life);
      const fadeIn = smoothstep(0, 0.1, 1 - life);
      const alpha = life * fadeIn;
      const speed = Math.sqrt(particle.vx * particle.vx + particle.vy * particle.vy);
      ctx.globalAlpha = alpha * (particle.pearl ? 0.96 : particle.fineSpray ? 0.52 : 0.76);
      ctx.fillStyle = particle.pearl ? "#effffb" : particle.fineSpray ? "#8be9dc" : "#72e5d4";

      if (speed > 125 && life > 0.28) {
        const trail = Math.min(13, speed * 0.032) * (particle.fineSpray ? 0.75 : 1);
        ctx.strokeStyle = particle.pearl ? "#dffff8" : "#67d9cc";
        ctx.lineWidth = Math.max(0.35, particle.size * 0.48);
        ctx.beginPath();
        ctx.moveTo(particle.x, particle.y);
        ctx.lineTo(
          particle.x - (particle.vx / Math.max(speed, 1)) * trail,
          particle.y - (particle.vy / Math.max(speed, 1)) * trail,
        );
        ctx.stroke();
      }

      if (particle.size > 1.4 && !particle.fineSpray) {
        ctx.shadowColor = particle.pearl ? "#effffb" : "#65e6d2";
        ctx.shadowBlur = particle.size * 4.5;
      } else {
        ctx.shadowBlur = 0;
      }

      ctx.beginPath();
      ctx.ellipse(
        particle.x,
        particle.y,
        particle.size,
        particle.size * lerp(0.8, 1.72, clamp(Math.abs(particle.vy) / 230)),
        0,
        0,
        TAU,
      );
      ctx.fill();
    }

    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  function drawImpactCore() {
    const activeCores = rings.filter(
      (ring) => ring.core && ring.delay <= 0 && ring.life > 0.08 && ring.radius < 135,
    );
    if (activeCores.length === 0) return;

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (const core of activeCores) {
      const edgeFade = 1 - smoothstep(72, 135, core.radius);
      const intensity = clamp(core.power * core.life * edgeFade);
      const radius = 24 + core.radius * 0.62 + core.power * 20;
      const glow = ctx.createRadialGradient(core.x, core.y, 0, core.x, core.y, radius);
      glow.addColorStop(0, `rgba(240, 255, 252, ${intensity * 0.62})`);
      glow.addColorStop(0.14, `rgba(191, 255, 245, ${intensity * 0.34})`);
      glow.addColorStop(0.5, `rgba(75, 226, 207, ${intensity * 0.085})`);
      glow.addColorStop(1, "rgba(46, 189, 178, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(core.x - radius, core.y - radius, radius * 2, radius * 2);
    }
    ctx.restore();
  }

  function drawFlash() {
    if (state.flash <= 0.001) return;
    const gradient = ctx.createRadialGradient(
      state.impactX * state.width,
      state.impactY * state.height,
      0,
      state.impactX * state.width,
      state.impactY * state.height,
      state.width * 0.48,
    );
    gradient.addColorStop(0, `rgba(205, 255, 246, ${state.flash * 0.44})`);
    gradient.addColorStop(0.2, `rgba(82, 223, 205, ${state.flash * 0.15})`);
    gradient.addColorStop(1, "rgba(15, 79, 84, 0)");
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, state.width, state.height);
    ctx.restore();
  }

  function draw() {
    drawSky(state.elapsed);
    drawDistantMist(state.elapsed);
    drawSea(state.elapsed);
    drawRings();
    drawSplash();
    drawImpactCore();
    drawFlash();
  }

  function loop(now) {
    const dt = Math.min(0.034, Math.max(0.001, (now - state.lastTime) / 1000));
    state.lastTime = now;

    if (state.running) update(reduceMotion ? Math.min(dt, 0.016) : dt);
    draw();
    animationFrame = requestAnimationFrame(loop);
  }

  function setRunning(next) {
    state.running = next;
    ui.playButton.classList.toggle("is-playing", next);
    ui.hero.classList.toggle("is-quiet", !next);

    if (state.sourceMode === "file") {
      if (next) {
        ensureAudioGraph();
        ui.audio.play().catch(() => showToast("点击播放按钮开始音乐"));
      } else {
        ui.audio.pause();
      }
    }

    setSignal(next ? state.sourceMode : "paused", next ? sourceLabel() : "潮汐暂停");
  }

  function sourceLabel() {
    if (state.sourceMode === "file") return "音乐分析中";
    if (state.sourceMode === "mic") return "实时音频";
    return "自动潮汐";
  }

  function handleCanvasPointer(event) {
    const rect = canvas.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width, 0.08, 0.92);
    const y = clamp((event.clientY - rect.top) / rect.height, 0.56, 0.86);
    triggerImpact(x, y, 0.95 + state.smoothBass * 0.35);
    ui.canvasHint.classList.add("is-hidden");
    state.userInteracted = true;
  }

  ui.audioFile.addEventListener("change", async (event) => {
    const [file] = event.target.files;
    if (!file) return;

    stopMicrophone();
    if (!connectAudioElement()) return;

    if (ui.audio.src.startsWith("blob:")) URL.revokeObjectURL(ui.audio.src);
    ui.audio.src = URL.createObjectURL(file);
    ui.trackName.textContent = file.name.replace(/\.[^/.]+$/, "");
    state.sourceMode = "file";
    state.running = true;
    ui.playButton.classList.add("is-playing");
    setSignal("file", "音乐分析中");

    try {
      await ui.audio.play();
      showToast("音乐已载入：低频和鼓点正在驱动海浪");
      spawnWave(0.9, true);
    } catch {
      showToast("音乐已载入，点击圆形播放按钮开始");
      setRunning(false);
    }
  });

  ui.audio.addEventListener("ended", () => {
    setRunning(false);
    ui.trackProgress.style.width = "100%";
    showToast("音乐播放结束");
  });

  ui.audio.addEventListener("error", () => {
    showToast("无法读取该音频，请尝试 MP3、WAV 或 M4A");
  });

  ui.playButton.addEventListener("click", () => {
    state.userInteracted = true;
    setRunning(!state.running);
  });

  ui.pulseButton.addEventListener("click", () => {
    triggerBeatBloom(1.18);
    ui.canvasHint.classList.add("is-hidden");
  });

  ui.micButton.addEventListener("click", startMicrophone);
  canvas.addEventListener("pointerdown", handleCanvasPointer);

  ui.intensity.addEventListener("input", () => {
    state.intensity = Number(ui.intensity.value) / 100;
    ui.intensityOutput.value = `${ui.intensity.value}%`;
  });

  ui.sensitivity.addEventListener("input", () => {
    state.sensitivity = Number(ui.sensitivity.value) / 100;
    ui.sensitivityOutput.value = `${ui.sensitivity.value}%`;
  });

  addEventListener("keydown", (event) => {
    if (event.code === "Space" && event.target === document.body) {
      event.preventDefault();
      setRunning(!state.running);
    }
    if (event.key.toLowerCase() === "h") {
      triggerBeatBloom(1.15);
    }
  });

  addEventListener("resize", resize);
  addEventListener("beforeunload", () => {
    cancelAnimationFrame(animationFrame);
    stopMicrophone();
    if (ui.audio.src.startsWith("blob:")) URL.revokeObjectURL(ui.audio.src);
  });

  resize();
  setRunning(true);
  spawnWave(0.72);
  animationFrame = requestAnimationFrame(loop);

  setTimeout(() => ui.hero.classList.add("is-quiet"), 8500);
  setTimeout(() => ui.canvasHint.classList.add("is-hidden"), 12000);
})();
