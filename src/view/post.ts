import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Look } from '../core/grading';
import { BLUR as SMEAR, MOTION_GLSL, STILL, tonesOf, type Smear } from '../render/postfx';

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

/** 블룸 합성 + 빛줄기 + 필름 톤 + 스플릿 톤 + 비네트 + 입자. 패스를 늘리지 않고 이 셰이더 하나에서 끝낸다. */
const GRADE = /* glsl */ `
uniform sampler2D map, bloom;
uniform vec2 uTexel;
uniform vec3 uSun;   // 화면 위 태양 위치(uv)와 빛줄기 세기
uniform vec4 uLook;  // 블룸, 채도, 대비, 입자
uniform vec3 uShadow, uLight; // 스플릿 톤: 밝기를 1로 맞춘 곱하는 색
uniform float uTime, uVignette;
uniform float uShock; // 코앞의 폭발: 화면이 겹쳐 번지고 색이 빠진다
uniform float uNvg;   // 야간투시경: 밝기만 남겨 인광 한 색으로 그린다
uniform float uThermal; // 열상: 차가운 곳은 검푸르게 눌러 두고 달아오른 것만 주황에서 흰색으로 띄운다
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
${MOTION_GLSL}
void main() {
  vec2 d = vUv - 0.5;
  float edge = dot(d, d);
  float aspect = uTexel.y / uTexel.x;
  bool moving = uSmear.x > 0.004 || dot(uSmear.yz, uSmear.yz) > 1e-5 || uVeil.y > 0.01;
  vec3 c = moving ? smearFrame(map, vUv - beadShift(vUv, aspect), hash(gl_FragCoord.xy + fract(uTime) * 17.0)) : texture2D(map, vUv).rgb;
#ifdef FULL
  // 가장자리 색수차와 약한 선명화. 번지는 동안에는 번짐을 되돌리지 않게 쉰다.
  if (!moving) {
    vec2 ca = d * edge * 0.007;
    c.r = texture2D(map, vUv + ca).r;
    c.b = texture2D(map, vUv - ca).b;
    vec3 around = texture2D(map, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(map, vUv - vec2(uTexel.x, 0.0)).rgb
      + texture2D(map, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(map, vUv - vec2(0.0, uTexel.y)).rgb;
    c = max(c + (c - around * 0.25) * 0.35, 0.0);
  }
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
  if (uShock > 0.0) {
    vec2 o = d * uShock * 0.07 + vec2(uShock * 0.007, 0.0);
    c = c * 0.4 + (texture2D(map, vUv - o).rgb + texture2D(map, vUv + vec2(o.x, -o.y) * 0.5).rgb) * 0.3;
  }
  c = mix(c, uVeilColor, veilAmount(vUv, aspect));
  vec3 glow = texture2D(bloom, vUv).rgb;
  c += glow * uLook.x;
  // 필름 톤: 채도를 낮추고, 어두운 곳은 차갑게 밝은 곳은 따뜻하게
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, uLook.y * (1.0 - uShock * 0.6));
  // 가운데 밝기는 건드리지 않는다. 두 색이 겹치면 초록이 돈다.
  c *= 1.0 + (uShadow - 1.0) * (1.0 - smoothstep(0.06, 0.42, l)) + (uLight - 1.0) * smoothstep(0.42, 0.8, l);
  // 곱해도 색이 돌지 않는 새까만 곳은 살짝 띄워 청록을 얹는다
  c += (uShadow - 0.6) * 0.022 * (1.0 - smoothstep(0.0, 0.3, l));
  c = clamp((c - 0.5) * uLook.z + 0.5, 0.0, 1.0);
  c = c * c * (3.0 - 2.0 * c) * 0.35 + c * 0.65;
  c *= 1.0 - smoothstep(0.12, 0.62, edge) * min(1.0, uVignette + uShock * 0.5);
  c += (hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * uLook.w * (1.0 - l * 0.6);
  if (uNvg > 0.0) {
    float g = pow(max(dot(c, vec3(0.42, 0.5, 0.2)), 0.0), 0.8);
    // 증폭된 잡음: 어두운 곳일수록 거칠고, 이따금 한 점이 번쩍인다
    float n = hash(floor(gl_FragCoord.xy * 0.6) + fract(uTime * 1.7) * 61.0);
    g += (n - 0.5) * 0.2 * (1.0 - g * 0.7) + step(0.9988, n) * 0.45;
    g *= 0.93 + 0.07 * sin(vUv.y / uTexel.y * 1.5708);
    g *= 0.98 + 0.02 * sin(uTime * 41.0);
    // 둥근 렌즈: 짧은 변에 맞추되 긴 쪽은 조금 늘려 양옆이 완전히 막히지 않게 한다
    vec2 p = d * vec2(max(aspect, 1.0), max(1.0 / aspect, 1.0));
    p /= vec2(aspect > 1.0 ? 1.45 : 1.0, aspect > 1.0 ? 1.0 : 1.55);
    float rim = length(p);
    g *= 1.0 - 0.36 * smoothstep(0.24, 0.52, rim);
    vec3 tube = vec3(0.13, 0.95, 0.27) * g + vec3(0.62, 0.42, 0.5) * smoothstep(0.72, 1.15, g) + vec3(0.0, 0.03, 0.008);
    c = mix(c, tube * (1.0 - 0.95 * smoothstep(0.53, 0.66, rim)), uNvg);
  }
  if (uThermal > 0.0) {
    float h = clamp(dot(c, vec3(0.42, 0.42, 0.16)), 0.0, 1.0);
    vec3 cold = mix(vec3(0.02, 0.025, 0.05), vec3(0.3, 0.35, 0.47), pow(h, 0.7));
    vec3 hot = mix(vec3(0.95, 0.36, 0.05), vec3(1.0, 0.96, 0.82), smoothstep(0.9, 0.99, h));
    vec3 seen = mix(cold, hot, smoothstep(0.8, 0.92, h));
    seen += (hash(floor(gl_FragCoord.xy * 0.5) + fract(uTime * 1.3) * 47.0) - 0.5) * 0.035;
    c = mix(c, seen * (1.0 - 0.4 * smoothstep(0.2, 0.62, edge)), uThermal);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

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
  /** 끄면 장면을 그린 원색 그대로 내보낸다 */
  enabled = true;
  /** 충격의 세기 0..1. 저절로 가라앉는다. */
  shock = 0;
  /** 이번 프레임의 야간투시경 0..1. 번짐처럼 그리고 나면 지워진다. */
  nvg = 0;
  /** 이번 프레임에 열상을 켠 정도 0..1. 그린 뒤 스스로 꺼진다. */
  thermal = 0;
  /** 이번 프레임의 번짐과 구름 속의 김. 그리고 나면 지워지므로, 쓰는 막이 프레임마다 적는다. */
  smear: Smear = STILL;
  readonly veil = { mist: 0, streak: 0, color: [0.8, 0.82, 0.86] as [number, number, number] };

  constructor(full: boolean) {
    this.grade = pass(GRADE, {
      map: { value: null }, bloom: { value: this.a.texture }, uTexel: { value: new THREE.Vector2() },
      uSun: { value: new THREE.Vector3() }, uLook: { value: new THREE.Vector4() },
      uShadow: { value: new THREE.Vector3() }, uLight: { value: new THREE.Vector3() }, uTime: { value: 0 }, uVignette: { value: 0 }, uShock: { value: 0 }, uNvg: { value: 0 }, uThermal: { value: 0 },
      uSmear: { value: new THREE.Vector3() }, uVeil: { value: new THREE.Vector3() }, uVeilColor: { value: new THREE.Vector3() },
    }, full ? { FULL: '', SMEAR_TAPS: String(SMEAR.taps) } : { SMEAR_TAPS: String(SMEAR.tapsLite) });
  }

  setLook(k: Look): void {
    const u = this.grade.uniforms;
    u.uLook!.value.set(k.bloom, k.saturation, k.contrast, k.grain);
    const { shadow, light } = tonesOf(k);
    u.uShadow!.value.set(...shadow);
    u.uLight!.value.set(...light);
    u.uVignette!.value = k.vignette;
    u.uSun!.value.z = k.rays;
  }

  /** sun: 화면 위 태양의 uv. 화면 뒤에 있으면 null. */
  render(r: THREE.WebGLRenderer, time: number, sun: THREE.Vector2 | null): void {
    const { smear, veil, nvg, thermal } = this;
    this.smear = STILL;
    this.nvg = 0;
    this.thermal = 0;
    if (!this.enabled) return;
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
    const u = this.grade.uniforms;
    u.map!.value = this.frame;
    u.uTexel!.value.set(1 / size.x, 1 / size.y);
    u.uTime!.value = time;
    u.uShock!.value = this.shock;
    u.uNvg!.value = nvg;
    u.uThermal!.value = thermal;
    u.uSmear!.value.set(smear.radial, smear.x, smear.y);
    u.uVeil!.value.set(veil.mist, veil.streak, time % 600);
    u.uVeilColor!.value.set(...veil.color);
    veil.mist = veil.streak = 0;
    const rays = u.uSun!.value as THREE.Vector3;
    const keep = rays.z;
    // 태양이 화면 밖으로 나가면 빛줄기가 서서히 사라진다
    if (sun) rays.set(sun.x, sun.y, keep * (1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(sun.x - 0.5), Math.abs(sun.y - 0.5)), 0.5, 1.1)));
    else rays.z = 0;
    draw(this.grade, null);
    rays.z = keep;
  }
}
