/**
 * 이어지는 소리(공습경보, 엔진, 바람…)의 수명. 끌 때 볼륨만 0으로 두면 오실레이터가 계속 돌아 언젠가 다시 새어 나온다.
 * 그래서 만든 노드를 모두 적어 두었다가, 끄는 순간 짧게 줄이고 stop·disconnect한 뒤 잊는다.
 */
interface Loop {
  out: GainNode;
  /** 만들 때 돌려받은 손잡이 */
  knobs: unknown;
  nodes: AudioNode[];
}
/** 끌 때 틱 소리가 나지 않을 만큼만 줄이는 시간(초) */
export const FADE = 0.06;
const isSource = (n: AudioNode): n is AudioScheduledSourceNode => typeof (n as AudioScheduledSourceNode).stop === 'function';

export class LoopBank {
  private readonly live = new Map<string, Loop>();
  /** 음소거나 숨은 탭: 새로 만들지도 않는다 */
  private held = false;

  constructor(private readonly ctx: AudioContext, private readonly bus: AudioNode) {}

  /** 살아 있는 소리의 이름 */
  get names(): string[] {
    return [...this.live.keys()];
  }
  /** 있으면 그대로, 없으면 한 번만 만든다. 막혀 있으면 null. 볼륨은 0에서 시작한다. */
  open<T>(name: string, build: (c: AudioContext, out: GainNode) => T): { out: GainNode; knobs: T } | null {
    const old = this.live.get(name);
    if (old) return old as { out: GainNode; knobs: T };
    if (this.held) return null;
    const { ctx } = this;
    const nodes: AudioNode[] = [];
    // 만드는 쪽은 여느 AudioContext처럼 쓰고, 여기서는 만들어지는 노드를 받아 적는다
    const spy = new Proxy(ctx, {
      get(c, k) {
        const v = Reflect.get(c, k, c) as unknown;
        if (typeof v !== 'function') return v;
        if (!String(k).startsWith('create')) return v.bind(c);
        return (...a: unknown[]) => {
          const node = (v as (...a: unknown[]) => AudioNode).apply(c, a);
          nodes.push(node);
          return node;
        };
      },
    });
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.bus);
    nodes.push(out);
    const loop: Loop = { out, nodes, knobs: build(spy, out) };
    this.live.set(name, loop);
    return loop as { out: GainNode; knobs: T };
  }
  /** 완전히 끈다. fade가 0이면 그 자리에서 끊는다. */
  stop(name: string, fade = FADE): boolean {
    const loop = this.live.get(name);
    if (!loop) return false;
    this.live.delete(name);
    const { ctx } = this;
    const at = ctx.currentTime;
    const cut = (): void => loop.nodes.forEach((n) => n.disconnect());
    loop.out.gain.cancelScheduledValues(at);
    loop.out.gain.setTargetAtTime(0, at, fade / 4 || 1e-3);
    const sources = loop.nodes.filter(isSource);
    if (fade && sources[0]) sources[0].onended = cut;
    for (const s of sources) s.stop(at + fade);
    if (!fade || !sources[0]) cut();
    return true;
  }
  stopAll(fade = FADE): void {
    for (const name of this.names) this.stop(name, fade);
  }
  /** 막으면 도는 것을 모두 끄고, 풀면 다음 요청부터 다시 만든다 */
  hold(on: boolean, fade = FADE): void {
    this.held = on;
    if (on) this.stopAll(fade);
  }
}
