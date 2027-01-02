import * as THREE from 'three';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
let shown = '';

/** 그리기에 탈이 난 원인을 화면 위 배너로 알린다. 같은 원인은 닫으면 다시 뜨지 않는다. null이면 거둔다. */
export function fault(cause: string | null): void {
  if (cause === shown) return;
  shown = cause ?? '';
  const el = $('gl-fault');
  el.hidden = !cause;
  if (!cause) return;
  console.warn(`화면 그리기 오류: ${cause}`);
  $('gl-fault-why').textContent = cause.slice(0, 220);
}
const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** WebGL을 연다. 고른 설정을 거절하는 기기는 가장 가벼운 설정으로 한 번 더 열고, 그래도 안 되면 원인을 띄운다. */
export function openRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  try {
    return new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    try {
      return new THREE.WebGLRenderer({ canvas });
    } catch (e) {
      fault(`WebGL을 시작할 수 없습니다 · ${why(e)}`);
      throw e;
    }
  }
}

/** 셰이더가 깨졌을 때 대신 입히는 재질. 비치거나 빛을 더하는 것은 불투명하게 덮지 않게 감춘다. */
export function plainOf(m: THREE.Material): THREE.Material {
  const color = (m as THREE.MeshLambertMaterial).color?.getHex() ?? 0x8b979c;
  return new THREE.MeshBasicMaterial({ color, vertexColors: m.vertexColors, side: m.side, fog: false, toneMapped: false, visible: !m.transparent && m.blending === THREE.NormalBlending });
}

/** 셰이더 오류와 끊긴 그래픽 연결을 지켜본다. 깨진 재질은 단순한 것으로 갈아 끼워 장면이 검게 남지 않게 한다. */
export class GlGuard {
  private readonly broken = new Set<WebGLProgram>();
  /** 이번 프레임에 새로 깨진 것 */
  private readonly fresh = new Set<WebGLProgram>();
  private readonly plain = new Map<THREE.Material, THREE.Material>();

  constructor(private readonly r: THREE.WebGLRenderer, hooks: { lost(): void; restored(): void }) {
    r.debug.onShaderError = (gl, program, vertex, fragment) => {
      // 연결이 끊긴 동안에는 모든 셰이더가 실패로 읽힌다
      if (gl.isContextLost()) return;
      this.broken.add(program);
      this.fresh.add(program);
      const log = [gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program)].find((s) => s?.trim());
      fault(`셰이더를 만들지 못해 단순한 그림으로 바꿨습니다 · ${log?.trim() ?? '기록 없음'}`);
    };
    r.domElement.addEventListener('webglcontextlost', () => {
      fault('그래픽 연결이 끊겼습니다 · 되살리는 중입니다. 계속 멈춰 있으면 새로고침하세요');
      hooks.lost();
    });
    r.domElement.addEventListener('webglcontextrestored', () => {
      this.broken.clear();
      fault(null);
      hooks.restored();
    });
  }
  /** 한 프레임을 그린 뒤 부른다. 새로 깨진 셰이더의 주인이 scenes에 없으면(후처리의 것이면) true. */
  mend(...scenes: THREE.Object3D[]): boolean {
    if (!this.broken.size) return false;
    const swap = (m: THREE.Material): THREE.Material => {
      const { program } = (this.r.properties.get(m) as { currentProgram?: { program: WebGLProgram } }).currentProgram ?? {};
      if (!program || !this.broken.has(program)) return m;
      this.fresh.delete(program);
      if (!this.plain.has(m)) this.plain.set(m, plainOf(m));
      return this.plain.get(m)!;
    };
    for (const scene of scenes) scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.material) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
    });
    const stray = this.fresh.size > 0;
    this.fresh.clear();
    return stray;
  }
}
