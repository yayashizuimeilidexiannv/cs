import * as THREE from "three";
import { FullscreenPass } from "./fullscreen";

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tCurrent;
uniform sampler2D tPrev;
uniform float uTheta;
uniform float uLambda;
uniform float uScale;
varying vec2 vUv;

void main() {
  vec2 uv = vUv - 0.5;
  float c = cos(uTheta);
  float s = sin(uTheta);
  uv = mat2(c, -s, s, c) * uv;
  uv *= uScale;
  uv += 0.5;

  vec4 prev = vec4(0.0);
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
    prev = texture2D(tPrev, uv) * uLambda;
  }
  vec4 cur = texture2D(tCurrent, vUv);
  // Additive feedback — filament spiral trails
  gl_FragColor = cur + prev;
}
`;

export class FeedbackPass {
  readonly pass: FullscreenPass;

  constructor() {
    this.pass = new FullscreenPass(FRAG, {
      tCurrent: { value: null },
      tPrev: { value: null },
      uTheta: { value: -0.045 },
      uLambda: { value: 0.94 },
      uScale: { value: 1.0015 },
    });
  }

  render(
    renderer: THREE.WebGLRenderer,
    current: THREE.Texture,
    prev: THREE.Texture,
    target: THREE.WebGLRenderTarget,
    theta: number,
    lambda: number,
    scale: number,
  ): void {
    const u = this.pass.material.uniforms;
    u.tCurrent.value = current;
    u.tPrev.value = prev;
    u.uTheta.value = theta;
    u.uLambda.value = lambda;
    u.uScale.value = scale;
    this.pass.render(renderer, target);
  }

  dispose(): void {
    this.pass.dispose();
  }
}
