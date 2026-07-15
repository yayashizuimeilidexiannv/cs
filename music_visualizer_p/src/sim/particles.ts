import * as THREE from "three";
import type { VisualUniforms } from "./uniforms";
import { PRESET } from "./uniforms";

const VERT = /* glsl */ `
attribute float aSeed;
attribute float aPhase;
attribute float aLife;
attribute float aHue;

uniform float uTime;
uniform float uR;
uniform float uThickness;
uniform float uRotSpeed;
uniform float uSwirl;
uniform float uVr;
uniform float uNoiseAmp;
uniform float uDPR;
uniform float uKick;
uniform vec4 uModeWeights; // [mode0, mode1, mode2, mode3]

varying float vAlpha;
varying vec3 vColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * valueNoise(p);
    p *= 2.05;
    a *= 0.5;
  }
  return v;
}

vec2 curl2(vec2 p, float t) {
  float e = 0.02;
  float n1 = fbm(p + vec2(0.0, e) + t);
  float n2 = fbm(p - vec2(0.0, e) + t);
  float n3 = fbm(p + vec2(e, 0.0) + t);
  float n4 = fbm(p - vec2(e, 0.0) + t);
  return vec2(n1 - n2, n3 - n4) / (2.0 * e);
}

vec3 getPaletteColor(float h, vec4 weights) {
  float x = fract(h);

  // Palette 0: Electric Blue / Purple / Magenta (Ring Spiral)
  vec3 p0;
  if (x < 0.33) p0 = mix(vec3(0.25, 0.45, 1.0), vec3(0.55, 0.25, 1.0), x / 0.33);
  else if (x < 0.66) p0 = mix(vec3(0.55, 0.25, 1.0), vec3(0.95, 0.2, 0.75), (x - 0.33) / 0.33);
  else p0 = mix(vec3(0.95, 0.2, 0.75), vec3(0.75, 0.9, 1.0), (x - 0.66) / 0.34);

  // Palette 1: Ice Blue / Cyan / Deep Indigo (Vertical Flow)
  vec3 p1;
  if (x < 0.33) p1 = mix(vec3(0.0, 0.35, 0.75), vec3(0.1, 0.7, 0.9), x / 0.33);
  else if (x < 0.66) p1 = mix(vec3(0.1, 0.7, 0.9), vec3(0.02, 0.1, 0.35), (x - 0.33) / 0.33);
  else p1 = mix(vec3(0.02, 0.1, 0.35), vec3(0.55, 0.9, 1.0), (x - 0.66) / 0.34);

  // Palette 2: Gold / Fire / Magenta (Explosive Crown)
  vec3 p2;
  if (x < 0.33) p2 = mix(vec3(0.9, 0.1, 0.5), vec3(1.0, 0.4, 0.1), x / 0.33);
  else if (x < 0.66) p2 = mix(vec3(1.0, 0.4, 0.1), vec3(0.95, 0.8, 0.15), (x - 0.33) / 0.33);
  else p2 = mix(vec3(0.95, 0.8, 0.15), vec3(1.0, 0.95, 0.9), (x - 0.66) / 0.34);

  // Palette 3: Deep Violet / Electric Blue / Lavender (Butterfly Orbits)
  vec3 p3;
  if (x < 0.33) p3 = mix(vec3(0.25, 0.05, 0.65), vec3(0.5, 0.15, 0.9), x / 0.33);
  else if (x < 0.66) p3 = mix(vec3(0.5, 0.15, 0.9), vec3(0.05, 0.45, 0.95), (x - 0.33) / 0.33);
  else p3 = mix(vec3(0.05, 0.45, 0.95), vec3(0.75, 0.45, 0.95), (x - 0.66) / 0.34);

  return p0 * weights.x + p1 * weights.y + p2 * weights.z + p3 * weights.w;
}

void main() {
  float life = max(0.35, aLife);
  float age = fract(uTime / life + aSeed);
  float ageNorm = age;

  // Group particles into distinct streams or lobes (kaleidoscope segments)
  // We use a combination of mode weights to decide how many streams to emit
  float streams = 8.0; // Default segments (Mode 0)
  if (uModeWeights.y > 0.5) streams = 4.0; // Mode 1: 4 streams
  if (uModeWeights.z > 0.5) streams = 12.0; // Mode 2: 12 streams
  if (uModeWeights.w > 0.5) streams = 6.0; // Mode 3: 6 streams

  // Quantize or concentrate the phase around specific angles
  float angleStep = 6.28318530718 / streams;
  float streamIndex = floor(aPhase / angleStep);
  float streamAngle = streamIndex * angleStep;
  
  // Mix between uniform distribution and concentrated streams based on a parameter
  // We want highly concentrated streams to get those sharp wispy lines!
  float concentration = 0.92; // 0.0 is uniform, 1.0 is perfectly sharp lines
  float phaseOffset = (aPhase - streamAngle) - angleStep * 0.5;
  float concentratedPhase = streamAngle + angleStep * 0.5 + phaseOffset * (1.0 - concentration);

  float theta = concentratedPhase + uRotSpeed * uTime * (0.7 + aSeed * 0.3);
  float radialJitter = (hash21(vec2(aSeed, 2.1)) - 0.5) * uThickness;
  float r = uR + radialJitter + ageNorm * uVr * (0.55 + uKick * 0.35);

  // Apply dynamic shape deformations based on mode weights
  // Mode 1 (Vertical Flow): stretch vertically
  r *= (1.0 + 0.45 * abs(sin(theta)) * uModeWeights.y);

  // Mode 3 (Butterfly Orbits): diagonal butterfly lobes
  r *= (1.0 + 0.38 * sin(2.0 * theta) * uModeWeights.w);

  // Keep a dark core — never fill radius below ~0.08
  r = max(r, 0.08);

  vec2 pos = vec2(cos(theta), sin(theta)) * r;

  // Mode 1 (Vertical Flow): drift upwards smoothly
  pos.y += ageNorm * 0.22 * uModeWeights.y;

  // Spiral swirl along lifetime using uSwirl!
  float swirl = ageNorm * uSwirl;
  float cs = cos(swirl);
  float sn = sin(swirl);
  pos = mat2(cs, -sn, sn, cs) * pos;

  vec2 curl = curl2(pos * 3.2 + aSeed, uTime * 0.35);
  pos += curl * uNoiseAmp * (0.4 + ageNorm);

  // Slight filament stretch along tangential direction
  vec2 tang = vec2(-pos.y, pos.x);
  float tl = length(tang);
  if (tl > 1e-5) tang /= tl;
  pos += tang * (hash21(vec2(aSeed, ageNorm)) - 0.5) * 0.02;

  float z = (hash21(vec2(aSeed, 9.3)) - 0.5) * 0.08;

  vec4 mv = modelViewMatrix * vec4(pos, z, 1.0);
  gl_Position = projectionMatrix * mv;

  // Sparks vs Dust
  bool isSpark = hash21(vec2(aSeed, 7.7)) > 0.92;

  float size = mix(2.5, 0.8, ageNorm);
  if (isSpark) {
    size = mix(5.5, 2.0, ageNorm) * (1.0 + uKick * 0.8);
  }
  gl_PointSize = max(1.0, size * uDPR);

  vAlpha = pow(1.0 - ageNorm, 1.35) * (0.55 + 0.45 * hash21(vec2(aSeed, 4.4)));
  if (isSpark) {
    vAlpha = pow(1.0 - ageNorm, 0.8) * (0.8 + 0.2 * hash21(vec2(aSeed, 4.4)));
  }

  // Color
  vColor = getPaletteColor(aHue + ageNorm * 0.15 + uKick * 0.08, uModeWeights);
  if (isSpark) {
    vColor = mix(vColor, vec3(1.0, 1.0, 1.0), 0.85);
  } else {
    vColor = mix(vColor, vec3(1.0, 1.0, 1.0), uModeWeights.z * pow(1.0 - ageNorm, 1.8) * 0.9);
  }
  
  vColor *= 0.65 + 0.55 * (1.0 - ageNorm);
}
`;

const FRAG = /* glsl */ `
precision highp float;
varying float vAlpha;
varying vec3 vColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float soft = exp(-d * 3.2) * (1.0 - d);
  vec3 col = vColor * soft;
  float a = soft * vAlpha;
  gl_FragColor = vec4(col, a);
}
`;

export class RingParticles {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;

  constructor(count = PRESET.particleCount) {
    const geo = new THREE.BufferGeometry();
    const seeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const lives = new Float32Array(count);
    const hues = new Float32Array(count);
    const dummy = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      seeds[i] = Math.random();
      phases[i] = Math.random() * Math.PI * 2;
      lives[i] = 1.8 + Math.random() * 2.4;
      hues[i] = Math.random();
      dummy[i * 3] = 0;
      dummy[i * 3 + 1] = 0;
      dummy[i * 3 + 2] = 0;
    }

    geo.setAttribute("position", new THREE.BufferAttribute(dummy, 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
    geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
    geo.setAttribute("aLife", new THREE.BufferAttribute(lives, 1));
    geo.setAttribute("aHue", new THREE.BufferAttribute(hues, 1));

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uR: { value: 0.25 },
        uThickness: { value: 0.04 },
        uRotSpeed: { value: 1.0 },
        uSwirl: { value: 1.8 },
        uVr: { value: 0.25 },
        uNoiseAmp: { value: 0.12 },
        uDPR: { value: 1 },
        uKick: { value: 0 },
        uModeWeights: { value: new THREE.Vector4(1, 0, 0, 0) },
      },
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
  }

  update(time: number, u: VisualUniforms, dpr: number): void {
    const m = this.material.uniforms;
    m.uTime.value = time;
    m.uR.value = u.ringRadius;
    m.uThickness.value = u.ringThickness;
    m.uRotSpeed.value = 0.85 + u.mid * 0.45;
    m.uSwirl.value = u.swirl;
    m.uVr.value = u.outSpeed;
    m.uNoiseAmp.value = u.noiseAmp;
    m.uDPR.value = Math.min(2.5, dpr);
    m.uKick.value = u.kick;
    (m.uModeWeights.value as THREE.Vector4).set(
      u.modeWeights[0],
      u.modeWeights[1],
      u.modeWeights[2],
      u.modeWeights[3]
    );
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
