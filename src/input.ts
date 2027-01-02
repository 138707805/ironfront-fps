import { Dash } from './core/dash';
import { clamp, wrapAngle } from './core/math';
import { idleInput, SPAWN_IDS, type PlayerInput, type SpawnId } from './core/sim';
import { orderOfKey, ORDERS } from './core/squad';
import { cycleSlot, slotOfKey } from './core/weapons';
import { drag, tap } from './ui/tap';

const MOUSE_SENS = 0.0021;
const TOUCH_SENS = 0.0062;
const STICK_R = 48;
const MAX_PITCH = 1.5;
/** 전차 기관총 단추가 눌린 것으로 치는 자판. PC에서는 우클릭과 이 키가 같은 일을 한다. */
export const MG_KEY = 'KeyE';
/** 전투기 부스트 단추도 PC의 이 키로 친다 */
export const BOOST_KEY = 'ShiftLeft';
/** 비행 감속. Ctrl은 W와 함께 누르면 탭이 닫혀서 쓰지 않는다. */
export const BRAKE_KEY = 'KeyC';

/** 투척무기 고르기. 연막탄만 던지던 때의 이름을 그대로 쓴다. */
export const SMOKE_KEY = 'Digit5';
/** 벙커의 문을 밖으로 당겨 연다. 미는 키는 E다. */
export const DOOR_PULL_KEY = 'KeyQ';
/** 대전차전의 공격 드론과 지뢰 */
export const DRONE_KEY = 'Digit6';
export const MINE_KEY = 'Digit7';
/** 엔진룸에 소이탄 붙이기: 누르고 있는다 */
export const ATTACH_KEY = 'KeyE';

/** 「철우산」 수동 발사, 자동 전환, 야간투시경 */
export const SHIELD_KEY = 'KeyR';
export const AUTO_KEY = 'KeyT';
export const NVG_KEY = 'KeyN';
/** 참호의 안티드론 장비와 공격 드론 */
export const CUAS_KEYS = { jammer: 'KeyJ', netgun: 'Digit3', shotgun: 'Digit4', interceptor: 'KeyT', cdef: 'KeyK', drone: 'KeyV', detonate: 'Space' } as const;
/** 참호전의 손에 익은 세 글쇠: 기관총 잡기·내리기, 대피, 대전차 무기 꺼내기·바꾸기. WASD에서 손을 떼지 않고 닿는다. */
/** 제6막의 폭탄 투하. Space도 투하 지점 위에서는 같은 일을 한다. */
export const BOMB_KEY = 'KeyF';
/** mine·act는 지뢰와 작전 행동(폭약, 분대 명령), west·east는 교란에서 양동을 펼칠 쪽 */
export const TRENCH_KEYS = { hmg: 'KeyE', shelter: 'KeyQ', at: 'KeyF', mine: MINE_KEY, act: 'KeyB', west: 'KeyZ', east: 'KeyX' } as const;
/** 참호전의 아군 포격 요청: 한 번 눌러 겨누고 다시 눌러 부른다 */
export const ARTILLERY_KEY = 'KeyH';
/** 닫힌 문의 브리칭: 폭약과 발차기 */
export const BREACH_KEY = 'KeyF';
export const KICK_KEY = 'KeyB';
/** 특수전의 도구: 열상, 정찰 드론, 돌 던지기, 시체 숨기기(누르고 있는다), 폭약의 기폭 방식, 우회로 안내 */
export const RAID_KEYS = { thermal: NVG_KEY, scout: 'KeyV', lure: 'KeyL', body: 'KeyF', c4: 'KeyO', detour: 'KeyZ' } as const;
/** 대테러 작전의 빠른 투척 */
export const CT_KEYS = { flash: 'KeyT', smoke: 'KeyY' } as const;
/** 터치 단추가 대신하는 글쇠 */
const KEYS_OF = [
  ['t-bomb-drop', BOMB_KEY],
  ['t-hmg', TRENCH_KEYS.hmg], ['t-shelter', TRENCH_KEYS.shelter], ['t-at', TRENCH_KEYS.at], ['t-trench-mine', TRENCH_KEYS.mine], ['t-op-act', TRENCH_KEYS.act], ['trench-feint-west', TRENCH_KEYS.west], ['trench-feint-east', TRENCH_KEYS.east],
  ['t-jammer-gun', CUAS_KEYS.jammer], ['t-netgun', CUAS_KEYS.netgun], ['t-adshotgun', CUAS_KEYS.shotgun], ['t-interceptor', CUAS_KEYS.interceptor], ['t-cdef', CUAS_KEYS.cdef], ['t-fpv-drone', CUAS_KEYS.drone], ['t-fpv-detonate', CUAS_KEYS.detonate], ['t-artillery', ARTILLERY_KEY], ['t-atk-attach', ATTACH_KEY], ['t-breach', BREACH_KEY], ['t-kick', KICK_KEY],
  ['t-defense-shield', SHIELD_KEY], ['t-defense-auto', AUTO_KEY], ['t-nvg', NVG_KEY],
  ['t-mountain-left', 'KeyA'], ['t-mountain-right', 'KeyD'], ['t-mountain-brake', 'Space'], ['t-mountain-board', MG_KEY],
  ['t-halo-jump', 'Space'], ['t-halo-open', 'Space'], ['t-halo-reserve', 'KeyX'], ['t-car-smoke', MG_KEY],
  ['t-thermal', RAID_KEYS.thermal], ['t-recon', RAID_KEYS.scout], ['t-lure', RAID_KEYS.lure], ['t-body', RAID_KEYS.body], ['t-c4', RAID_KEYS.c4], ['t-detour', RAID_KEYS.detour], ['t-helo-gun', MG_KEY], ['t-ct-flash', CT_KEYS.flash], ['t-ct-smoke', CT_KEYS.smoke],
  ['t-naval-missile', MG_KEY], ['t-naval-ciws', 'KeyR'], ['t-naval-chaff', 'KeyF'], ['t-naval-repair', 'KeyQ'], ['t-naval-passive', 'KeyQ'], ['t-naval-active', 'KeyR'], ['t-naval-torpedo', MG_KEY], ['t-naval-helo', 'KeyT'], ['t-naval-decoy', 'KeyF'],
  ['t-naval-rocket', 'Space'], ['t-naval-evade', 'KeyC'], ['t-naval-faster', 'KeyW'], ['t-naval-slower', 'KeyS'], ['t-naval-port', 'KeyA'], ['t-naval-starboard', 'KeyD'],
  ['t-naval-dive', 'KeyC'], ['t-naval-rise', 'Space'], ['t-naval-crash', 'KeyV'], ['t-naval-intercept', 'Space'],
  ['t-air-gun', 'Digit1'], ['t-air-missile', 'Digit2'], ['t-air-gate', 'Digit3'], ['t-air-swap', 'KeyQ'], ['t-air-reload', 'KeyR'],
] as const;

export interface InputHooks {
  playing(): boolean;
  /** 전투가 벌어지는 중인지. 상륙 대본과 컷신도 든다. */
  fighting(): boolean;
  /** 손으로 눌러 전투에 들어왔다. 전체화면과 자판 잠금을 걸 때다. */
  grab(): void;
  /** 포나 조종석에 앉아 있는지 */
  seated(): boolean;
  /** 현재 배율 (ADS일수록 작아져 감도도 함께 줄어든다) */
  zoom(): number;
  pause(): void;
  mute(): void;
  weapon(): number;
  /** 쓰러져 배치 화면이 열려 있는지 */
  dead(): boolean;
  spawn(id: SpawnId): void;
  /** 조준 보조에 따른 터치 시점 감도 배율 */
  assist(): number;
  /** 분대 명령 패널: 열려 있는지, 여닫기, 고르기 */
  ordering(): boolean;
  panel(open: boolean): void;
  order(o: (typeof ORDERS)[number]): void;
  drone(): void;
  /** 캠페인: 지원 요청 */
  support(): void;
  scoreboard(open: boolean): void;
  /** 투척무기 선택 휠: 열려 있는지, 여닫기, 다음·이전 것 고르기 */
  throwing(): boolean;
  throwMode(open: boolean): void;
  throwCycle(dir: number): void;
  /** 터치의 무기 고르기 판. 비우면 뒤집는다. */
  arms(open?: boolean): void;
  /** 상륙 90초 동안의 펌프와 숙이기. 가져간 키면 true. */
  landingKey(code: string, repeat: boolean): boolean;
}

/** 키보드·마우스·터치를 하나의 PlayerInput으로 합친다. */
export class Input {
  readonly state: PlayerInput = idleInput();
  /** 이번 프레임의 시점 이동량 (무기 스웨이용) */
  readonly look = { x: 0, y: 0 };
  /** 누른 순간. 한 번 눌러 한 발인 함포가 쓰고 나서 지운다. */
  readonly pressed = { fire: false, ads: false, use: false, pull: false, drone: false, mine: false, flare: false };
  /** 이번 프레임에 새로 눌린 글쇠. 그 글쇠를 대신하는 터치 단추도 같은 이름으로 넣는다. 프레임이 끝나면 지워진다. */
  readonly taps = new Set<string>();
  touch = matchMedia('(pointer: coarse)').matches;
  private readonly keys = new Set<string>();
  /** W·A·S·D 두 번 연타 */
  private readonly dash = new Dash();
  private stick = { x: 0, y: 0 };
  private wasLocked = false;
  private lockedAt = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly hooks: InputHooks) {
    this.setTouch(this.touch);
    addEventListener('pointerdown', (e) => this.setTouch(e.pointerType !== 'mouse'), true);
    this.keyboard();
    this.mouse();
    this.touchControls();
  }

  private setTouch(on: boolean): void {
    this.touch = on;
    document.body.classList.toggle('touch', on);
  }

  turn(dx: number, dy: number): void {
    const s = this.state;
    s.yaw = wrapAngle(s.yaw - dx);
    s.pitch = clamp(s.pitch - dy, -MAX_PITCH, MAX_PITCH);
    this.look.x += dx;
    this.look.y += dy;
  }

  held(code: string): boolean {
    return this.keys.has(code);
  }

  clear(): void {
    const { yaw, pitch } = this.state;
    Object.assign(this.state, idleInput(), { yaw, pitch });
    this.keys.clear();
    this.dash.clear();
    this.state.dash = false;
    this.taps.clear();
    for (const k of Object.keys(this.pressed) as (keyof typeof this.pressed)[]) this.pressed[k] = false;
    this.stick = { x: 0, y: 0 };
    document.querySelectorAll('.down').forEach((b) => b.classList.remove('down'));
    this.setAds(false);
  }
  setAds(on: boolean): void {
    this.state.ads = on;
    for (const id of ['t-ads', 't-atk-zoom', 't-special-zoom', 't-air-zoom']) document.getElementById(id)!.setAttribute('aria-pressed', String(on));
  }

  /** 배치 화면에서 커서를 쓰도록 잠금을 푼다. 일시정지로 이어지지 않게 먼저 표시를 지운다. */
  unlock(): void {
    this.wasLocked = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  lock(): void {
    if (this.touch) return;
    if (document.pointerLockElement === this.canvas) return this.hooks.grab();
    // 거부돼도(보안 정책, ESC 직후 재요청 제한) 잠금 없이 계속 플레이할 수 있다
    try {
      const r = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      r?.catch?.(() => {});
    } catch {
      /* 미지원 환경 */
    }
    this.hooks.grab();
  }

  /** 방아쇠를 당기거나 던지면 투척무기 선택은 끝난다 */
  private trigger(): void {
    this.state.fire = this.pressed.fire = true;
    this.hooks.throwMode(false);
  }
  private lob(): void {
    this.state.throw = true;
    this.hooks.throwMode(false);
  }

  private axes(): void {
    const k = (c: string): number => (this.keys.has(c) ? 1 : 0);
    const s = this.state;
    s.mx = clamp(k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft') + this.stick.x, -1, 1);
    s.mz = clamp(k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown') - this.stick.y, -1, 1);
    s.sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Math.hypot(this.stick.x, this.stick.y) > 0.94 || this.dash.on;
    s.dash = this.dash.on;
  }

  private keyboard(): void {
    const s = this.state;
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyM' && !e.repeat) this.hooks.mute();
      // 상륙 대본 중에는 playing()이 거짓이라, 그 앞에서 따로 받는다
      if (this.hooks.landingKey(e.code, e.repeat)) return e.preventDefault();
      if (!this.hooks.playing()) return;
      if (e.code === 'Escape') {
        if (this.hooks.ordering()) return this.hooks.panel(false);
        return this.hooks.pause();
      }
      this.keys.add(e.code);
      if (!e.repeat) {
        this.taps.add(e.code);
        this.dash.press(e.code, performance.now());
        if (e.code === 'Space') {
          s.jump = true;
          // 앉아서 쏘는 자리에서만 방아쇠를 겸한다. 서서 싸울 때는 뛰기만 한다.
          if (this.hooks.seated()) this.pressed.fire = true;
        }
        else if (e.code === 'KeyC') s.slide = true;
        else if (e.code === 'KeyR') s.reload = true;
        else if (e.code === 'KeyG') this.lob();
        else if (e.code === 'KeyX') this.hooks.panel(!this.hooks.ordering());
        else if (e.code === 'KeyV') this.hooks.drone();
        else if (e.code === 'KeyF') {
          this.pressed.flare = true;
          this.hooks.support();
        }
        else if (e.code === 'Tab') this.hooks.scoreboard(true);
        else if (this.hooks.ordering() && orderOfKey(e.code)) this.hooks.order(orderOfKey(e.code)!);
        // 처음 누르면 휠이 열리고, 열린 채 또 누르면 다음 것. 분대 명령을 고르는 동안의 5번은 위에서 가져간다.
        else if (e.code === SMOKE_KEY) this.hooks.throwing() ? this.hooks.throwCycle(1) : this.hooks.throwMode(true);
        else if (e.code === MG_KEY) this.pressed.use = true;
        else if (e.code === DOOR_PULL_KEY) this.pressed.pull = true;
        else if (e.code === DRONE_KEY) this.pressed.drone = true;
        else if (e.code === MINE_KEY) this.pressed.mine = true;
        else if (slotOfKey(e.code) >= 0) {
          // 숫자키는 살아 있으면 무기, 쓰러졌으면 배치 지점
          if (this.hooks.dead()) this.hooks.spawn(SPAWN_IDS[slotOfKey(e.code)]!);
          else {
            s.weapon = slotOfKey(e.code);
            this.hooks.throwMode(false);
          }
        }
      }
      // 스크롤, Ctrl+S 같은 브라우저 단축키가 전투를 방해하지 않게 한다
      if (e.ctrlKey || ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Quote'].includes(e.code)) e.preventDefault();
      this.axes();
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Tab' && this.hooks.playing()) this.hooks.scoreboard(false);
      this.keys.delete(e.code);
      this.dash.release(e.code);
      this.axes();
    });
    addEventListener('blur', () => {
      if (this.hooks.playing()) this.hooks.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.hooks.playing()) this.hooks.pause();
    });
    // 전투 중에 탭이 닫히려 하면 무엇을 눌렀든 한 번 묻는다
    addEventListener('beforeunload', (e) => {
      if (!this.hooks.fighting()) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  private mouse(): void {
    const s = this.state;
    this.canvas.addEventListener('mousedown', (e) => {
      if (this.touch || !this.hooks.playing()) return;
      if (this.hooks.dead()) return;
      // 패널을 닫으려고 누른 클릭으로 총이 나가지 않게 한다
      if (this.hooks.ordering()) return this.hooks.panel(false);
      this.lock();
      if (e.button === 0) this.trigger();
      if (e.button === 2) s.ads = this.pressed.ads = true;
    });
    addEventListener('mouseup', (e) => {
      if (this.touch) return;
      if (e.button === 0) s.fire = false;
      if (e.button === 2) s.ads = false;
    });
    addEventListener('mousemove', (e) => {
      // 명령 패널이 열린 동안 마우스는 시점이 아니라 단추를 고른다
      if (this.touch || !this.hooks.playing() || this.hooks.ordering()) return;
      // 잠금 직후와 간헐적인 커서 재배치 이벤트는 실제 손 움직임이 아니다
      if (performance.now() - this.lockedAt < 120 || Math.hypot(e.movementX, e.movementY) > 400) return;
      const k = MOUSE_SENS * this.hooks.zoom();
      this.turn(e.movementX * k, e.movementY * k);
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.hooks.playing() || !e.deltaY) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      if (this.hooks.throwing()) this.hooks.throwCycle(dir);
      else s.weapon = cycleSlot(this.hooks.weapon(), dir);
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (this.wasLocked && !locked && this.hooks.playing()) this.hooks.pause();
      if (locked) this.lockedAt = performance.now();
      this.wasLocked = locked;
    });
  }

  private touchControls(): void {
    const s = this.state;
    const look = (_: PointerEvent, dx: number, dy: number): void => {
      const k = TOUCH_SENS * this.hooks.zoom() * this.hooks.assist();
      this.turn(dx * k, dy * k);
    };
    // 빈 화면을 짚으면 열어 둔 판이 닫힌다
    drag(document.getElementById('look')!, () => {
      this.hooks.arms(false);
      this.hooks.panel(false);
    }, look, () => {});

    // 보병과 전차의 스틱은 자리만 다르고 하는 일이 같다
    for (const id of ['stick', 'tank-stick']) {
      const base = document.getElementById(id)!;
      const knob = base.firstElementChild as HTMLElement;
      const moveStick = (e: PointerEvent): void => {
        const r = base.getBoundingClientRect();
        let dx = (e.clientX - r.left - r.width / 2) / STICK_R;
        let dy = (e.clientY - r.top - r.height / 2) / STICK_R;
        const l = Math.hypot(dx, dy);
        if (l > 1) {
          dx /= l;
          dy /= l;
        }
        this.stick = l < 0.14 ? { x: 0, y: 0 } : { x: dx, y: dy };
        knob.style.transform = `translate(${dx * STICK_R}px, ${dy * STICK_R}px)`;
        base.classList.toggle('run', l > 0.94);
        this.axes();
      };
      drag(base, moveStick, moveStick, () => {
        this.stick = { x: 0, y: 0 };
        knob.style.transform = '';
        base.classList.remove('run');
        this.axes();
      });
    }

    const button = (id: string, down: () => void, up: () => void = () => {}): void => {
      const el = document.getElementById(id)!;
      drag(el, () => {
        el.classList.add('down');
        down();
      }, look, () => {
        el.classList.remove('down');
        up();
      });
    };
    button('t-fire', () => this.trigger(), () => (s.fire = false));
    for (const id of ['t-ads', 't-atk-zoom', 't-special-zoom', 't-air-zoom']) button(id, () => this.setAds(!s.ads));
    for (const id of ['t-use', 't-aa-mount']) button(id, () => (this.pressed.use = true));
    button('t-atk-drone', () => (this.pressed.drone = true));
    // 특수작전의 두 단추는 E·Q와 같다. E는 누르고 있는 일(설치, 레이저)에도 쓴다.
    button('t-special-a', () => {
      this.pressed.use = true;
      this.keys.add(MG_KEY);
    }, () => this.keys.delete(MG_KEY));
    button('t-special-b', () => (this.pressed.pull = true));
    button('t-special-fire', () => this.trigger(), () => (s.fire = false));
    // 새 작전의 단추들: 누르는 것도 떼는 것도 그 자리의 글쇠와 같다
    for (const [id, code] of KEYS_OF) button(id, () => {
      this.taps.add(code);
      this.keys.add(code);
    }, () => this.keys.delete(code));
    for (const id of ['t-strike-fire', 't-swarm-fire']) button(id, () => this.trigger(), () => (s.fire = false));
    button('t-atk-mine', () => (this.pressed.mine = true));
    // 문 앞의 두 갈래 안내는 마우스로도 손가락으로도 누른다
    for (const [id, key] of [['cqb-door-push', 'use'], ['cqb-door-pull', 'pull']] as const) {
      const el = document.getElementById(id)!;
      tap(el, () => {
        this.pressed[key] = true;
        // 남은 초점이 Space·Enter를 가로채지 않게 한다
        el.blur();
      });
    }
    for (const id of ['t-jump', 't-vault']) button(id, () => (s.jump = true));
    button('t-slide', () => (s.slide = true));
    button('t-reload', () => (s.reload = true));
    button('t-grenade', () => this.lob());
    button('t-swap', () => this.hooks.arms());
    button('t-squad', () => this.hooks.panel(!this.hooks.ordering()));
    button('t-tank-fire', () => (s.fire = this.pressed.fire = true), () => (s.fire = false));
    button('t-tank-zoom', () => (this.pressed.ads = true));
    for (const id of ['t-bomber-fire', 't-dogfight-fire', 't-atk-fire', 't-modern-gun', 't-air-fire', 't-naval-gun']) button(id, () => this.trigger(), () => (s.fire = false));
    button('t-drop-jump', () => (this.pressed.fire = true));
    for (const id of ['t-dogfight-boost', 't-modern-boost']) button(id, () => this.keys.add(BOOST_KEY), () => this.keys.delete(BOOST_KEY));
    button('t-modern-missile', () => (this.pressed.use = true));
    button('t-modern-flare', () => (this.pressed.flare = true));
    button('t-tank-mg', () => this.keys.add(MG_KEY), () => this.keys.delete(MG_KEY));
  }
}
