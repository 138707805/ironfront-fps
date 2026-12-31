import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { EnvId } from '../core/environment';
import type { Tier } from '../core/quality';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, string> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });

/** 밝은 부분만 1/4 해상도로 뽑는다 */
const BRIGHT = /* glsl */ `
uniform sampler2D map; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) c += texture2D(map, vUv + (vec2(float(i & 1), float(i >> 1)) * 2.0 - 1.0) * uTexel).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * smoothstep(0.78, 1.0, l), 1.0);
}`;

const BLUR = /* glsl */ `
uniform sampler2D map; uniform vec2 uStep; varying vec2 vUv;
void main() {
  // 선형 보간을 이용한 9탭 가우시안 (표본 5개)
  vec3 c = texture2D(map, vUv).rgb * 0.227027;
  c += (texture2D(map, vUv + uStep * 1.384615).rgb + texture2D(map, vUv - uStep * 1.384615).rgb) * 0.316216;
  c += (texture2D(map, vUv + uStep * 3.230769).rgb + texture2D(map, vUv - uStep * 3.230769).rgb) * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}`;

/** 블룸 합성 + 빛줄기 + 필름 톤 + 비네트 + 입자 */
const GRADE = /* glsl */ `
uniform sampler2D map, bloom;
uniform vec2 uTexel;
uniform vec3 uSun;   // 화면 위 태양 위치(uv)와 빛줄기 세기
uniform vec4 uLook;  // 블룸, 채도, 대비, 입자
uniform vec3 uShadow, uLight;
uniform float uTime;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 d = vUv - 0.5;
  float edge = dot(d, d);
  vec3 c = texture2D(map, vUv).rgb;
#ifdef FULL
  // 가장자리 색수차와 약한 선명화
  vec2 ca = d * edge * 0.007;
  c.r = texture2D(map, vUv + ca).r;
  c.b = texture2D(map, vUv - ca).b;
  vec3 around = texture2D(map, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(map, vUv - vec2(uTexel.x, 0.0)).rgb
    + texture2D(map, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(map, vUv - vec2(0.0, uTexel.y)).rgb;
  c = max(c + (c - around * 0.25) * 0.35, 0.0);
  if (uSun.z > 0.0) {
    // 태양 쪽으로 밝은 화소를 끌어와 빛줄기를 만든다
    vec2 to = (uSun.xy - vUv) / 12.0 * 0.85;
    vec2 p = vUv + to * hash(gl_FragCoord.xy);
    vec3 rays = vec3(0.0);
    float w = 1.0;
    for (int i = 0; i < 12; i++) { rays += texture2D(bloom, p).rgb * w; p += to; w *= 0.9; }
    c += rays * uSun.z * 0.04;
  }
#endif
  vec3 glow = texture2D(bloom, vUv).rgb;
  c += glow * uLook.x;
  // 필름 톤: 채도를 낮추고, 어두운 곳은 차갑게 밝은 곳은 따뜻하게
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, uLook.y);
  c *= mix(uShadow, uLight, smoothstep(0.0, 0.75, l));
  c = clamp((c - 0.5) * uLook.z + 0.5, 0.0, 1.0);
  c = c * c * (3.0 - 2.0 * c) * 0.35 + c * 0.65;
  c *= 1.0 - smoothstep(0.12, 0.62, edge) * 0.42;
  c += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * uLook.w * (1.0 - l * 0.6);
  gl_FragColor = vec4(c, 1.0);
}`;

/** 화면 톤. 프리셋마다 다른 필름 느낌을 낸다. */
export interface Look {
  bloom: number;
  saturation: number;
  contrast: number;
  grain: number;
  /** 어두운 곳과 밝은 곳에 곱하는 색 */
  shadow: number;
  light: number;
  /** 태양 빛줄기 세기 */
  rays: number;
}

export const LOOKS: Record<EnvId, Look> = {
  overcast: { bloom: 0.25, saturation: 0.76, contrast: 1.08, grain: 0.035, shadow: 0xeef3ff, light: 0xfffbf4, rays: 0 },
  dusk: { bloom: 0.32, saturation: 0.8, contrast: 1.1, grain: 0.04, shadow: 0xe6eeff, light: 0xfff2e2, rays: 1 },
  night: { bloom: 0.6, saturation: 0.82, contrast: 1.1, grain: 0.05, shadow: 0xe4ecff, light: 0xfff6ea, rays: 0.3 },
};

const size = new THREE.Vector2();

/**
 * 완성된 화면을 텍스처로 복사해 한 번 더 그리는 후처리.
 * 장면은 지금처럼 화면에 바로 그리므로 안개·하늘의 화면 기준 색이 그대로 유지된다.
 */
export class Post {
  private frame = new THREE.FramebufferTexture(1, 1);
  private readonly a = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly b = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly bright = pass(BRIGHT, { map: { value: null }, uTexel: { value: new THREE.Vector2() } });
  private readonly blur = pass(BLUR, { map: { value: null }, uStep: { value: new THREE.Vector2() } });
  private readonly grade: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  private bloom = 0;
  private on = true;

  constructor() {
    this.grade = pass(GRADE, {
      map: { value: null }, bloom: { value: this.a.texture }, uTexel: { value: new THREE.Vector2() },
      uSun: { value: new THREE.Vector3() }, uLook: { value: new THREE.Vector4() },
      uShadow: { value: new THREE.Color() }, uLight: { value: new THREE.Color() }, uTime: { value: 0 },
    });
  }

  setQuality(t: Tier): void {
    if (t.film !== ('FULL' in this.grade.defines)) {
      this.grade.defines = t.film ? { FULL: '' } : {};
      this.grade.needsUpdate = true;
    }
    this.on = t.bloom;
    this.grade.uniforms.uLook!.value.x = t.bloom ? this.bloom : 0;
  }

  setLook(k: Look): void {
    const u = this.grade.uniforms;
    this.bloom = k.bloom;
    u.uLook!.value.set(this.on ? k.bloom : 0, k.saturation, k.contrast, k.grain);
    // 화면(sRGB) 값에 그대로 곱하는 색이라 색공간 변환을 하지 않는다
    u.uShadow!.value.setHex(k.shadow, THREE.LinearSRGBColorSpace);
    u.uLight!.value.setHex(k.light, THREE.LinearSRGBColorSpace);
    u.uSun!.value.z = k.rays;
  }

  /** sun: 화면 위 태양의 uv. 화면 뒤에 있으면 null. */
  render(r: THREE.WebGLRenderer, time: number, sun: THREE.Vector2 | null): void {
    r.getDrawingBufferSize(size);
    if (this.frame.image.width !== size.x || this.frame.image.height !== size.y) {
      this.frame.dispose();
      this.frame = new THREE.FramebufferTexture(size.x, size.y);
      this.frame.minFilter = this.frame.magFilter = THREE.LinearFilter;
      const [w, h] = [Math.ceil(size.x / 4), Math.ceil(size.y / 4)];
      this.a.setSize(w, h);
      this.b.setSize(w, h);
    }
    r.copyFramebufferToTexture(this.frame);
    const draw = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void => {
      this.quad.material = m;
      r.setRenderTarget(to);
      this.quad.render(r);
    };
    if (this.on) {
      this.bright.uniforms.map!.value = this.frame;
      this.bright.uniforms.uTexel!.value.set(1 / size.x, 1 / size.y);
      draw(this.bright, this.a);
      // 좁게 한 번, 넓게 한 번 번지게 한다
      for (const wide of [1, 2.4]) {
        this.blur.uniforms.map!.value = this.a.texture;
        this.blur.uniforms.uStep!.value.set(wide / this.a.width, 0);
        draw(this.blur, this.b);
        this.blur.uniforms.map!.value = this.b.texture;
        this.blur.uniforms.uStep!.value.set(0, wide / this.a.height);
        draw(this.blur, this.a);
      }
    }
    const u = this.grade.uniforms;
    u.map!.value = this.frame;
    u.uTexel!.value.set(1 / size.x, 1 / size.y);
    u.uTime!.value = time;
    const rays = u.uSun!.value as THREE.Vector3;
    const keep = rays.z;
    // 태양이 화면 밖으로 나가면 빛줄기가 서서히 사라진다
    if (sun) rays.set(sun.x, sun.y, keep * (1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(sun.x - 0.5), Math.abs(sun.y - 0.5)), 0.5, 1.1)));
    else rays.z = 0;
    draw(this.grade, null);
    rays.z = keep;
  }
}
