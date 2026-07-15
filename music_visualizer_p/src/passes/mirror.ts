import * as THREE from "three";
import { FullscreenPass } from "./fullscreen";

/** Conditional mirror / kaleido — segments≈1 means passthrough with optional dark core. */
const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform float uSegments;
uniform float uCore;
uniform float uAbsX;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;

  if (uAbsX > 0.01) {
    p.x = mix(p.x, abs(p.x), clamp(uAbsX, 0.0, 1.0));
  }

  float segs = max(1.0, uSegments);
  if (segs > 1.5) {
    float ang = atan(p.y, p.x);
    float rad = length(p);
    float seg = 6.28318530718 / segs;
    ang = mod(ang, seg);
    ang = abs(ang - seg * 0.5);
    p = vec2(cos(ang), sin(ang)) * rad;
  }

  float rad = length(p);
  vec2 uv = p * 0.5 + 0.5;
  vec3 col = texture2D(tMap, clamp(uv, 0.0, 1.0)).rgb;

  float hole = smoothstep(0.0, uCore, rad);
  col *= hole;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class MirrorPass {
  readonly pass: FullscreenPass;

  constructor() {
    this.pass = new FullscreenPass(FRAG, {
      tMap: { value: null },
      uSegments: { value: 1 },
      uCore: { value: 0.1 },
      uAbsX: { value: 0 },
    });
  }

  render(
    renderer: THREE.WebGLRenderer,
    src: THREE.Texture,
    target: THREE.WebGLRenderTarget,
    segments: number,
    core: number,
    absX = 0,
  ): void {
    const u = this.pass.material.uniforms;
    u.tMap.value = src;
    u.uSegments.value = segments;
    u.uCore.value = core;
    u.uAbsX.value = absX;
    this.pass.render(renderer, target);
  }

  dispose(): void {
    this.pass.dispose();
  }
}
