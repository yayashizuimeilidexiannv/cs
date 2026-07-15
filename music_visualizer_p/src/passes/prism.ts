import * as THREE from "three";
import { FullscreenPass } from "./fullscreen";

/** Spatial chromatic aberration / prism — RGB offset by radial distance + luma. */
const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tMap;
uniform float uAmount;
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float rad = length(p);
  float lumaBoost = 0.0;
  vec3 base = texture2D(tMap, vUv).rgb;
  lumaBoost = dot(base, vec3(0.2126, 0.7152, 0.0722));

  float strength = uAmount * (0.35 + rad * 1.1 + lumaBoost * 0.6);
  vec2 dir = rad > 1e-4 ? normalize(p) : vec2(1.0, 0.0);
  // Slight tangential twist for prism feel
  vec2 tang = vec2(-dir.y, dir.x);
  vec2 off = (dir * 1.2 + tang * 0.35) * strength * 0.012;

  float r = texture2D(tMap, clamp(vUv + off, 0.0, 1.0)).r;
  float g = texture2D(tMap, vUv).g;
  float b = texture2D(tMap, clamp(vUv - off, 0.0, 1.0)).b;

  // Extra lateral fringe on bright edges
  float fringe = strength * 0.006;
  r = mix(r, texture2D(tMap, clamp(vUv + vec2(fringe, 0.0), 0.0, 1.0)).r, 0.35);
  b = mix(b, texture2D(tMap, clamp(vUv - vec2(fringe, 0.0), 0.0, 1.0)).b, 0.35);

  gl_FragColor = vec4(r, g, b, 1.0);
}
`;

export class PrismPass {
  readonly pass: FullscreenPass;

  constructor() {
    this.pass = new FullscreenPass(FRAG, {
      tMap: { value: null },
      uAmount: { value: 0.5 },
      uTexel: { value: new THREE.Vector2(1, 1) },
    });
  }

  render(
    renderer: THREE.WebGLRenderer,
    src: THREE.Texture,
    target: THREE.WebGLRenderTarget,
    amount: number,
    w: number,
    h: number,
  ): void {
    const u = this.pass.material.uniforms;
    u.tMap.value = src;
    u.uAmount.value = amount;
    (u.uTexel.value as THREE.Vector2).set(1 / Math.max(1, w), 1 / Math.max(1, h));
    this.pass.render(renderer, target);
  }

  dispose(): void {
    this.pass.dispose();
  }
}
