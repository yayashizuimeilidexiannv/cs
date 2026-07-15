import * as THREE from "three";
import { FullscreenPass, createRT } from "./fullscreen";
import { PRESET } from "../sim/uniforms";

const BRIGHT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform float uThreshold;
varying vec2 vUv;

void main() {
  vec3 c = texture2D(tMap, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float k = smoothstep(uThreshold, uThreshold + 0.18, l);
  gl_FragColor = vec4(c * k, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform vec2 uDirection;
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
  vec2 off = uDirection * uTexel;
  vec3 sum = texture2D(tMap, vUv).rgb * 0.227027;
  sum += texture2D(tMap, vUv + off * 1.384615).rgb * 0.316216;
  sum += texture2D(tMap, vUv - off * 1.384615).rgb * 0.316216;
  sum += texture2D(tMap, vUv + off * 3.230769).rgb * 0.070270;
  sum += texture2D(tMap, vUv - off * 3.230769).rgb * 0.070270;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const COMBINE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform sampler2D tBlur;
uniform vec3 uGlowColor;
uniform float uIntensity;
varying vec2 vUv;

void main() {
  vec3 base = texture2D(tSrc, vUv).rgb;
  vec3 glow = texture2D(tBlur, vUv).rgb * uGlowColor * uIntensity;
  vec3 outc = base + glow;
  outc = outc / (1.0 + outc * 0.35);
  gl_FragColor = vec4(outc, 1.0);
}
`;

export class BloomPass {
  private readonly bright: FullscreenPass;
  private readonly blur: FullscreenPass;
  private readonly combine: FullscreenPass;
  private rtBright: THREE.WebGLRenderTarget | null = null;
  private rtA: THREE.WebGLRenderTarget | null = null;
  private rtB: THREE.WebGLRenderTarget | null = null;
  private w = 0;
  private h = 0;
  private readonly iterations: number;

  constructor(iterations = 5) {
    this.iterations = iterations;
    this.bright = new FullscreenPass(BRIGHT_FRAG, {
      tMap: { value: null },
      uThreshold: { value: 0.42 },
    });
    this.blur = new FullscreenPass(BLUR_FRAG, {
      tMap: { value: null },
      uDirection: { value: new THREE.Vector2(1, 0) },
      uTexel: { value: new THREE.Vector2(1, 1) },
    });
    this.combine = new FullscreenPass(COMBINE_FRAG, {
      tSrc: { value: null },
      tBlur: { value: null },
      uGlowColor: {
        value: new THREE.Vector3(PRESET.glowColor.r, PRESET.glowColor.g, PRESET.glowColor.b),
      },
      uIntensity: { value: 0.55 },
    });
  }

  resize(w: number, h: number): void {
    const bw = Math.max(1, Math.floor(w * 0.5));
    const bh = Math.max(1, Math.floor(h * 0.5));
    if (bw === this.w && bh === this.h && this.rtBright) return;
    this.w = bw;
    this.h = bh;
    this.rtBright?.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
    this.rtBright = createRT(bw, bh);
    this.rtA = createRT(bw, bh);
    this.rtB = createRT(bw, bh);
  }

  render(
    renderer: THREE.WebGLRenderer,
    src: THREE.Texture,
    target: THREE.WebGLRenderTarget | null,
    threshold: number,
    intensity: number,
    glowColor?: [number, number, number] | THREE.Color | { r: number; g: number; b: number },
  ): void {
    if (!this.rtBright || !this.rtA || !this.rtB) return;

    this.bright.material.uniforms.tMap.value = src;
    this.bright.material.uniforms.uThreshold.value = threshold;
    this.bright.render(renderer, this.rtBright);

    const texel = this.blur.material.uniforms.uTexel.value as THREE.Vector2;
    texel.set(1 / this.w, 1 / this.h);

    let read: THREE.WebGLRenderTarget = this.rtBright;
    let write: THREE.WebGLRenderTarget = this.rtA;

    for (let i = 0; i < this.iterations; i++) {
      const horizontal = i % 2 === 0;
      (this.blur.material.uniforms.uDirection.value as THREE.Vector2).set(
        horizontal ? 1 : 0,
        horizontal ? 0 : 1,
      );
      this.blur.material.uniforms.tMap.value = read.texture;
      this.blur.render(renderer, write);
      if (i === 0) {
        read = this.rtA;
        write = this.rtB;
      } else {
        const tmp = read;
        read = write;
        write = tmp;
      }
    }

    if (glowColor) {
      const uGC = this.combine.material.uniforms.uGlowColor.value as THREE.Vector3;
      if (Array.isArray(glowColor)) {
        uGC.set(glowColor[0], glowColor[1], glowColor[2]);
      } else if (glowColor instanceof THREE.Color) {
        uGC.set(glowColor.r, glowColor.g, glowColor.b);
      } else if (typeof glowColor === "object" && "r" in glowColor && "g" in glowColor && "b" in glowColor) {
        uGC.set(glowColor.r, glowColor.g, glowColor.b);
      }
    }

    this.combine.material.uniforms.tSrc.value = src;
    this.combine.material.uniforms.tBlur.value = read.texture;
    this.combine.material.uniforms.uIntensity.value = intensity;
    this.combine.render(renderer, target);
  }

  dispose(): void {
    this.bright.dispose();
    this.blur.dispose();
    this.combine.dispose();
    this.rtBright?.dispose();
    this.rtA?.dispose();
    this.rtB?.dispose();
  }
}
