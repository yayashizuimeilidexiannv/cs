import * as THREE from "three";
import { FullscreenPass } from "./fullscreen";

/** Horizontal shear / band glitch — pulse on kick/snare. */
const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform float uAmount;
uniform float uTime;
uniform vec2 uTexel;
varying vec2 vUv;

float hash11(float n) {
  return fract(sin(n) * 43758.5453);
}

void main() {
  if (uAmount < 0.01) {
    gl_FragColor = texture2D(tMap, vUv);
    return;
  }

  float band = floor(vUv.y * 48.0);
  float h = hash11(band + floor(uTime * 12.0));
  float h2 = hash11(band * 3.1 + uTime * 2.0);

  float shift = 0.0;
  if (h > 0.72) {
    shift = (h2 - 0.5) * 0.08 * uAmount;
  }
  // Occasional wide tear
  if (h > 0.92) {
    shift += (h2 - 0.5) * 0.18 * uAmount;
  }

  vec2 uv = vUv + vec2(shift, 0.0);
  // Mild RGB tear on glitch bands
  float r = texture2D(tMap, clamp(uv + vec2(0.003 * uAmount, 0.0), 0.0, 1.0)).r;
  float g = texture2D(tMap, clamp(uv, 0.0, 1.0)).g;
  float b = texture2D(tMap, clamp(uv - vec2(0.003 * uAmount, 0.0), 0.0, 1.0)).b;

  // Scanline darken
  float scan = 1.0 - 0.08 * uAmount * step(0.5, fract(vUv.y * 240.0));
  gl_FragColor = vec4(vec3(r, g, b) * scan, 1.0);
}
`;

export class GlitchPass {
  readonly pass: FullscreenPass;

  constructor() {
    this.pass = new FullscreenPass(FRAG, {
      tMap: { value: null },
      uAmount: { value: 0 },
      uTime: { value: 0 },
      uTexel: { value: new THREE.Vector2(1, 1) },
    });
  }

  render(
    renderer: THREE.WebGLRenderer,
    src: THREE.Texture,
    target: THREE.WebGLRenderTarget,
    amount: number,
    time: number,
  ): void {
    const u = this.pass.material.uniforms;
    u.tMap.value = src;
    u.uAmount.value = amount;
    u.uTime.value = time;
    this.pass.render(renderer, target);
  }

  dispose(): void {
    this.pass.dispose();
  }
}
