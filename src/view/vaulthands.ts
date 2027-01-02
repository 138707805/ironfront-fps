import * as THREE from 'three';
import type { Vault } from '../core/vault';

const p = new THREE.Vector3();

/** 뛰어넘는 동안 창틀을 짚는 두 손. 총은 그동안 아래로 내린다. 본편과 노르망디 편이 저마다의 장갑을 넘겨 준다. */
export class VaultHands {
  private readonly root = new THREE.Group();

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly left: THREE.Mesh, private readonly right: THREE.Mesh) {
    this.root.add(left, right);
    this.root.visible = false;
    camera.add(this.root);
  }
  /** 총을 그린 뒤에 부른다. cam은 세상을 보는 카메라다. */
  update(vault: Vault | null, cam: THREE.PerspectiveCamera): void {
    const k = vault?.grip ?? 0;
    // 총이 달린 축은 손 카메라의 첫 자식이다
    const gun = this.camera.children[0]!;
    gun.position.y = -0.36 * k;
    gun.rotation.x = -0.5 * k;
    this.root.visible = k > 0.01;
    if (!vault || !this.root.visible) return;
    const { edge, dx, dz } = vault.plan;
    // 세워 든 좁은 화면에서도 두 손이 화면 안에 든다
    const tall = Math.tan((this.camera.fov * Math.PI) / 360);
    for (const [hand, side] of [[this.left, -1], [this.right, 1]] as const) {
      // 넘는 방향의 오른쪽은 (-dz, dx)다
      cam.worldToLocal(p.set(edge.x - dz * side * 0.27 + dx * 0.06, edge.y + 0.04, edge.z + dx * side * 0.27 + dz * 0.06));
      // 몸이 창틀을 지나가면 손은 화면 아래 끝에 남아 민다
      const z = -Math.min(0.62, Math.max(0.34, -p.z));
      hand.position.set(Math.min(-z * tall * this.camera.aspect * 0.72, 0.3, Math.max(0.1, p.x * side)) * side, Math.max(p.y, z * tall * 0.6) - (1 - k) * 0.3, z);
      hand.rotation.z = side * -0.12;
    }
  }
}
