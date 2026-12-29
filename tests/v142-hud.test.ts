// @ts-expect-error node의 형식 정의는 이 저장소에 없다. 파일을 읽는 데만 쓴다.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ARMADA, DRIFTS, ESCORTS, HORIZON, NEAR } from '../src/core/armada';
import { ESCALATION } from '../src/core/atescale';
import { FAR_SHIPS, LSTS, WAVE_BOATS } from '../src/core/landingwave';
import { LandingWaveView } from '../src/view/landingwave';
import { farChuteGeo, farTransportGeo, Swarm } from '../src/view/planes';

const read = (f: string): string => readFileSync(f, 'utf8');
const html = read('index.html');
const css = read('src/style.css');
const readme = read('README.md');
const tris = (g: THREE.BufferGeometry): number => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const NEW = ['src/core/armada.ts', 'src/core/atescale.ts', 'src/core/landingwave.ts', 'src/view/landingwave.ts'];

describe('제10막 단계 표시', () => {
  it('단계, 전술, 재밍 칸이 임무 판 안에 하나씩 있다', () => {
    const aim = html.slice(html.indexOf('data-testid="atk-wave"') - 80, html.indexOf('id="atk-warn"'));
    for (const id of ['atk-stage', 'atk-tactic', 'atk-jam']) {
      expect(html.split(`data-testid="${id}"`)).toHaveLength(2);
      expect(aim).toContain(`data-testid="${id}"`);
    }
  });
  it('재밍 칸은 재밍이 없는 1단계를 위해 숨은 채 시작한다', () => {
    expect(html).toMatch(/data-testid="atk-jam" hidden/);
  });
  it('전술 안내는 바뀔 때 읽어 준다', () => {
    expect(html).toMatch(/data-testid="atk-tactic" role="status"/);
  });
  it('이전부터 있던 칸은 그대로다', () => {
    for (const id of ['hud', 'fpv', 'reticle', 'sight', 'hit', 'wave', 'targets', 'objective', 'warn', 'drone-mark', 'mine-mark', 'drone-hud', 'mine-hud', 'hp', 'msg', 'rockets', 'reload']) expect(html).toContain(`data-testid="atk-${id}"`);
  });
  it('좁은 화면에서는 단계가 바뀐 직후에만 전술 줄을 띄운다', () => {
    expect(css).toContain('#atk-hud:not(.brief) .tactic');
    expect(css).toContain('#atk-hud.brief .goal');
  });
});

describe('단계 문구', () => {
  it('무엇으로 막을지 단계마다 한 줄로 적는다', () => {
    expect(ESCALATION[0]!.tactic).toContain('드론');
    expect(ESCALATION[1]!.tactic).toMatch(/드론 제한.*로켓.*측면·후면/);
    expect(ESCALATION[2]!.tactic).toMatch(/지뢰.*소이탄/);
  });
  it('짧고 건조하다', () => {
    for (const s of ESCALATION) {
      expect(s.label.length).toBeLessThanOrEqual(16);
      expect(s.tactic.length).toBeLessThanOrEqual(36);
      expect(`${s.label}${s.tactic}${s.alert}`).not.toMatch(/[!?~]/);
    }
  });
  it('2단계와 3단계는 경고가 뜬다', () => {
    expect(ESCALATION.map((s) => !!s.alert)).toEqual([false, true, true]);
  });
});

describe('다수 개체의 그리기 비용', () => {
  it('먼 기체와 먼 낙하산은 삼각형을 아낀 모양이다', () => {
    expect(tris(farTransportGeo())).toBeLessThan(200);
    expect(tris(farChuteGeo(0xffffff))).toBeLessThan(120);
  });
  it('원거리 편대와 낙하산 무리를 다 합쳐도 3만 삼각형을 넘지 않는다', () => {
    expect((ARMADA.length - NEAR.length) * tris(farTransportGeo()) + DRIFTS.length * tris(farChuteGeo(0xffffff))).toBeLessThan(30_000);
    expect(ESCORTS.length * tris(farTransportGeo()) + HORIZON.count * tris(farChuteGeo(0xffffff))).toBeLessThan(30_000);
  });
  it('한 무리를 한 번에 그리고, 넘친 만큼은 버린다', () => {
    const s = new Swarm(farChuteGeo(0xffffff), 3, {});
    s.begin();
    for (let i = 0; i < 5; i++) s.put({ x: i, y: 0, z: 0, yaw: 0 });
    s.end();
    expect(s.mesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(s.mesh.count).toBe(3);
  });
  it('상륙 물결은 정한 수만큼 인스턴스로 그리고, 시계가 멎으면 다 닿은 모습이 된다', () => {
    const g = new THREE.BoxGeometry();
    g.setAttribute('aLife', new THREE.InstancedBufferAttribute(new Float32Array(36), 2));
    const v = new LandingWaveView({ value: 0 }, new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial(), 18));
    v.update(10, 0, true);
    expect(v.counts).toMatchObject({ boats: WAVE_BOATS.length, lst: LSTS.length, farShips: FAR_SHIPS.length });
    let meshes = 0;
    v.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      meshes++;
      expect(o).toBeInstanceOf(THREE.InstancedMesh);
    });
    expect(meshes).toBeLessThanOrEqual(8);
    v.update(60, 0, true);
    expect(v.counts.boats).toBeLessThan(WAVE_BOATS.length);
    expect(v.counts.smoke).toBeGreaterThan(8);
  });
});

describe('새 모듈의 원칙', () => {
  it('바깥 주소도, 파일 텍스처도, 시드 없는 난수도 쓰지 않는다', () => {
    for (const f of NEW) expect(read(f)).not.toMatch(/https?:\/\/|TextureLoader|new Audio\(|Math\.random/);
  });
  it('순수 모듈은 화면을 모른다', () => {
    for (const f of NEW.filter((f) => f.includes('/core/'))) expect(read(f)).not.toMatch(/from '(three|\.\.\/view|\.\.\/ui)/);
  });
  it('의존성은 늘지 않았다', () => {
    expect(Object.keys(JSON.parse(read('package.json')).dependencies)).toEqual(['three']);
  });
});

describe('문서', () => {
  it('README에 새 칸과 훅과 상태가 정확한 이름으로 적혀 있다', () => {
    for (const s of ['## v0.14.2에서 바뀐 것', '`atk-stage`', '`atk-tactic`', '`atk-jam`', '`atkStage(n?)`', '`drop.formation`', '`airdrop.fleet`', '`landing.wave`', '`antitank.escalation`']) expect(readme).toContain(s);
  });
  it('README의 단계 문구가 화면과 같다', () => {
    for (const s of ESCALATION) {
      expect(readme).toContain(s.label);
      expect(readme).toContain(s.tactic);
    }
  });
});
