import { activeEventsAt, temporalDensityAt } from "./event-scheduler.js";
import { clamp, PALETTE } from "./config.js";
import { createRng, hash01 } from "./random.js";
import { applyPeakGlitchBurst } from "./glitch-edge.js";
import { applyHeartbeatZoom } from "./heartbeat-zoom.js";
import { isFacePixel, sampleMatte } from "./subject-matte.js";
import { kineticAnchorsAt, poseAt, POSE_EDGES } from "./pose-analysis.js";
import {
  createPoseGeometry,
  poseBodyProtectionAt,
  poseFaceProtectionAt,
} from "./pose-geometry.js";
import { musicReactivityAt } from "./music-reactivity.js";
import { compositeBudgetAt } from "./composite-governor.js";
import {
  createSignalTextureState,
  resetSignalTextureState,
  updateSignalTextureState,
} from "./signal-texture-state.js";

export class DarkSignalProcessor {
  constructor(config, events, mattes = null, poses = null, sceneCuts = [], musicReactivity = null) {
    this.config = config;
    this.events = events;
    this.poses = poses;
    this.musicReactivity = musicReactivity;
    this.cutFrames = new Set(sceneCuts.map((cut) => Math.round(cut.time * config.fps)));
    this.anchorTrails = new KineticTrailSystem(config);
    this.peakTime = events.find((event) => event.type === "shatter")?.time
      ?? config.duration * 0.74;
    this.history = [];
    this.rng = createRng(config.seed);
    this.signalTextureState = createSignalTextureState(config.seed);
    this.edgeGlitch = null;
    this.edgeGlitchSourceKey = null;
    this.heartbeatPulse = null;
    this.heartbeatSourceKey = null;
    this.lastHeartbeatFrame = -Infinity;
    this.particles = null;
    this.vignetteX = createVignetteAxis(config.renderWidth);
    this.diagnostics = {
      layeredDepthFrames: 0,
      globalCrushFrames: 0,
      chargeFrames: 0,
      tensionFrames: 0,
      signalFieldFrames: 0,
      gestureArcFrames: 0,
      tensionDepth: 0,
      signalFieldEnergy: 0,
      maximumSignalStreaks: 0,
      maximumGestureSegments: 0,
      maximumTemporalDensity: 0,
      poseCircuitFrames: 0,
      maximumAnchorParticles: 0,
      vectorDrivenFrames: 0,
      poseVectorFrames: 0,
      motionVectorFrames: 0,
      maximumVerticalVector: 0,
      musicReactiveFrames: 0,
      musicTextureEnergy: 0,
      spectralChromaFrames: 0,
      maximumChromaRows: 0,
      maximumMusicPulse: 0,
      musicDuckedFrames: 0,
      duckedMusicEnergy: 0,
      maximumStackEnergy: 0,
      minimumMicroGain: 1,
      maximumMacroCount: 0,
      highlightLimiterFrames: 0,
      highlightCompressedPixels: 0,
      maximumCompressedPixelRatio: 0,
      maximumHighlightReduction: 0,
      peakPreLimitLuma: 0,
      coherentSignalFrames: 0,
      signalTrackSpawns: 0,
      maximumChromaTracks: 0,
      maximumHatTracks: 0,
      maximumSignalRowSpeed: 0,
      signalTrackResets: 0,
      edgeWarpFrames: 0,
      edgeWarpPixels: 0,
      edgeGlitchPulses: 0,
      maximumEdgeGlitchFrames: 0,
      maximumEdgeWarpOffset: 0,
      peakGlitchFrames: 0,
      peakGlitchPixels: 0,
      maximumPeakGlitchSplit: 0,
      peakGlitchEnergy: 0,
      heartbeatFrames: 0,
      heartbeatPulses: 0,
      actionHeartbeatPulses: 0,
      maximumHeartbeatScale: 1,
    };
    this.vignetteY = createVignetteAxis(config.renderHeight);
  }

  process(rawFrame, frameIndex) {
    const source = Buffer.from(rawFrame);
    if (this.cutFrames.has(frameIndex)) {
      this.history = [];
      this.particles = null;
      this.anchorTrails.reset();
      resetSignalTextureState(this.signalTextureState);
      this.edgeGlitch = null;
      this.edgeGlitchSourceKey = null;
      this.heartbeatPulse = null;
      this.heartbeatSourceKey = null;
      this.lastHeartbeatFrame = -Infinity;
      this.diagnostics.signalTrackResets += 1;
    }
    let frame = Buffer.from(rawFrame);
    const active = activeEventsAt(this.events, frameIndex);
    const pose = poseAt(this.poses, frameIndex, this.config.fps);
    const geometry = createPoseGeometry(
      pose,
      this.config.renderWidth,
      this.config.renderHeight,
    );
    const temporalDensity = temporalDensityAt(
      frameIndex / this.config.fps,
      this.config.duration,
      this.peakTime,
    );
    const rawMusic = musicReactivityAt(this.musicReactivity, frameIndex);
    const crush = strongest(active, "frameCrush");
    const tension = strongest(active, "tension");
    const tear = strongest(active, "tear") ?? strongest(active, "overload");
    const ghost = strongest(active, "ghost") ?? strongest(active, "overload");
    const shatter = strongest(active, "shatter");
    const shutdown = strongest(active, "shutdown");
    const edgeTrigger = tear ?? crush;
    if (this.edgeGlitch && frameIndex >= this.edgeGlitch.endFrame) this.edgeGlitch = null;
    if (edgeTrigger && !this.edgeGlitch) {
      const sourceKey = `${edgeTrigger.type}:${edgeTrigger.startFrame}`;
      if (sourceKey !== this.edgeGlitchSourceKey) {
        const frameCount = Math.max(
          1,
          Math.round((this.config.glitchDuration ?? 1) * this.config.fps),
        );
        this.edgeGlitch = {
          ...edgeTrigger,
          startFrame: frameIndex,
          frameCount,
          endFrame: frameIndex + frameCount,
        };
        this.edgeGlitchSourceKey = sourceKey;
        this.diagnostics.edgeGlitchPulses += 1;
        this.diagnostics.maximumEdgeGlitchFrames = Math.max(
          this.diagnostics.maximumEdgeGlitchFrames,
          frameCount,
        );
      }
    }
    const edgeEvent = this.edgeGlitch;
    if (this.heartbeatPulse && frameIndex >= this.heartbeatPulse.endFrame) {
      this.heartbeatPulse = null;
    }
    const beatTrigger = shatter
      ?? strongest(active, "overload")
      ?? strongest(active, "frameCrush")
      ?? strongest(active, "tear")
      ?? strongest(active, "scanPulse");
    const rawMusicHit = Math.max(
      rawMusic.kick * 1.08,
      rawMusic.snare,
      rawMusic.accent * 0.96,
    );
    const musicHeartbeat = rawMusicHit >= 0.54
      ? {
        type: "musicHeartbeat",
        strength: clamp(0.44 + rawMusicHit * 0.56, 0, 1),
        startFrame: frameIndex,
        vectorSource: "audio",
        triggerSource: "music",
      }
      : null;
    const actionEnergy = kineticAnchorsAt(
      pose,
      this.config.renderWidth,
      this.config.renderHeight,
      0.035,
    ).reduce(
      (maximum, anchor) => Math.max(
        maximum,
        clamp(anchor.speed * anchor.score * 4.8, 0, 1),
      ),
      0,
    );
    const beatEligible = beatTrigger && (
      beatTrigger.type === "shatter"
      || beatTrigger.type === "overload"
      || beatTrigger.strength >= (beatTrigger.type === "scanPulse" ? 0.64 : 0.54)
    );
    const cooldownFrames = Math.max(1, Math.round(this.config.fps * 0.50));
    const actionEligible = actionEnergy >= 0.68
      && this.diagnostics.actionHeartbeatPulses < 4
      && frameIndex - this.lastHeartbeatFrame >= cooldownFrames;
    const heartbeatTrigger = beatEligible
      ? { ...beatTrigger, triggerSource: "music" }
      : musicHeartbeat
        ? musicHeartbeat
      : actionEligible
        ? {
          type: "actionHeartbeat",
          strength: actionEnergy,
          startFrame: frameIndex,
          vectorSource: "pose",
          triggerSource: "action",
        }
        : null;
    const maximumHeartbeats = Math.max(3, Math.round(this.config.duration * 1.35));
    const withinPulseBudget = heartbeatTrigger?.type === "shatter"
      || this.diagnostics.heartbeatPulses < maximumHeartbeats;
    if (heartbeatTrigger && withinPulseBudget && !this.heartbeatPulse) {
      const sourceKey = heartbeatTrigger.type === "actionHeartbeat"
        ? `action:${Math.floor(frameIndex / cooldownFrames)}`
        : heartbeatTrigger.type === "musicHeartbeat"
          ? `music:${Math.floor(frameIndex / cooldownFrames)}`
        : `${heartbeatTrigger.type}:${heartbeatTrigger.startFrame}`;
      if (
        sourceKey !== this.heartbeatSourceKey
        && frameIndex - this.lastHeartbeatFrame >= Math.round(cooldownFrames * 0.86)
      ) {
        const duration = heartbeatTrigger.type === "shatter" ? 0.60 : 0.50;
        const frameCount = Math.max(6, Math.round(duration * this.config.fps));
        this.heartbeatPulse = {
          ...heartbeatTrigger,
          startFrame: frameIndex,
          frameCount,
          endFrame: frameIndex + frameCount,
        };
        this.heartbeatSourceKey = sourceKey;
        this.lastHeartbeatFrame = frameIndex;
        this.diagnostics.heartbeatPulses += 1;
        if (heartbeatTrigger.triggerSource === "action") {
          this.diagnostics.actionHeartbeatPulses += 1;
        }
      }
    }
    const heartbeatEvent = this.heartbeatPulse;
    const budget = compositeBudgetAt(active, frameIndex, this.config);
    const shutdownProgress = shutdown
      ? clamp((frameIndex - shutdown.startFrame) / Math.max(1, shutdown.frameCount * 0.72), 0, 1)
      : 0;
    const musicScale = (1 - shutdownProgress) * budget.microGain;
    const music = musicScale < 0.999
      ? {
        kick: rawMusic.kick * musicScale,
        snare: rawMusic.snare * musicScale,
        hat: rawMusic.hat * musicScale,
        pulse: rawMusic.pulse * musicScale,
        accent: rawMusic.accent * musicScale,
      }
      : rawMusic;

    this.diagnostics.maximumTemporalDensity = Math.max(
      this.diagnostics.maximumTemporalDensity,
      temporalDensity,
    );
    this.diagnostics.maximumStackEnergy = Math.max(
      this.diagnostics.maximumStackEnergy, budget.stackEnergy,
    );
    this.diagnostics.minimumMicroGain = Math.min(
      this.diagnostics.minimumMicroGain, budget.microGain,
    );
    this.diagnostics.maximumMacroCount = Math.max(
      this.diagnostics.maximumMacroCount, budget.macroCount,
    );
    if (rawMusic.pulse >= 0.06 && budget.microGain < 0.86) {
      this.diagnostics.musicDuckedFrames += 1;
      this.diagnostics.duckedMusicEnergy += rawMusic.pulse * (1 - budget.microGain);
    }
    if (tension) {
      this.diagnostics.tensionDepth += applyTension(frame, tension, frameIndex, this.config, geometry);
      this.diagnostics.tensionFrames += 1;
    }
    // Do not transform the background independently from the dancer. That
    // compositing mode turns bright source patches into floating translucent
    // rectangles. Frame-crush events still drive heartbeat and RGB slice hits.
    if (tear) applyHorizontalTear(frame, tear, frameIndex, this.config, geometry);
    this.applyColorGrade(frame, geometry, music);
    const bodyScan = strongest(active, "bodyScan");
    const scanPulse = strongest(active, "scanPulse");
    if (bodyScan) applyBodyScan(frame, bodyScan, frameIndex, this.config, geometry);
    if (scanPulse) applyScanPulse(frame, scanPulse, frameIndex, this.config, geometry);
    // Never color source-image edges: even real image gradients can read as a
    // synthetic body outline on a phone screen. Peak glitches below displace
    // complete image slices instead, preserving impact without tracing people.
    const peakGlitchEvent = shatter ?? (
      edgeEvent
      && edgeEvent.strength >= 0.62
        ? edgeEvent
        : null
    );
    if (peakGlitchEvent) {
      const peakGlitch = applyPeakGlitchBurst(
        frame, peakGlitchEvent, frameIndex, this.config, geometry,
      );
      if (peakGlitch.affectedPixels > 0) this.diagnostics.peakGlitchFrames += 1;
      this.diagnostics.peakGlitchPixels += peakGlitch.affectedPixels;
      this.diagnostics.peakGlitchEnergy += peakGlitch.energy;
      this.diagnostics.maximumPeakGlitchSplit = Math.max(
        this.diagnostics.maximumPeakGlitchSplit,
        peakGlitch.maximumSplit,
      );
    }
    if (ghost && this.history.length >= 2) {
      applyMotionTrail(frame, source, this.history, ghost, this.config, geometry);
    }

    if (shatter && !this.particles) {
      this.particles = new ParticleSystem(
        source,
        this.history[0],
        shatter,
        this.config,
        this.rng,
        geometry,
        pose,
      );
    }
    if (this.particles) {
      this.particles.render(frame);
      if (this.particles.done) this.particles = null;
    }

    const kineticEvent = strongest(active, "shatter") ?? strongest(active, "overload")
      ?? strongest(active, "signalField") ?? strongest(active, "ghost")
      ?? strongest(active, "scanPulse") ?? strongest(active, "charge");
    if ((kineticEvent?.vectorMagnitude ?? 0) >= 0.04) {
      this.diagnostics.vectorDrivenFrames += 1;
      if (kineticEvent.vectorSource === "pose") this.diagnostics.poseVectorFrames += 1;
      else if (kineticEvent.vectorSource === "motion") this.diagnostics.motionVectorFrames += 1;
      this.diagnostics.maximumVerticalVector = Math.max(
        this.diagnostics.maximumVerticalVector,
        Math.abs(kineticEvent.vectorY ?? 0),
      );
    }
    // Keep motion readable with particles only; no wrist ribbons or pose skeleton lines.
    this.anchorTrails.updateAndRender(
      frame, pose, kineticEvent, frameIndex, this.rng, temporalDensity,
    );
    this.diagnostics.maximumAnchorParticles = Math.max(
      this.diagnostics.maximumAnchorParticles,
      this.anchorTrails.particleCount,
    );
    if (active.some((event) => event.type === "charge")) this.diagnostics.chargeFrames += 1;

    for (const event of active) {
      if (event.type === "charge") {
        applyChargeField(frame, event, frameIndex, this.config, geometry, pose);
      } else if (event.type === "overload") {
        applyOverloadMarks(frame, event, frameIndex, this.config);
      } else if (event.type === "signalField") {
        const field = applySignalField(frame, event, frameIndex, this.config, geometry, pose);
        this.diagnostics.signalFieldFrames += 1;
        this.diagnostics.signalFieldEnergy += field.energy;
        this.diagnostics.maximumSignalStreaks = Math.max(
          this.diagnostics.maximumSignalStreaks,
          field.streakCount,
        );
      }
    }

    const musicTexture = applySignalBed(
      frame,
      frameIndex,
      this.config,
      temporalDensity,
      music,
      geometry,
      this.signalTextureState,
      {
        x: kineticEvent?.vectorX ?? 0,
        y: kineticEvent?.vectorY ?? 0,
      },
    );
    if (music.pulse >= 0.06) this.diagnostics.musicReactiveFrames += 1;
    this.diagnostics.musicTextureEnergy += musicTexture.energy;
    this.diagnostics.maximumMusicPulse = Math.max(
      this.diagnostics.maximumMusicPulse, music.pulse,
    );
    if (musicTexture.chromaRows > 0) this.diagnostics.spectralChromaFrames += 1;
    this.diagnostics.maximumChromaRows = Math.max(
      this.diagnostics.maximumChromaRows, musicTexture.chromaRows,
    );
    if (musicTexture.chromaTracks + musicTexture.hatTracks > 0) {
      this.diagnostics.coherentSignalFrames += 1;
    }
    this.diagnostics.signalTrackSpawns += musicTexture.spawnedTracks;
    this.diagnostics.maximumChromaTracks = Math.max(
      this.diagnostics.maximumChromaTracks, musicTexture.chromaTracks,
    );
    this.diagnostics.maximumHatTracks = Math.max(
      this.diagnostics.maximumHatTracks, musicTexture.hatTracks,
    );
    this.diagnostics.maximumSignalRowSpeed = Math.max(
      this.diagnostics.maximumSignalRowSpeed, musicTexture.maximumRowSpeed,
    );

    if (heartbeatEvent) {
      const heartbeat = applyHeartbeatZoom(
        frame, heartbeatEvent, frameIndex, this.config, geometry,
      );
      frame = heartbeat.frame;
      if (heartbeat.scale > 1.0005) this.diagnostics.heartbeatFrames += 1;
      this.diagnostics.maximumHeartbeatScale = Math.max(
        this.diagnostics.maximumHeartbeatScale,
        heartbeat.scale,
      );
    }
    const highlightLimit = applyHighlightLimiter(
      frame, this.config, geometry, budget, music, source,
    );
    if (highlightLimit.compressedPixels > 0) this.diagnostics.highlightLimiterFrames += 1;
    this.diagnostics.highlightCompressedPixels += highlightLimit.compressedPixels;
    this.diagnostics.maximumCompressedPixelRatio = Math.max(
      this.diagnostics.maximumCompressedPixelRatio,
      highlightLimit.compressedPixelRatio,
    );
    this.diagnostics.maximumHighlightReduction = Math.max(
      this.diagnostics.maximumHighlightReduction,
      highlightLimit.maximumReduction,
    );
    this.diagnostics.peakPreLimitLuma = Math.max(
      this.diagnostics.peakPreLimitLuma,
      highlightLimit.peakPreLimitLuma,
    );
    if (shutdown) applyShutdown(frame, shutdown, frameIndex, this.config);

    this.history.unshift(source);
    if (this.history.length > 6) this.history.pop();
    return frame;
  }

  getDiagnostics() {
    return {
      ...this.diagnostics,
      tensionDepth: Math.round(this.diagnostics.tensionDepth * 1000) / 1000,
      signalFieldEnergy: Math.round(this.diagnostics.signalFieldEnergy * 1000) / 1000,
      maximumTemporalDensity: Math.round(this.diagnostics.maximumTemporalDensity * 1000) / 1000,
      maximumVerticalVector: Math.round(this.diagnostics.maximumVerticalVector * 1000) / 1000,
      musicTextureEnergy: Math.round(this.diagnostics.musicTextureEnergy * 1000) / 1000,
      maximumMusicPulse: Math.round(this.diagnostics.maximumMusicPulse * 1000) / 1000,
      duckedMusicEnergy: Math.round(this.diagnostics.duckedMusicEnergy * 1000) / 1000,
      maximumStackEnergy: Math.round(this.diagnostics.maximumStackEnergy * 1000) / 1000,
      minimumMicroGain: Math.round(this.diagnostics.minimumMicroGain * 1000) / 1000,
      maximumCompressedPixelRatio: Math.round(this.diagnostics.maximumCompressedPixelRatio * 100000) / 100000,
      maximumHighlightReduction: Math.round(this.diagnostics.maximumHighlightReduction * 1000) / 1000,
      maximumSignalRowSpeed: Math.round(
        this.diagnostics.maximumSignalRowSpeed * 100000,
      ) / 100000,
      peakGlitchEnergy: Math.round(this.diagnostics.peakGlitchEnergy * 1000) / 1000,
      maximumHeartbeatScale: Math.round(this.diagnostics.maximumHeartbeatScale * 10000) / 10000,
      peakPreLimitLuma: Math.round(this.diagnostics.peakPreLimitLuma * 1000) / 1000,
    };
  }

  applyColorGrade(frame, geometry, music = { kick: 0, snare: 0, pulse: 0 }) {
    const { renderWidth: width, renderHeight: height, intensity } = this.config;
    const xFactors = this.vignetteX;
    const yFactors = this.vignetteY;
    const safety = this.config.lowFlashMode ? 0.72 : 1;
    const musicGain = (this.config.musicResponse ?? 1) * intensity * safety;
    const musicCyan = music.pulse * musicGain;
    const musicContrast = (music.kick * 0.018 + music.snare * 0.010) * musicGain;
    const colorBoost = this.config.colorBoost ?? 1;
    const saturation = 1.12 + colorBoost * 0.24 + music.pulse * musicGain * 0.11;
    for (let y = 0; y < height; y += 1) {
      const yFactor = yFactors[y];
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 3;
        const r = frame[index];
        const g = frame[index + 1];
        const b = frame[index + 2];
        const luma = (r * 54 + g * 183 + b * 19) / 256;
        // Pose geometry only softens the face; it is never composited as a layer.
        // This prevents rectangular cells or panels from appearing behind the dancer.
        const vignette = xFactors[x] * yFactor;
        const contrast = 1.03 + intensity * 0.13 + musicContrast;
        const red = ((luma * 0.36 + r * 0.38) - 96) * contrast + 86;
        const green = ((luma * 0.24 + g * 0.50) - 100) * contrast + 94;
        const blue = ((luma * 0.18 + b * 0.72) - 108) * contrast + 108;
        const gradedLuma = (red * 54 + green * 183 + blue * 19) / 256;
        const vividRed = gradedLuma + (red - gradedLuma) * saturation + colorBoost * 2.4;
        const vividGreen = gradedLuma + (green - gradedLuma) * saturation + colorBoost * 4.2;
        const vividBlue = gradedLuma + (blue - gradedLuma) * saturation + colorBoost * 9.6;
        const face = poseFaceProtectionAt(geometry, x, y);
        const skinProtection = face * 0.48;
        const reactiveProtection = 1 - face * 0.78;
        const warmSpill = Math.max(0, Math.min(vividRed, vividGreen) - vividBlue * 1.04)
          * (1 - skinProtection);
        const cyberRed = vividRed - warmSpill * 0.52;
        const cyberGreen = vividGreen - warmSpill * 0.34;
        const cyberBlue = vividBlue + warmSpill * 0.22;
        frame[index] = clampByte((cyberRed * (1 - skinProtection) + r * skinProtection) * vignette);
        frame[index + 1] = clampByte(((cyberGreen + 3.8 * intensity + musicCyan * 4.4 * reactiveProtection) * (1 - skinProtection) + g * skinProtection) * vignette);
        frame[index + 2] = clampByte(((cyberBlue + 10 * intensity + musicCyan * 10.8 * reactiveProtection) * (1 - skinProtection) + b * skinProtection) * vignette);
      }
    }
  }
}

function createVignetteAxis(size) {
  const result = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    const normalized = Math.abs((i + 0.5) / size - 0.5) * 2;
    result[i] = 1 - normalized * normalized * 0.18;
  }
  return result;
}

function strongest(events, type) {
  return events
    .filter((event) => event.type === type)
    .reduce((best, event) => (!best || event.strength > best.strength ? event : best), null);
}

function eventEnvelope(event, frameIndex) {
  const progress = clamp((frameIndex - event.startFrame) / Math.max(1, event.frameCount - 1), 0, 1);
  return Math.sin(Math.PI * progress);
}

function impactEnvelope(event, frameIndex, attackRatio = 0.12) {
  const localFrame = clamp(frameIndex - event.startFrame, 0, Math.max(1, event.frameCount - 1));
  const attackFrames = Math.max(1, Math.round(event.frameCount * attackRatio));
  if (localFrame <= attackFrames) return localFrame / attackFrames;
  const decayFrames = Math.max(1, event.frameCount - 1 - attackFrames);
  const decayProgress = (localFrame - attackFrames) / decayFrames;
  return Math.exp(-4.2 * decayProgress);
}

export function matteDepthReliability(matte) {
  if (!matte?.mask || !matte?.box) return 0;
  const confidence = clamp(Number(matte.box.confidence ?? 0), 0, 1);
  const providerScale = matte.provider === "neural" ? 2.8 : matte.provider === "temporal" ? 1.9 : 1.4;
  return clamp((confidence - 0.04) * providerScale, 0, 1);
}

export function canApplyLayeredDepth(matte) {
  return matteDepthReliability(matte) >= 0.22;
}

export function applyFrameCrush(frame, event, frameIndex, config, matte) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const envelope = impactEnvelope(event, frameIndex);
  const safety = config.lowFlashMode ? 0.82 : 1;
  const deformationGain = clamp(config.edgeWarpIntensity ?? 1, 0, 1.5);
  const reliability = matteDepthReliability(matte);
  const layered = reliability >= 0.22;
  const scale = 1 + (layered ? 0.046 : 0.035) * event.strength * intensity
    * envelope * safety * deformationGain;
  const shiftMagnitude = Math.round(
    (layered ? 10 : 7) * event.strength * envelope * safety * deformationGain,
  );
  const depthDirection = layered ? -1 : 1;
  const vectorX = event.vectorX ?? event.direction ?? 0;
  const vectorY = event.vectorY ?? 0;
  const shiftX = Math.round(vectorX * shiftMagnitude * depthDirection);
  const shiftY = Math.round(vectorY * shiftMagnitude * 0.72 * depthDirection);
  const output = Buffer.allocUnsafe(frame.length);
  const centerX = matte?.box
    ? (matte.box.x0 + matte.box.x1) * 0.5 * width / matte.width
    : width * 0.5;
  const centerY = matte?.box
    ? (matte.box.y0 + matte.box.y1) * 0.5 * height / matte.height
    : height * 0.5;

  for (let y = 0; y < height; y += 1) {
    const sourceY = clamp(Math.round((y - centerY) / scale + centerY - shiftY), 0, height - 1);
    for (let x = 0; x < width; x += 1) {
      const sourceX = clamp(Math.round((x - centerX) / scale + centerX - shiftX), 0, width - 1);
      const backgroundIndex = (sourceY * width + sourceX) * 3;
      const targetIndex = (y * width + x) * 3;
      if (!layered) {
        output[targetIndex] = frame[backgroundIndex];
        output[targetIndex + 1] = frame[backgroundIndex + 1];
        output[targetIndex + 2] = frame[backgroundIndex + 2];
        continue;
      }

      const subject = sampleMatte(matte, x, y, width, height);
      const normalized = clamp((subject - 0.16) / 0.56, 0, 1);
      let protection = normalized * normalized * (3 - 2 * normalized) * reliability;
      if (subject > 0.12 && isFacePixel(matte, x, y, width, height)) {
        protection = Math.max(protection, 0.92);
      }
      const backgroundGain = 1 - 0.055 * envelope * safety * (1 - protection);
      output[targetIndex] = clampByte(
        (frame[backgroundIndex] * (1 - protection) + frame[targetIndex] * protection) * backgroundGain,
      );
      output[targetIndex + 1] = clampByte(
        (frame[backgroundIndex + 1] * (1 - protection) + frame[targetIndex + 1] * protection) * backgroundGain,
      );
      output[targetIndex + 2] = clampByte(
        (frame[backgroundIndex + 2] * (1 - protection) + frame[targetIndex + 2] * protection) * backgroundGain,
      );
    }
  }
  return output;
}

function applyHorizontalTear(frame, event, frameIndex, config, geometry) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const deformationGain = clamp(config.edgeWarpIntensity ?? 1, 0, 2);
  const source = Buffer.from(frame);
  const envelope = impactEnvelope(event, frameIndex);
  const sliceCount = 3 + Math.round(event.strength * 5);
  const rowBytes = width * 3;

  for (let slice = 0; slice < sliceCount; slice += 1) {
    const key = event.startFrame * 31 + slice * 101;
    const y = Math.floor(hash01(key) * (height - 10));
    const sliceHeight = 2 + Math.floor(hash01(key + 7) * 18);
    const randomDirection = hash01(key + 11) > 0.5 ? 1 : -1;
    const direction = event.direction || randomDirection;
    let offsetPixels = Math.round(
      direction * (8 + hash01(key + 17) * 52) * event.strength
        * intensity * envelope * deformationGain,
    );
    if (geometry?.face && y + sliceHeight >= geometry.face.y - geometry.face.radiusY
      && y <= geometry.face.y + geometry.face.radiusY) {
      offsetPixels = Math.round(offsetPixels * 0.28);
    }
    const offsetBytes = Math.abs(offsetPixels) * 3;

    for (let row = y; row < Math.min(height, y + sliceHeight); row += 1) {
      const start = row * rowBytes;
      if (offsetPixels > 0) {
        frame.fill(0, start, start + offsetBytes);
        source.copy(frame, start + offsetBytes, start, start + rowBytes - offsetBytes);
      } else if (offsetPixels < 0) {
        source.copy(frame, start, start + offsetBytes, start + rowBytes);
        frame.fill(0, start + rowBytes - offsetBytes, start + rowBytes);
      }
    }

    // The displaced slice is the effect; do not add a bright border to it.
  }

  const channelShift = Math.round((2 + event.strength * 7 * envelope) * (config.rgbSplitIntensity ?? 1));
  applySignalChannelShift(frame, source, channelShift, event.direction || 1, width, height, geometry, config);
}
function applySignalChannelShift(frame, source, amount, direction, width, height, geometry, config) {
  const xMin = Math.floor(width * 0.08);
  const xMax = Math.floor(width * 0.92);
  for (let y = 0; y < height; y += 2) {
    for (let x = xMin; x < xMax; x += 1) {
      const target = (y * width + x) * 3;
      const redX = clamp(x - amount * direction, 0, width - 1);
      const cyanX = clamp(x + amount * direction, 0, width - 1);
      const blueX = clamp(x - amount * 2 * direction, 0, width - 1);
      const protection = 1 - poseFaceProtectionAt(geometry, x, y) * 0.78;
      const splitGain = clamp(config.rgbSplitIntensity ?? 1, 0, 2);
      const colorGain = config.colorBoost ?? 1;
      const alpha = clamp((0.66 + splitGain * 0.22) * protection, 0, 0.94);
      const red = source[(y * width + redX) * 3];
      const cyan = source[(y * width + cyanX) * 3 + 1];
      const blue = source[(y * width + blueX) * 3 + 2];
      frame[target] = clampByte(frame[target] * (1 - alpha) + (red * 1.08 + 7 * colorGain) * alpha);
      frame[target + 1] = clampByte(frame[target + 1] * (1 - alpha) + (cyan * 1.05 + 4 * colorGain) * alpha);
      frame[target + 2] = clampByte(frame[target + 2] * (1 - alpha) + (blue * 1.12 + 8 * colorGain) * alpha);
    }
  }
}

function applyMotionTrail(frame, current, history, event, config, geometry) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const previous = history[Math.min(history.length - 1, event.strength > 0.65 ? 3 : 2)];
  const vectorX = event.vectorX ?? event.direction ?? 1;
  const vectorY = event.vectorY ?? 0;
  const offsetX = Math.round(vectorX * (4 + event.strength * 12));
  const offsetY = Math.round(vectorY * (3 + event.strength * 10));
  const xMin = Math.floor(width * 0.10);
  const xMax = Math.floor(width * 0.90);
  const yMin = Math.floor(height * 0.05);
  const yMax = Math.floor(height * 0.96);

  for (let y = yMin; y < yMax; y += 1) {
    for (let x = xMin; x < xMax; x += 1) {
      const shiftedX = clamp(x - offsetX, 0, width - 1);
      const shiftedY = clamp(y - offsetY, 0, height - 1);
      const index = (y * width + x) * 3;
      const previousIndex = (shiftedY * width + shiftedX) * 3;
      const currentLuma = lumaAt(current, index);
      const previousLuma = lumaAt(previous, previousIndex);
      const diff = Math.abs(currentLuma - previousLuma);
      if (diff < 24) continue;
      const body = poseBodyProtectionAt(geometry, x, y);
      if (geometry && body < 0.055) continue;
      const protection = 1 - poseFaceProtectionAt(geometry, x, y) * 0.82;
      const alpha = clamp((diff - 20) / 120, 0, 0.40) * event.strength * intensity * protection * (geometry ? 0.32 + body * 0.68 : 1);
      frame[index] = clampByte(frame[index] * (1 - alpha));
      frame[index + 1] = clampByte(frame[index + 1] + previousLuma * alpha * 0.65);
      frame[index + 2] = clampByte(frame[index + 2] + previousLuma * alpha);
    }
  }
}
export function applyRetroScanBand(
  frame,
  centerY,
  strength,
  frameIndex,
  config,
  geometry = null,
  horizontalJitter = 0,
) {
  const width = config.renderWidth;
  const height = config.renderHeight;
  const retroGain = config.retroScanIntensity ?? 1;
  const energy = clamp(strength * (config.intensity ?? 1) * retroGain, 0, 1.35);
  if (energy < 0.015) return { stripeRows: 0, maximumJitter: 0 };
  const source = Buffer.from(frame);
  const halfBand = Math.max(10, Math.round(height * (0.035 + energy * 0.035)));
  const top = Math.max(0, Math.round(centerY) - halfBand);
  const bottom = Math.min(height - 1, Math.round(centerY) + halfBand);
  let stripeRows = 0;
  let maximumJitter = 0;

  for (let y = top; y <= bottom; y += 1) {
    const distance = Math.abs(y - centerY) / Math.max(1, halfBand);
    const envelope = Math.pow(1 - clamp(distance, 0, 1), 0.72);
    const phase = (y + Math.floor(frameIndex * 1.7)) % 6;
    const isPhosphor = phase === 0 || phase === 1;
    const isDarkGap = phase === 3;
    if (!isPhosphor && !isDarkGap) continue;
    stripeRows += 1;
    const rowKey = frameIndex * 271 + y * 37;
    const jitter = isPhosphor
      ? Math.round((hash01(rowKey) * 2 - 1) * horizontalJitter * energy)
      : 0;
    maximumJitter = Math.max(maximumJitter, Math.abs(jitter));
    const noiseGate = 0.70 + hash01(rowKey + 11) * 0.30;
    const baseAlpha = envelope * energy * noiseGate;

    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * 3;
      const faceProtection = 1 - poseFaceProtectionAt(geometry, x, y) * 0.48;
      const alpha = baseAlpha * faceProtection;
      if (isDarkGap) {
        const factor = 1 - clamp(alpha * 0.14, 0, 0.15);
        frame[target] = clampByte(frame[target] * factor);
        frame[target + 1] = clampByte(frame[target + 1] * factor);
        frame[target + 2] = clampByte(frame[target + 2] * factor);
        continue;
      }
      const sourceX = clamp(x + jitter, 0, width - 1);
      const sample = (y * width + sourceX) * 3;
      const phosphorAlpha = clamp(alpha * 0.19, 0, 0.24);
      frame[target] = clampByte(
        frame[target] * (1 - phosphorAlpha) + source[sample] * phosphorAlpha,
      );
      frame[target + 1] = clampByte(
        frame[target + 1] * (1 - phosphorAlpha)
          + (source[sample + 1] * 0.64 + PALETTE.retroGreen[1] * 0.36) * phosphorAlpha,
      );
      frame[target + 2] = clampByte(
        frame[target + 2] * (1 - phosphorAlpha)
          + (source[sample + 2] * 0.78 + PALETTE.retroGreen[2] * 0.22) * phosphorAlpha,
      );
    }
  }
  return { stripeRows, maximumJitter };
}

function applyBodyScan(frame, event, frameIndex, config, geometry) {
  const { renderHeight: height } = config;
  const progress = clamp((frameIndex - event.startFrame) / event.frameCount, 0, 1);
  const centerY = clamp(Math.floor(progress * height), 2, height - 3);
  applyRetroScanBand(frame, centerY, 1.04 * event.strength, frameIndex, config, geometry);
}
function applyScanPulse(frame, event, frameIndex, config, geometry) {
  const { renderWidth: width, renderHeight: height } = config;
  const envelope = impactEnvelope(event, frameIndex, 0.18);
  const centerY = Math.round(geometry?.center?.y ?? height * 0.52);
  applyRetroScanBand(
    frame,
    centerY + Math.round((event.vectorY ?? 0) * envelope * height * 0.025),
    envelope * event.strength,
    frameIndex,
    config,
    geometry,
    Math.round(width * 0.025),
  );
}
function applyOverloadMarks(frame, event, frameIndex, config) {
  const { renderWidth: width, renderHeight: height } = config;
  const envelope = eventEnvelope(event, frameIndex);
  for (let i = 0; i < 9; i += 1) {
    const key = event.startFrame * 79 + frameIndex * 17 + i;
    const y = Math.floor(hash01(key) * height);
    const x = Math.floor(hash01(key + 3) * width);
    const size = hash01(key + 5) > 0.78 ? 2 : 1;
    const color = hash01(key + 9) > 0.82 ? PALETTE.alertRed : PALETTE.retroGreen;
    drawRectAdditive(frame, x, y, size, size, color, 0.34 * envelope, width, height);
  }
}

function applyPoseCircuit(frame, pose, event, frameIndex, config) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const progress = clamp((frameIndex - event.startFrame) / Math.max(1, event.frameCount - 1), 0, 1);
  const envelope = event.type === "charge" ? progress * progress
    : event.type === "overload" || event.type === "shatter"
    ? impactEnvelope(event, frameIndex, 0.16)
    : eventEnvelope(event, frameIndex);
  const lineAlpha = envelope * intensity * 0.18;
  for (const [fromName, toName] of POSE_EDGES) {
    const from = pose.keypoints[fromName];
    const to = pose.keypoints[toName];
    if (!from || !to || from.score < 0.30 || to.score < 0.30) continue;
    const x0 = from.x * width / pose.width;
    const y0 = from.y * height / pose.height;
    const x1 = to.x * width / pose.width;
    const y1 = to.y * height / pose.height;
    drawLineAdditive(frame, x0, y0, x1, y1, PALETTE.electricBlue, lineAlpha, width, height, 3);
  }
  for (const anchor of kineticAnchorsAt(pose, width, height, 0.08)) {
    const energy = clamp(anchor.speed * 1.8, 0.18, 0.62) * envelope * anchor.score;
    drawRectAdditive(frame, Math.round(anchor.x) - 1, Math.round(anchor.y) - 1, 3, 3, PALETTE.signalCyan, energy, width, height);
  }
}

function applyChargeField(frame, event, frameIndex, config, geometry, pose) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const progress = clamp((frameIndex - event.startFrame) / Math.max(1, event.frameCount - 1), 0, 1);
  const safety = config.lowFlashMode ? 0.78 : 1;
  const poseTargets = kineticAnchorsAt(pose, width, height, 0).map((anchor) => ({
    x: anchor.x,
    y: anchor.y,
    score: anchor.score,
    local: true,
  }));
  let targets = poseTargets;
  if (targets.length === 0 && geometry?.center) {
    targets = [{
      x: geometry.center.x,
      y: geometry.center.y,
      score: 0.62,
      local: false,
    }];
  }
  if (targets.length === 0) {
    targets = [{ x: width * 0.5, y: height * 0.48, score: 0.34, local: false }];
  }

  for (let targetIndex = 0; targetIndex < targets.length; targetIndex += 1) {
    const target = targets[targetIndex];
    const tickCount = target.local ? 3 : 8;
    for (let tick = 0; tick < tickCount; tick += 1) {
      const key = event.startFrame * 131 + targetIndex * 31 + tick * 17;
      const angle = hash01(key) * Math.PI * 2;
      const baseRadius = (target.local ? 14 : 28) + hash01(key + 5) * (target.local ? 18 : 34);
      const radius = 4 + baseRadius * (1 - progress);
      const unitX = Math.cos(angle);
      const unitY = Math.sin(angle);
      const x0 = target.x + unitX * radius;
      const y0 = target.y + unitY * radius;
      const color = tick % 3 === 0 ? PALETTE.electricBlue : PALETTE.signalCyan;
      const alpha = (0.08 + progress * 0.30) * event.strength * intensity * target.score * safety;
      const size = tick % 4 === 0 ? 2 : 1;
      drawRectAdditive(frame, Math.round(x0), Math.round(y0), size, size, color, alpha, width, height);
    }
    if (progress > 0.72) {
      const coreAlpha = (progress - 0.72) / 0.28 * event.strength * target.score * 0.48 * safety;
      drawRectAdditive(frame, Math.round(target.x) - 1, Math.round(target.y) - 1, 3, 3, PALETTE.highlight, coreAlpha, width, height);
    }
  }
}
function applyTension(frame, event, frameIndex, config, geometry) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const progress = clamp(
    (frameIndex - event.startFrame) / Math.max(1, event.frameCount - 1),
    0,
    1,
  );
  const eased = progress * progress * (3 - 2 * progress);
  const safety = config.lowFlashMode ? 0.84 : 1;
  const attenuation = 0.13 * event.strength * intensity
    * eased * safety * (config.peakField ?? 1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      const protection = Math.max(poseFaceProtectionAt(geometry, x, y) * 0.94,
        poseBodyProtectionAt(geometry, x, y) * 0.78);
      const factor = 1 - attenuation * (1 - protection);
      frame[index] = clampByte(frame[index] * factor);
      frame[index + 1] = clampByte(frame[index + 1] * factor);
      frame[index + 2] = clampByte(frame[index + 2] * (factor + attenuation * 0.08));
    }
  }
  return attenuation;
}
export function signalFieldEnvelope(event, frameIndex, fps) {
  const impactFrame = Math.round((event.impactTime ?? event.time) * fps);
  if (frameIndex <= impactFrame) {
    const anticipation = clamp(
      (frameIndex - event.startFrame) / Math.max(1, impactFrame - event.startFrame),
      0,
      1,
    );
    return 0.08 + 0.92 * anticipation * anticipation;
  }
  const release = clamp(
    (frameIndex - impactFrame) / Math.max(1, event.endFrame - impactFrame),
    0,
    1,
  );
  return Math.exp(-4.1 * release);
}

function applySignalField(frame, event, frameIndex, config, geometry, pose) {
  const { renderWidth: width, renderHeight: height, intensity, fps } = config;
  const envelope = signalFieldEnvelope(event, frameIndex, fps);
  const impactFrame = Math.round((event.impactTime ?? event.time) * fps);
  const afterImpact = frameIndex > impactFrame;
  const phase = afterImpact
    ? clamp((frameIndex - impactFrame) / Math.max(1, event.endFrame - impactFrame), 0, 1)
    : clamp((impactFrame - frameIndex) / Math.max(1, impactFrame - event.startFrame), 0, 1);
  const posePoints = pose
    ? ["left_shoulder", "right_shoulder", "left_hip", "right_hip"]
      .map((name) => pose.keypoints[name])
      .filter((point) => point?.score >= 0.28)
    : [];
  const centerX = posePoints.length > 0
    ? posePoints.reduce((sum, point) => sum + point.x, 0) / posePoints.length * width / pose.width
    : geometry?.center?.x ?? width * 0.5;
  const centerY = posePoints.length > 0
    ? posePoints.reduce((sum, point) => sum + point.y, 0) / posePoints.length * height / pose.height
    : geometry?.center?.y ?? height * 0.48;
  const safety = config.lowFlashMode ? 0.82 : 1;
  const fieldGain = (config.peakField ?? 1) * intensity * event.strength * safety;
  const rawVectorX = event.vectorX ?? event.direction ?? 1;
  const rawVectorY = event.vectorY ?? 0;
  const vectorLength = Math.max(0.001, Math.hypot(rawVectorX, rawVectorY));
  const fieldVectorX = rawVectorX / vectorLength;
  const fieldVectorY = rawVectorY / vectorLength;
  const travelPhase = afterImpact ? phase : -phase;
  const streakCount = clamp(Math.round(
    (18 + event.strength * 24) * (0.45 + envelope * 0.75) * (config.signalDensity ?? 1),
  ), 12, 68);

  for (let streak = 0; streak < streakCount; streak += 1) {
    const key = event.startFrame * 271 + streak * 43;
    const side = hash01(key) > 0.5 ? 1 : -1;
    const maxDistance = width * (0.12 + hash01(key + 3) * 0.46);
    const distance = afterImpact
      ? maxDistance * (0.16 + phase * 1.08)
      : maxDistance * (0.20 + phase * 0.80);
    const x = Math.round(
      centerX + side * distance + fieldVectorX * travelPhase * width * 0.045,
    );
    const verticalSpread = (hash01(key + 5) - 0.5) * height * 0.82;
    const y = Math.round(
      centerY + verticalSpread + fieldVectorY * travelPhase * height * 0.045
        + Math.sin(frameIndex * 0.21 + streak) * 3,
    );
    if (x < 1 || x >= width - 1 || y < 1 || y >= height - 1) continue;
    const face = poseFaceProtectionAt(geometry, x, y);
    const depthFade = clamp(1 - poseBodyProtectionAt(geometry, x, y) * 0.76 - face * 0.18, 0.08, 1);
    const thickness = hash01(key + 11) > 0.86 ? 2 : 1;
    const redAccent = afterImpact && streak % 19 === 0;
    const color = redAccent
      ? PALETTE.alertRed
      : streak % 3 === 0 ? PALETTE.electricBlue : PALETTE.signalCyan;
    const alpha = (0.06 + envelope * 0.30) * fieldGain * depthFade
      * (0.55 + hash01(key + 13) * 0.45);
    drawRectAdditive(frame, x, y, thickness, thickness, color, alpha, width, height);
    if (thickness > 1) {
      const tailX = Math.round(x - fieldVectorX * 3);
      const tailY = Math.round(y - fieldVectorY * 3);
      drawRectAdditive(frame, tailX, tailY, 1, 1, color, alpha * 0.42, width, height);
    }
    if (envelope > 0.72 && streak % 7 === 0) {
      drawRectMultiply(
        frame,
        event.direction < 0 ? x : x - 3,
        y,
        3,
        thickness,
        0.34,
        width,
        height,
      );
    }
  }

  return {
    streakCount,
    energy: streakCount * envelope * fieldGain,
  };
}

export function applySignalBed(
  frame,
  frameIndex,
  config,
  temporalDensity = 1,
  music = { kick: 0, snare: 0, hat: 0, pulse: 0 },
  geometry = null,
  signalState = null,
  flow = { x: 0, y: 0 },
) {
  const { renderWidth: width, renderHeight: height, intensity } = config;
  const rowBytes = width * 3;
  const signalDensity = config.signalDensity ?? 1;
  const safety = config.lowFlashMode ? 0.72 : 1;
  const response = config.musicResponse ?? 1;
  const rgbSplit = config.rgbSplitIntensity ?? 1;
  const splitGain = 0.72 + rgbSplit * 0.28;
  const kick = clamp(Number(music.kick) || 0, 0, 1);
  const snare = clamp(Number(music.snare) || 0, 0, 1);
  const hat = clamp(Number(music.hat) || 0, 0, 1);
  const pulse = clamp(Number(music.pulse) || 0, 0, 1);
  const reactiveGain = pulse * intensity * response * safety;
  const signalTracks = signalState
    ? updateSignalTextureState(signalState, { snare, hat }, frameIndex, config, flow)
    : null;
  const scanCompression = clamp(
    0.972 - intensity * 0.018 * temporalDensity - hat * 0.010 * response * safety,
    0.92,
    0.99,
  );
  const retroGain = config.retroScanIntensity ?? 1;
  for (let y = 1; y < height; y += 3) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const index = row + x * 3;
      frame[index] = clampByte(frame[index] * scanCompression);
      frame[index + 1] = clampByte(
        frame[index + 1] * scanCompression + 0.62 * intensity * retroGain,
      );
      frame[index + 2] = clampByte(
        frame[index + 2] * scanCompression + 0.28 * intensity * retroGain,
      );
    }
  }

  const kickTravel = kick * height * 0.018 * response * safety;
  const rollingY = Math.floor(((frameIndex * 3.2 + kickTravel) % (height + 120)) - 60);
  for (let y = Math.max(0, rollingY - 24); y < Math.min(height, rollingY + 24); y += 1) {
    const distance = Math.abs(y - rollingY) / 24;
    const baseAlpha = (1 - distance) * (0.045 + kick * 0.028 * response * safety)
      * intensity * temporalDensity * signalDensity;
    for (let x = 0; x < width; x += 2) {
      const faceProtection = poseFaceProtectionAt(geometry, x, y) * 0.86;
      const subjectProtection = poseBodyProtectionAt(geometry, x, y) * 0.25;
      const alpha = baseAlpha * (1 - Math.max(faceProtection, subjectProtection));
      blendPixel(frame, (y * width + x) * 3, PALETTE.signalCyan, alpha);
    }
  }

  let chromaRows = 0;
  if (signalTracks) {
    const source = Buffer.from(frame);
    for (const track of signalTracks.chromaTracks) {
      const trackEnvelope = Math.pow(
        clamp(1 - track.age / Math.max(1, track.life), 0, 1),
        1.25,
      );
      const y0 = clamp(Math.round(track.y * (height - 1)), 0, height - 1);
      const shift = Math.max(1, Math.round(track.shift * safety * rgbSplit));
      for (let y = y0; y < Math.min(height, y0 + track.thickness); y += 1) {
        chromaRows += 1;
        for (let x = 0; x < width; x += 1) {
          const target = (y * width + x) * 3;
          const left = (y * width + clamp(x - shift, 0, width - 1)) * 3;
          const right = (y * width + clamp(x + shift, 0, width - 1)) * 3;
          const faceProtection = poseFaceProtectionAt(geometry, x, y) * 0.92;
          const subjectProtection = poseBodyProtectionAt(geometry, x, y) * 0.46;
          const alpha = (0.05 + track.strength * 0.18) * intensity * response * safety * splitGain
            * trackEnvelope * (1 - Math.max(faceProtection, subjectProtection));
          frame[target] = clampByte(frame[target] * (1 - alpha) + source[left] * alpha);
          frame[target + 1] = clampByte(frame[target + 1] * (1 - alpha * 0.10));
          frame[target + 2] = clampByte(
            frame[target + 2] * (1 - alpha) + source[right + 2] * alpha,
          );
        }
      }
    }
  } else if (snare >= 0.16 && reactiveGain >= 0.025) {
    const source = Buffer.from(frame);
    const rowCount = clamp(Math.round((1 + snare * 3) * signalDensity * response), 1, 5);
    const shift = Math.max(1, Math.round((1 + snare * 3.5) * safety * rgbSplit));
    const holdFrame = Math.floor(frameIndex / 2);
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      const key = holdFrame * 193 + rowIndex * 67;
      const y0 = Math.floor(hash01(key) * Math.max(1, height - 2));
      const rowHeight = hash01(key + 7) > 0.78 ? 2 : 1;
      for (let y = y0; y < Math.min(height, y0 + rowHeight); y += 1) {
        chromaRows += 1;
        for (let x = 0; x < width; x += 1) {
          const target = (y * width + x) * 3;
          const left = (y * width + clamp(x - shift, 0, width - 1)) * 3;
          const right = (y * width + clamp(x + shift, 0, width - 1)) * 3;
          const faceProtection = poseFaceProtectionAt(geometry, x, y) * 0.92;
          const subjectProtection = poseBodyProtectionAt(geometry, x, y) * 0.46;
          const alpha = (0.05 + snare * 0.18) * intensity * response * safety * splitGain
            * (1 - Math.max(faceProtection, subjectProtection));
          frame[target] = clampByte(frame[target] * (1 - alpha) + source[left] * alpha);
          frame[target + 1] = clampByte(frame[target + 1] * (1 - alpha * 0.10));
          frame[target + 2] = clampByte(frame[target + 2] * (1 - alpha) + source[right + 2] * alpha);
        }
      }
    }
  }

  let hatRows = 0;
  if (signalTracks) {
    for (const track of signalTracks.hatTracks) {
      const trackEnvelope = Math.pow(
        clamp(1 - track.age / Math.max(1, track.life), 0, 1),
        1.6,
      );
      const y = clamp(Math.round(track.y * (height - 1)), 0, height - 1);
      hatRows += 1;
      for (let x = 0; x < width; x += 2) {
        const faceProtection = poseFaceProtectionAt(geometry, x, y) * 0.90;
        const subjectProtection = poseBodyProtectionAt(geometry, x, y) * 0.40;
        const alpha = (0.014 + track.strength * 0.052) * intensity * response * safety
          * trackEnvelope * (1 - Math.max(faceProtection, subjectProtection));
        blendPixel(frame, (y * width + x) * 3, PALETTE.highlight, alpha);
      }
    }
  } else if (hat >= 0.12 && reactiveGain >= 0.018) {
    const rowCount = clamp(Math.round((0.5 + hat * 2.5) * signalDensity * response), 1, 4);
    const holdFrame = Math.floor(frameIndex / 2);
    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      const y = Math.floor(hash01(holdFrame * 211 + rowIndex * 79) * height);
      hatRows += 1;
      for (let x = 0; x < width; x += 2) {
        const faceProtection = poseFaceProtectionAt(geometry, x, y) * 0.90;
        const subjectProtection = poseBodyProtectionAt(geometry, x, y) * 0.40;
        const alpha = (0.014 + hat * 0.052) * intensity * response * safety
          * (1 - Math.max(faceProtection, subjectProtection));
        blendPixel(frame, (y * width + x) * 3, PALETTE.highlight, alpha);
      }
    }
  }

  return {
    energy: reactiveGain * (1 + chromaRows * 0.16 + hatRows * 0.08),
    chromaRows,
    chromaTracks: signalTracks?.chromaTracks.length ?? 0,
    hatTracks: signalTracks?.hatTracks.length ?? 0,
    spawnedTracks: signalTracks
      ? signalTracks.spawnedChromaTracks + signalTracks.spawnedHatTracks
      : 0,
    maximumRowSpeed: signalTracks?.maximumRowSpeed ?? 0,
    hatRows,
  };
}

export function applyHighlightLimiter(
  frame,
  config,
  geometry = null,
  budget = { stackEnergy: 0, limiterActive: false },
  music = { pulse: 0 },
  reference = null,
) {
  const { renderWidth: width, renderHeight: height } = config;
  const active = budget.limiterActive || (Number(music.pulse) || 0) >= 0.08;
  if (!active) {
    return {
      compressedPixels: 0,
      compressedPixelRatio: 0,
      maximumReduction: 0,
      peakPreLimitLuma: 0,
    };
  }

  const pixelCount = width * height;
  const stackEnergy = clamp(Number(budget.stackEnergy) || 0, 0, 3);
  const threshold = clamp(
    (config.lowFlashMode ? 214 : 222) - stackEnergy * 3,
    204,
    224,
  );
  const baseKnee = config.lowFlashMode ? 30 : 36;
  let compressedPixels = 0;
  let maximumReduction = 0;
  let peakPreLimitLuma = 0;

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const index = pixel * 3;
    const red = frame[index];
    const green = frame[index + 1];
    const blue = frame[index + 2];
    const maximum = Math.max(red, green, blue);
    const luma = (red * 54 + green * 183 + blue * 19) / 256;
    peakPreLimitLuma = Math.max(peakPreLimitLuma, luma);
    const referenceRed = reference?.[index] ?? red;
    const referenceGreen = reference?.[index + 1] ?? green;
    const referenceBlue = reference?.[index + 2] ?? blue;
    const referenceMaximum = Math.max(referenceRed, referenceGreen, referenceBlue);
    const referenceLuma = (
      referenceRed * 54 + referenceGreen * 183 + referenceBlue * 19
    ) / 256;
    const generatedHighlight = maximum - referenceMaximum >= 8 || luma - referenceLuma >= 6;
    if (!generatedHighlight) continue;

    const x = pixel % width;
    const y = Math.floor(pixel / width);
    const face = poseFaceProtectionAt(geometry, x, y) > 0.38;
    const localThreshold = threshold - (face ? 8 : 0);
    const brightChannels = (red >= 246 ? 1 : 0) + (green >= 246 ? 1 : 0) + (blue >= 246 ? 1 : 0);
    if (luma <= localThreshold && !(brightChannels >= 2 && maximum >= localThreshold + 18)) continue;

    const knee = baseKnee * (face ? 0.78 : 1);
    const excess = Math.max(0, maximum - localThreshold);
    const targetMaximum = localThreshold + knee * (1 - Math.exp(-excess / Math.max(1, knee)));
    const scale = clamp(targetMaximum / Math.max(1, maximum), 0.72, 1);
    if (scale >= 0.999) continue;
    frame[index] = clampByte(red * scale);
    frame[index + 1] = clampByte(green * scale);
    frame[index + 2] = clampByte(blue * scale);
    compressedPixels += 1;
    maximumReduction = Math.max(maximumReduction, 1 - scale);
  }

  return {
    compressedPixels,
    compressedPixelRatio: compressedPixels / Math.max(1, pixelCount),
    maximumReduction,
    peakPreLimitLuma,
  };
}

function applyShutdown(frame, event, frameIndex, config) {
  const progress = clamp((frameIndex - event.startFrame) / Math.max(1, event.frameCount - 1), 0, 1);
  const fade = 1 - Math.pow(progress, 1.7) * 0.88;
  for (let index = 0; index < frame.length; index += 1) {
    frame[index] = clampByte(frame[index] * fade);
  }
  if (progress > 0.93) frame.fill(0);
}

export class GestureArcSystem {
  constructor(config) {
    this.width = config.renderWidth;
    this.height = config.renderHeight;
    this.fps = config.fps;
    this.intensity = config.intensity;
    this.trailDensity = config.trailDensity ?? 1;
    this.lastAnchors = new Map();
    this.segments = [];
    this.missingFrames = 0;
  }

  reset() {
    this.lastAnchors.clear();
    this.segments = [];
    this.missingFrames = 0;
  }

  updateAndRender(frame, pose, event, frameIndex, densityScale = 1, matte = null) {
    if (!pose) {
      this.missingFrames += 1;
      if (this.missingFrames > 2) this.lastAnchors.clear();
      this.render(frame, matte, 0.38);
      return;
    }
    this.missingFrames = 0;
    const anchors = kineticAnchorsAt(pose, this.width, this.height, 0);
    const nextAnchors = new Map();
    for (const anchor of anchors) {
      nextAnchors.set(anchor.name, anchor);
      const previous = this.lastAnchors.get(anchor.name);
      if (!event || !previous || anchor.speed < 0.08) continue;
      const distance = Math.hypot(anchor.x - previous.x, anchor.y - previous.y);
      if (distance < 1.25 || distance > Math.max(this.width, this.height) * 0.18) continue;
      const nameHash = [...anchor.name].reduce((sum, character) => sum + character.charCodeAt(0), 0);
      const key = frameIndex * 97 + nameHash * 13;
      const copies = densityScale * this.trailDensity > 1.08 && anchor.speed > 0.18 ? 2 : 1;
      for (let copy = 0; copy < copies; copy += 1) {
        const color = copy === 0
          ? PALETTE.signalCyan
          : hash01(key + copy) > 0.68 ? PALETTE.electricBlue : PALETTE.signalCyan;
        this.segments.push({
          x0: previous.x,
          y0: previous.y,
          x1: anchor.x,
          y1: anchor.y,
          bend: (hash01(key + copy * 17) - 0.5) * (8 + distance * 0.38),
          life: Math.max(4, Math.round(this.fps * (0.16 + hash01(key + 5) * 0.16))),
          age: copy,
          color,
          energy: clamp(
            (0.18 + anchor.speed * 1.55 + event.strength * 0.32)
              * this.intensity * densityScale * this.trailDensity * anchor.score,
            0.12,
            0.82,
          ),
        });
      }
    }
    this.lastAnchors = nextAnchors;
    const maximumSegments = Math.round(72 + 28 * this.trailDensity);
    if (this.segments.length > maximumSegments) {
      this.segments.splice(0, this.segments.length - maximumSegments);
    }
    this.render(frame, matte);
  }

  render(frame, matte, cleanupRate = 0) {
    const alive = [];
    for (const segment of this.segments) {
      segment.age += 1 + Math.ceil(segment.life * cleanupRate);
      if (segment.age >= segment.life) continue;
      const age = segment.age / segment.life;
      const dx = segment.x1 - segment.x0;
      const dy = segment.y1 - segment.y0;
      const length = Math.max(1, Math.hypot(dx, dy));
      const normalX = -dy / length;
      const normalY = dx / length;
      const curve = segment.bend * Math.sin(Math.PI * (1 - age * 0.35));
      const midX = (segment.x0 + segment.x1) * 0.5 + normalX * curve;
      const midY = (segment.y0 + segment.y1) * 0.5 + normalY * curve;
      const faceProtection = isFacePixel(
        matte,
        Math.round(midX),
        Math.round(midY),
        this.width,
        this.height,
      ) ? 0.12 : 1;
      const alpha = (1 - age) ** 1.45 * segment.energy * faceProtection;
      drawLineAdditive(
        frame,
        segment.x0 - normalX,
        segment.y0 - normalY,
        midX - normalX,
        midY - normalY,
        PALETTE.electricBlue,
        alpha * 0.26,
        this.width,
        this.height,
        2,
      );
      drawLineAdditive(
        frame,
        segment.x0,
        segment.y0,
        midX,
        midY,
        segment.color,
        alpha,
        this.width,
        this.height,
      );
      drawLineAdditive(
        frame,
        midX,
        midY,
        segment.x1,
        segment.y1,
        segment.color,
        alpha * 0.78,
        this.width,
        this.height,
      );
      alive.push(segment);
    }
    this.segments = alive;
  }

  get segmentCount() {
    return this.segments.length;
  }
}

export class KineticTrailSystem {
  constructor(config) {
    this.width = config.renderWidth;
    this.height = config.renderHeight;
    this.fps = config.fps;
    this.intensity = config.intensity;
    this.trailDensity = config.trailDensity ?? 1;
    this.particles = [];
    this.inactiveFrames = 0;
  }

  reset() {
    this.particles = [];
    this.inactiveFrames = 0;
  }

  updateAndRender(frame, pose, event, frameIndex, random, densityScale = 1) {
    const minimumSpeed = event ? 0.040 : 0.12;
    const anchors = kineticAnchorsAt(pose, this.width, this.height, minimumSpeed);
    this.inactiveFrames = anchors.length > 0 ? 0 : this.inactiveFrames + 1;
    const cleanupRate = this.inactiveFrames > 0 ? 0.34 : 0;
    this.render(frame, cleanupRate);
    if (anchors.length === 0) return;
    const phase = event
      ? clamp((frameIndex - event.startFrame) / Math.max(1, event.frameCount - 1), 0, 1)
      : 0.55;
    const lifecycle = !event ? 0.32 : phase < 0.18 ? 0.52 : phase < 0.42 ? 1 : phase < 0.74 ? 0.78 : 0.42;
    const eventStrength = event?.strength ?? 0.34;

    for (const anchor of anchors) {
      const anchorWeight = anchor.name.includes("wrist") ? 1.55 : 1.05;
      const density = clamp(Math.round(
        (2.8 + anchor.speed * 18) * lifecycle * eventStrength * this.intensity
          * densityScale * this.trailDensity * anchorWeight,
      ), 2, 24);
      const perFrameVx = anchor.vx / this.fps;
      const perFrameVy = anchor.vy / this.fps;
      for (let index = 0; index < density; index += 1) {
        const colorRoll = random();
        const color = event?.type === "overload" && colorRoll > 0.90
          ? PALETTE.signalMagenta
          : colorRoll > 0.72
            ? PALETTE.electricBlue
            : colorRoll < 0.16 ? PALETTE.retroGreen : PALETTE.signalCyan;
        const life = Math.round(this.fps * (0.42 + random() * 0.40));
        this.particles.push({
          x: anchor.x + (random() - 0.5) * 5,
          y: anchor.y + (random() - 0.5) * 5,
          vx: -perFrameVx * (0.34 + random() * 0.30) + (random() - 0.5) * 1.35,
          vy: -perFrameVy * (0.34 + random() * 0.30) + (random() - 0.5) * 1.35,
          life,
          age: 0,
          size: random() > 0.78 ? 2 : 1,
          color,
          energy: clamp(anchor.speed * 2.15 + eventStrength * 0.46, 0.32, 1),
        });
      }
      if (event && anchor.name.includes("wrist")) {
        const coreAlpha = clamp(anchor.speed * 1.25, 0.10, 0.34) * lifecycle * anchor.score;
        drawRectAdditive(
          frame,
          Math.round(anchor.x) - 1,
          Math.round(anchor.y) - 1,
          2,
          2,
          PALETTE.signalCyan,
          coreAlpha,
          this.width,
          this.height,
        );
      }
    }
    if (this.particles.length > 900) this.particles.splice(0, this.particles.length - 900);
  }

  render(frame, cleanupRate = 0) {
    const alive = [];
    for (const particle of this.particles) {
      particle.age += 1 + Math.ceil(particle.life * cleanupRate);
      if (particle.age >= particle.life) continue;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vx = particle.vx * 0.945 + Math.sin((particle.y + particle.age) * 0.075) * 0.095;
      particle.vy = particle.vy * 0.945 + Math.cos((particle.x - particle.age) * 0.065) * 0.075;
      const normalizedAge = particle.age / particle.life;
      const alpha = (1 - normalizedAge) ** 1.85 * particle.energy;
      const x = Math.round(particle.x);
      const y = Math.round(particle.y);
      if (normalizedAge < 0.32) {
        drawRectAdditive(
          frame,
          x - 1,
          y - 1,
          3,
          3,
          particle.color,
          alpha * 0.085,
          this.width,
          this.height,
        );
      }
      drawRectAdditive(
        frame,
        Math.round(x - particle.vx * 1.8),
        Math.round(y - particle.vy * 1.8),
        1,
        1,
        particle.color,
        alpha * 0.48,
        this.width,
        this.height,
      );
      drawRectAdditive(
        frame,
        Math.round(x - particle.vx * 3.4),
        Math.round(y - particle.vy * 3.4),
        1,
        1,
        particle.color,
        alpha * 0.22,
        this.width,
        this.height,
      );
      drawRectAdditive(
        frame,
        x,
        y,
        particle.size,
        particle.size,
        particle.color,
        alpha,
        this.width,
        this.height,
      );
      alive.push(particle);
    }
    this.particles = alive;
  }

  get particleCount() {
    return this.particles.length;
  }
}
class ParticleSystem {
  constructor(frame, previous, event, config, random, geometry, pose) {
    this.width = config.renderWidth;
    this.height = config.renderHeight;
    this.frameIndex = 0;
    this.maxFrames = Math.max(12, Math.round(0.82 * config.fps));
    this.particles = [];
    this.spawn(frame, previous, event, config, random, geometry, pose);
  }

  spawn(frame, previous, event, config, random, geometry, pose) {
    const targetCount = Math.round(300 + config.intensity * 460 * (config.peakField ?? 1));
    const direction = event.direction || 1;
    const eventVectorX = event.vectorX ?? direction;
    const eventVectorY = event.vectorY ?? 0;
    const width = this.width;
    const height = this.height;
    const minX = 0.10;
    const kinetic = kineticAnchorsAt(pose, width, height, 0.035);
    const bodyAnchors = Object.entries(geometry?.points ?? {}).flatMap(([name, point]) =>
      name.includes("eye") || name.includes("ear") || name === "nose"
        ? []
        : [{ name, x: point.x, y: point.y, score: point.score, vx: 0, vy: 0 }]);
    const anchors = [...kinetic, ...bodyAnchors];
    const maxX = 0.90;
    const minY = 0.06;
    const maxY = 0.96;
    let attempts = 0;

    while (this.particles.length < targetCount && attempts < targetCount * 42) {
      attempts += 1;
      const chosenAnchor = anchors.length > 0 && random() < 0.74
        ? anchors[Math.floor(random() * anchors.length)]
        : null;
      const x = chosenAnchor
        ? Math.round(chosenAnchor.x + (random() - 0.5) * 18)
        : Math.floor(width * (minX + random() * Math.max(0.05, maxX - minX)));
      const y = chosenAnchor
        ? Math.round(chosenAnchor.y + (random() - 0.5) * 18)
        : Math.floor(height * (minY + random() * Math.max(0.05, maxY - minY)));
      if (poseFaceProtectionAt(geometry, x, y) > 0.34) continue;
      const index = (y * width + x) * 3;
      const px = clamp(Math.round(x + eventVectorX * 4), 0, width - 1);
      const py = clamp(Math.round(y + eventVectorY * 4), 0, height - 1);
      const edge = Math.abs(lumaAt(frame, index) - lumaAt(frame, (py * width + px) * 3));
      const motion = previous ? Math.abs(lumaAt(frame, index) - lumaAt(previous, index)) : edge;
      if (!chosenAnchor && edge < 22 && motion < 28) continue;

      const colorRoll = random();
      const color = colorRoll < 0.60
        ? PALETTE.signalCyan
        : colorRoll < 0.92
          ? PALETTE.electricBlue
          : PALETTE.alertRed;
      this.particles.push({
        x,
        y,
        originX: x,
        originY: y,
        vx: (x < (geometry?.center?.x ?? width * 0.5) ? -1 : 1)
          * (1.6 + random() * 4.5)
          + eventVectorX * (1.2 + random() * 4.8) + (random() - 0.5) * 1.8
          + (chosenAnchor?.vx ?? 0) / config.fps * 0.16,
        vy: eventVectorY * (1.2 + random() * 4.2) + (random() - 0.5) * 5.8
          + (chosenAnchor?.vy ?? 0) / config.fps * 0.16,
        drag: 0.91 + random() * 0.05,
        size: 1 + Math.floor(random() * 4),
        life: Math.round(this.maxFrames * (0.55 + random() * 0.45)),
        color,
      });
    }
  }

  render(frame) {
    const progress = this.frameIndex / this.maxFrames;
    for (const particle of this.particles) {
      if (this.frameIndex >= particle.life) continue;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vx *= particle.drag;
      particle.vy = particle.vy * particle.drag + Math.sin((particle.x + this.frameIndex) * 0.03) * 0.08;
      const alpha = clamp(1 - this.frameIndex / particle.life, 0, 1) * 0.88;
      drawRectAdditive(
        frame,
        Math.round(particle.x - particle.vx * 1.7),
        Math.round(particle.y - particle.vy * 1.7),
        Math.max(1, particle.size - 1),
        1,
        particle.color,
        alpha * 0.46,
        this.width,
        this.height,
      );
      drawRectAdditive(
        frame,
        Math.round(particle.x - particle.vx * 3.1),
        Math.round(particle.y - particle.vy * 3.1),
        1,
        1,
        particle.color,
        alpha * 0.20,
        this.width,
        this.height,
      );
      drawRectAdditive(
        frame,
        Math.round(particle.x),
        Math.round(particle.y),
        particle.size + (this.frameIndex < 3 ? 2 : 0),
        Math.max(1, Math.ceil(particle.size * 0.55)),
        particle.color,
        alpha,
        this.width,
        this.height,
      );
      if (progress < 0.22) {
        drawRectMultiply(
          frame,
          particle.originX,
          particle.originY,
          particle.size + 2,
          particle.size + 1,
          0.18,
          this.width,
          this.height,
        );
      }
    }
    this.frameIndex += 1;
  }

  get done() {
    return this.frameIndex >= this.maxFrames;
  }
}
function drawLineAdditive(frame, x0, y0, x1, y1, color, alpha, width, height, dash = 1) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let step = 0; step <= steps; step += 1) {
    if (dash > 1 && Math.floor(step / dash) % 2 === 1) continue;
    const t = step / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    if (x < 0 || x >= width || y < 0 || y >= height) continue;
    const index = (y * width + x) * 3;
    frame[index] = clampByte(frame[index] + color[0] * alpha);
    frame[index + 1] = clampByte(frame[index + 1] + color[1] * alpha);
    frame[index + 2] = clampByte(frame[index + 2] + color[2] * alpha);
  }
}
function drawHorizontalLine(frame, y, xStart, xEnd, color, alpha, width) {
  if (y < 0) return;
  for (let x = Math.max(0, xStart); x < Math.min(width, xEnd); x += 1) {
    blendPixel(frame, (y * width + x) * 3, color, alpha);
  }
}

function drawRectAdditive(frame, x, y, w, h, color, alpha, width, height) {
  for (let py = Math.max(0, y); py < Math.min(height, y + h); py += 1) {
    for (let px = Math.max(0, x); px < Math.min(width, x + w); px += 1) {
      const index = (py * width + px) * 3;
      frame[index] = clampByte(frame[index] + color[0] * alpha);
      frame[index + 1] = clampByte(frame[index + 1] + color[1] * alpha);
      frame[index + 2] = clampByte(frame[index + 2] + color[2] * alpha);
    }
  }
}

function drawRectMultiply(frame, x, y, w, h, factor, width, height) {
  for (let py = Math.max(0, y); py < Math.min(height, y + h); py += 1) {
    for (let px = Math.max(0, x); px < Math.min(width, x + w); px += 1) {
      const index = (py * width + px) * 3;
      frame[index] = clampByte(frame[index] * factor);
      frame[index + 1] = clampByte(frame[index + 1] * factor);
      frame[index + 2] = clampByte(frame[index + 2] * factor);
    }
  }
}

function blendPixel(frame, index, color, alpha) {
  const inverse = 1 - alpha;
  frame[index] = clampByte(frame[index] * inverse + color[0] * alpha);
  frame[index + 1] = clampByte(frame[index + 1] * inverse + color[1] * alpha);
  frame[index + 2] = clampByte(frame[index + 2] * inverse + color[2] * alpha);
}

function lumaAt(frame, index) {
  return (frame[index] * 54 + frame[index + 1] * 183 + frame[index + 2] * 19) / 256;
}

function clampByte(value) {
  return value < 0 ? 0 : value > 255 ? 255 : value | 0;
}

