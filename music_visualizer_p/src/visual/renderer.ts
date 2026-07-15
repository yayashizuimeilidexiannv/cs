import * as THREE from "three";
import { RingParticles } from "../sim/particles";
import type { VisualUniforms } from "../sim/uniforms";
import { createRT } from "../passes/fullscreen";
import { FeedbackPass } from "../passes/feedback";
import { RgbaDelayPass } from "../passes/rgbaDelay";
import { PrismPass } from "../passes/prism";
import { GlitchPass } from "../passes/glitch";
import { MirrorPass } from "../passes/mirror";
import { BloomPass } from "../passes/bloom";

/**
 * Particles → Feedback → RGBA Delay → Prism → Glitch → Mirror → Bloom → Screen
 */
export class YykshRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.OrthographicCamera;
  private readonly particles: RingParticles;
  private readonly feedback = new FeedbackPass();
  private readonly rgbaDelay = new RgbaDelayPass();
  private readonly prism = new PrismPass();
  private readonly glitch = new GlitchPass();
  private readonly mirror = new MirrorPass();
  private readonly bloom = new BloomPass(6);

  private rtScene: THREE.WebGLRenderTarget | null = null;
  private rtFbA: THREE.WebGLRenderTarget | null = null;
  private rtFbB: THREE.WebGLRenderTarget | null = null;
  private rtRgb: THREE.WebGLRenderTarget | null = null;
  private rtPrism: THREE.WebGLRenderTarget | null = null;
  private rtGlitch: THREE.WebGLRenderTarget | null = null;
  private rtSym: THREE.WebGLRenderTarget | null = null;
  private fbFlip = false;
  private w = 0;
  private h = 0;
  private time = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.autoClear = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const aspect = 1;
    const view = 0.62;
    this.camera = new THREE.OrthographicCamera(
      -view * aspect,
      view * aspect,
      view,
      -view,
      0.01,
      10,
    );
    this.camera.position.z = 2;

    this.particles = new RingParticles();
    this.scene.add(this.particles.points);
    this.scene.background = new THREE.Color(0x000000);
  }

  resize(cssW: number, cssH: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cssW, cssH, false);

    const aspect = cssW / Math.max(1, cssH);
    const view = 0.62;
    this.camera.left = -view * aspect;
    this.camera.right = view * aspect;
    this.camera.top = view;
    this.camera.bottom = -view;
    this.camera.updateProjectionMatrix();

    this.rtScene?.dispose();
    this.rtFbA?.dispose();
    this.rtFbB?.dispose();
    this.rtRgb?.dispose();
    this.rtPrism?.dispose();
    this.rtGlitch?.dispose();
    this.rtSym?.dispose();

    this.rtScene = createRT(w, h);
    this.rtFbA = createRT(w, h);
    this.rtFbB = createRT(w, h);
    this.rtRgb = createRT(w, h);
    this.rtPrism = createRT(w, h);
    this.rtGlitch = createRT(w, h);
    this.rtSym = createRT(w, h);

    this.rgbaDelay.resize(w, h);
    this.bloom.resize(w, h);

    this.renderer.setRenderTarget(this.rtFbA);
    this.renderer.clear();
    this.renderer.setRenderTarget(this.rtFbB);
    this.renderer.clear();
    this.renderer.setRenderTarget(null);
  }

  render(dt: number, u: VisualUniforms): void {
    if (
      !this.rtScene ||
      !this.rtFbA ||
      !this.rtFbB ||
      !this.rtRgb ||
      !this.rtPrism ||
      !this.rtGlitch ||
      !this.rtSym
    ) {
      return;
    }

    this.time += dt;
    const dpr = this.renderer.getPixelRatio();
    this.particles.update(this.time, u, dpr);

    // Pass0 — particles
    this.renderer.setRenderTarget(this.rtScene);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    // Pass1 — Feedback silk
    const prev = this.fbFlip ? this.rtFbB : this.rtFbA;
    const next = this.fbFlip ? this.rtFbA : this.rtFbB;
    this.feedback.render(
      this.renderer,
      this.rtScene.texture,
      prev.texture,
      next,
      u.feedbackTheta,
      u.feedbackLambda,
      u.feedbackScale,
    );
    this.fbFlip = !this.fbFlip;

    // Pass2 — RGBA Delay (temporal chroma)
    this.rgbaDelay.render(this.renderer, next.texture, this.rtRgb, u.delayWet);

    // Pass3 — Spatial prism CA
    this.prism.render(
      this.renderer,
      this.rtRgb.texture,
      this.rtPrism,
      u.prismAmount,
      this.w,
      this.h,
    );

    // Pass4 — Glitch shear
    this.glitch.render(
      this.renderer,
      this.rtPrism.texture,
      this.rtGlitch,
      u.glitchAmount,
      this.time,
    );

    // Pass5 — Conditional mirror / kaleido + dark core
    this.mirror.render(
      this.renderer,
      this.rtGlitch.texture,
      this.rtSym,
      u.kaleidoSegments,
      u.mirrorCore,
      u.mirrorAbsX,
    );

    // Pass6 — Bloom → screen
    this.bloom.render(
      this.renderer,
      this.rtSym.texture,
      null,
      u.bloomThreshold,
      u.bloomIntensity,
      u.glowColor,
    );
  }

  dispose(): void {
    this.particles.dispose();
    this.feedback.dispose();
    this.rgbaDelay.dispose();
    this.prism.dispose();
    this.glitch.dispose();
    this.mirror.dispose();
    this.bloom.dispose();
    this.rtScene?.dispose();
    this.rtFbA?.dispose();
    this.rtFbB?.dispose();
    this.rtRgb?.dispose();
    this.rtPrism?.dispose();
    this.rtGlitch?.dispose();
    this.rtSym?.dispose();
    this.renderer.dispose();
  }
}
