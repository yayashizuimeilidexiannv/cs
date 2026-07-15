import * as THREE from "three";
import { FullscreenPass } from "./fullscreen";

/** Composite bloom result with faint orthogonal grid (ref image 1). */
const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform float uGrid;
uniform vec2 uResolution;
varying vec2 vUv;

void main() {
  vec3 col = texture2D(tMap, vUv).rgb;
  if (uGrid < 0.001) {
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  vec2 px = vUv * uResolution;
  float line = 0.0;
  // ~48px cells
  float cell = 48.0;
  float gx = abs(mod(px.x, cell) - 0.5);
  float gy = abs(mod(px.y, cell) - 0.5);
  line = max(1.0 - smoothstep(0.0, 1.2, gx), 1.0 - smoothstep(0.0, 1.2, gy));

  vec3 gridCol = vec3(0.15, 0.22, 0.4) * line * uGrid;
  // Keep grid under bright content
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  gridCol *= 1.0 - smoothstep(0.05, 0.35, luma);

  gl_FragColor = vec4(col + gridCol, 1.0);
}
`;

export class GridCompositePass {
  readonly pass: FullscreenPass;

  constructor() {
    this.pass = new FullscreenPass(FRAG, {
      tMap: { value: null },
      uGrid: { value: 0.1 },
      uResolution: { value: new THREE.Vector2(1920, 1080) },
    });
  }

  render(
    renderer: THREE.WebGLRenderer,
    src: THREE.Texture,
    target: THREE.WebGLRenderTarget | null,
    opacity: number,
    w: number,
    h: number,
  ): void {
    const u = this.pass.material.uniforms;
    u.tMap.value = src;
    u.uGrid.value = opacity;
    (u.uResolution.value as THREE.Vector2).set(w, h);
    this.pass.render(renderer, target);
  }

  dispose(): void {
    this.pass.dispose();
  }
}
