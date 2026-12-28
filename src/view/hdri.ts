import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { Air, Environment, Rgb } from '../core/environment';
import { HDRI, horizonAir, iblOf, skyUv, sourceOf, type HdriStatus, type SkySource } from '../core/hdri';
import { makeLightDome, useHdri } from './atmosphere';

/** 함께 실은 노을 HDRI. 다 읽기 전이나 읽지 못했을 때는 조용히 절차적 하늘에 맡긴다. */
export class HdriSky {
  status: HdriStatus = 'loading';
  private on = true;
  private map: THREE.Texture | null = null;
  private air: Partial<Air> | null = null;
  private readonly scene = new THREE.Scene();
  private readonly dome = makeLightDome();

  constructor(private readonly pmrem: THREE.PMREMGenerator, ready: () => void) {
    this.scene.add(this.dome.mesh);
    void new HDRLoader().loadAsync(HDRI.url).then((t) => {
      const { data, width, height } = t.image as unknown as { data: Uint16Array; width: number; height: number };
      // 반정밀도 실수는 양수끼리 비트 순서가 곧 크기 순서다
      const clip = THREE.DataUtils.toHalfFloat(HDRI.clip);
      for (let i = 0; i < data.length; i++) if (data[i]! > clip) data[i] = clip;
      this.air = horizonAir((az, el) => {
        const { u, v } = skyUv(az, el);
        const i = (Math.floor((1 - v) * height) * width + Math.floor(u * width)) * 4;
        return [0, 1, 2].map((k) => THREE.DataUtils.fromHalfFloat(data[i + k]!)) as unknown as Rgb;
      });
      this.map = t;
      this.status = 'ready';
      this.use();
      ready();
    }).catch(() => {
      this.status = 'failed';
    });
  }

  get source(): SkySource {
    return sourceOf(this.status, this.on);
  }
  /** 켜고 끈다. 바뀐 뒤 HDRI를 쓰고 있는지 돌려준다. */
  set(on: boolean): boolean {
    this.on = on;
    this.use();
    return this.source === 'hdri';
  }
  private use(): void {
    const live = this.source === 'hdri';
    useHdri(live ? this.map : null, live ? this.air : null);
  }
  /** 이 하늘 아래의 환경맵. setAir가 해의 방향을 정한 뒤에 부른다. 절차적 하늘이면 null. */
  bake(e: Environment): THREE.WebGLRenderTarget | null {
    if (this.source !== 'hdri') return null;
    const { tint, warmth } = iblOf(e);
    this.dome.set(tint, warmth, e.sky.ground);
    return this.pmrem.fromScene(this.scene);
  }
}
