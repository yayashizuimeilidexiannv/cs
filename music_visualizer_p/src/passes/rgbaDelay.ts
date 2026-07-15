import * as THREE from "three";
import { FullscreenPass, createRT } from "./fullscreen";
import { PRESET } from "../sim/uniforms";

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform sampler2D tDelayR;
uniform sampler2D tDelayG;
uniform sampler2D tDelayB;
uniform float uWet;
varying vec2 vUv;

void main() {
  vec4 src = texture2D(tSrc, vUv);
  
  // Radial direction from center for spatial chromatic aberration
  vec2 toCenter = vUv - 0.5;
  vec2 dir = normalize(toCenter);
  float dist = length(toCenter);
  
  // Add a coordinate-based shift proportional to distance (radial chromatic aberration)
  // This creates extremely sharp and beautiful red/cyan splits on the edges, matching the images perfectly!
  float shiftAmp = 0.007 * uWet;
  
  vec2 uvR = vUv + dir * shiftAmp * 1.5;
  vec2 uvG = vUv;
  vec2 uvB = vUv - dir * shiftAmp * 1.0;
  
  float r = texture2D(tDelayR, clamp(uvR, 0.0, 1.0)).r;
  float g = texture2D(tDelayG, clamp(uvG, 0.0, 1.0)).g;
  float b = texture2D(tDelayB, clamp(uvB, 0.0, 1.0)).b;
  
  vec3 delayed = vec3(r, g, b);
  
  // Boost chroma of delayed edges slightly to make the colors pop
  delayed = mix(delayed, delayed * vec3(1.25, 0.85, 1.35), 0.45);
  
  gl_FragColor = vec4(mix(src.rgb, delayed, uWet), 1.0);
}
`;

const COPY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(tMap, vUv);
}
`;

export class RgbaDelayPass {
  readonly pass: FullscreenPass;
  private readonly copy: FullscreenPass;
  private frames: THREE.WebGLRenderTarget[] = [];
  private write = 0;
  private w = 1;
  private h = 1;
  private readonly n: number;
  private readonly dR: number;
  private readonly dG: number;
  private readonly dB: number;

  constructor(
    n = PRESET.delayFrames,
    dR = PRESET.delayR,
    dG = PRESET.delayG,
    dB = PRESET.delayB,
  ) {
    this.n = Math.max(n, Math.max(dR, dG, dB) + 1);
    this.dR = dR;
    this.dG = dG;
    this.dB = dB;
    this.pass = new FullscreenPass(FRAG, {
      tSrc: { value: null },
      tDelayR: { value: null },
      tDelayG: { value: null },
      tDelayB: { value: null },
      uWet: { value: 0.85 },
    });
    this.copy = new FullscreenPass(COPY_FRAG, {
      tMap: { value: null },
    });
  }

  resize(w: number, h: number): void {
    if (w === this.w && h === this.h && this.frames.length === this.n) return;
    this.w = w;
    this.h = h;
    for (const f of this.frames) f.dispose();
    this.frames = [];
    for (let i = 0; i < this.n; i++) {
      this.frames.push(createRT(w, h));
    }
    this.write = 0;
  }

  private texAt(delay: number): THREE.Texture {
    const idx = (this.write - delay + this.n * 8) % this.n;
    return this.frames[idx].texture;
  }

  render(
    renderer: THREE.WebGLRenderer,
    src: THREE.Texture,
    target: THREE.WebGLRenderTarget,
    wet: number,
  ): void {
    // Push current into ring buffer
    this.copy.material.uniforms.tMap.value = src;
    this.copy.render(renderer, this.frames[this.write]);

    const u = this.pass.material.uniforms;
    u.tSrc.value = src;
    u.tDelayR.value = this.texAt(this.dR);
    u.tDelayG.value = this.texAt(this.dG);
    u.tDelayB.value = this.texAt(this.dB);
    u.uWet.value = wet;
    this.pass.render(renderer, target);

    this.write = (this.write + 1) % this.n;
  }

  dispose(): void {
    this.pass.dispose();
    this.copy.dispose();
    for (const f of this.frames) f.dispose();
  }
}
