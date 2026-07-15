import * as THREE from "three";

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export function makeFsMaterial(frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: frag,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

export class FullscreenPass {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;

  constructor(frag: string, uniforms: Record<string, THREE.IUniform>) {
    this.material = makeFsMaterial(frag, uniforms);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.scene.add(this.mesh);
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

export function createRT(
  w: number,
  h: number,
  opts: Partial<THREE.RenderTargetOptions> = {},
): THREE.WebGLRenderTarget {
  const base = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    ...opts,
  };
  try {
    return new THREE.WebGLRenderTarget(w, h, {
      ...base,
      type: THREE.HalfFloatType,
    });
  } catch {
    return new THREE.WebGLRenderTarget(w, h, {
      ...base,
      type: THREE.UnsignedByteType,
    });
  }
}
