import { describe, expect, it } from 'vitest';
import html from '../index.html?raw';
import { GUIDE_IDS, guideOf, GUIDES, readTips, TIP_SEC, TipClock, TIPS, TIPS_KEY, type GuideId } from '../src/core/guide';
import { OPS } from '../src/core/special';
import game from '../src/game.ts?raw';
import { BREACH_KEY, CUAS_KEYS, KICK_KEY } from '../src/input';
// @ts-expect-error node 형식 정의는 이 저장소에 없다
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') as string;
const button = (id: string): string => html.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`))![0];
const count = (part: string): number => html.split(part).length - 1;

describe('한 줄 키 안내', () => {
  it('어느 자리에나 한 줄이 있고, 화면 폭에 들어간다', () => {
    for (const id of GUIDE_IDS) {
      expect(GUIDES[id], id).not.toMatch(/\n|<|undefined/);
      expect(GUIDES[id].split(' · ').length, id).toBeGreaterThanOrEqual(2);
      expect(GUIDES[id].length, id).toBeLessThanOrEqual(130);
    }
  });
  it('문이 있는 막은 이동부터 문까지 차례대로 적는다', () => {
    expect(GUIDES.cqb.startsWith('WASD 이동 · Shift 달리기 · C 숙이기 · Space 점프 · R 재장전 · E 문/탑승 · G 수류탄 · 5 투척 선택 · Q 문 당기기')).toBe(true);
    expect(GUIDES.cqb).toContain('F 브리칭 · B 발차기');
    expect(GUIDES.ct).toContain('N 투시경');
  });
  it('항모 출격은 기총, 미사일, 플레어, 부스트를 적는다', () => expect(GUIDES.modern).toBe('기총 Space · 미사일 E · 플레어 F · 부스트 Shift · Esc 일시정지'));
  it('참호는 안티드론 글쇠를 실제 배정대로 적는다', () => {
    const name = (code: string): string => code.replace(/^(Key|Digit)/, '');
    for (const [k, v] of [['재머', CUAS_KEYS.jammer], ['산탄총', CUAS_KEYS.shotgun], ['넷건', CUAS_KEYS.netgun], ['공격 드론', CUAS_KEYS.drone], ['요격기', CUAS_KEYS.interceptor], ['방어포', CUAS_KEYS.cdef]] as const) expect(GUIDES.trench).toContain(`${k} ${name(v)}`);
    expect(GUIDES.cqb).toContain(`${name(BREACH_KEY)} 브리칭 · ${name(KICK_KEY)} 발차기`);
  });
  it('대공포는 타고 쏘고 내리는 법을 적는다', () => expect(GUIDES.aagun).toContain('탑승 E · 발사 좌클릭/Space · 내리기 E'));
  it('그 자리에 없는 글쇠는 적지 않는다', () => {
    expect(GUIDES.trench).not.toContain('브리칭');
    expect(GUIDES.infantry).not.toContain('문');
    expect(GUIDES.modern).not.toContain('재장전');
  });
});

describe('지금 자리 고르기', () => {
  const at: [string, Parameters<typeof guideOf>[0], GuideId | null][] = [
    ['시가전', {}, 'infantry'],
    ['상륙정', { afloat: true }, 'boat'],
    ['함포', { view: 'naval' }, 'naval'],
    ['해안 대공포', { view: 'aa' }, 'aa'],
    ['해안 돌격', { view: 'assault' }, 'infantry'],
    ['시점 전환', { view: 'transition' }, null],
    ['전차에 오르는 장면', { view: 'tank-intro' }, null],
    ['전차', { view: 'tank' }, 'tank'],
    ['공수 방어', { sky: 'airdrop' }, 'airdrop'],
    ['공수 방어 대공포', { sky: 'airdrop', view: 'aagun' }, 'aagun'],
    ['폭격기', { sky: 'bomber', view: 'bomber' }, 'bomber'],
    ['강하', { sky: 'drop', view: 'drop', sub: 'top' }, 'drop'],
    ['강하 뒤 지상', { sky: 'ground' }, 'ground'],
    ['공중전', { sky: 'dogfight', view: 'dogfight' }, 'dogfight'],
    ['항모', { sky: 'modern', view: 'modern' }, 'modern'],
    ['대전차', { sky: 'antitank' }, 'antitank'],
    ['대전차 드론', { sky: 'antitank', view: 'drone' }, 'atkdrone'],
    ['참호', { sky: 'special', sub: 'trench' }, 'trench'],
    ['공격 드론', { sky: 'special', view: 'fpv', sub: 'trench' }, 'fpv'],
    ['세 파도', { sky: 'special', view: 'special', sub: 'defense' }, 'defense'],
    ['공습', { sky: 'special', view: 'special', sub: 'strike-3' }, 'strike-3'],
    ['산악 강하', { sky: 'special', view: 'special', sub: 'special-op-tel', mountain: 'drop' }, 'mountain-drop'],
    ['은밀 침투', { sky: 'special', sub: 'special-op-stealth', mountain: 'infil' }, 'special-op-stealth'],
  ];
  it.each(at)('%s', (_, where, id) => expect(guideOf(where)).toBe(id));
  it('벙커와 창고 사무동은 정전 표시로 가른다', () => {
    expect(guideOf({ sky: 'cqb' })).toBe('cqb');
    expect(guideOf({ sky: 'cqb' }, true)).toBe('ct');
  });
  it('모르는 표시는 안내를 비운다', () => expect(guideOf({ sky: 'special', sub: 'nowhere' })).toBeNull());
});

describe('첫 진입 팁', () => {
  it('요청한 네 문구를 그대로 쓴다', () => {
    expect(TIPS.modern!.pc).toBe('미사일 1.5km 이내 → [플레어]');
    expect(TIPS.trench!.pc).toBe('드론이 2.5초 안에 오면 → 덮개로');
    expect(TIPS.ct!.pc).toBe('문 앞 → [F] 브리칭');
    expect(TIPS.airdrop!.pc).toBe('수송기 1km → 대공포 교전');
  });
  it('모든 팁은 「언제 → 무엇」 한 줄이고 세워 든 화면에도 들어간다', () => {
    for (const [id, t] of Object.entries(TIPS)) for (const s of [t.pc, t.touch]) {
      expect(s, id).toMatch(/^[^→]+ → [^→]+$/);
      expect(s.length, id).toBeLessThanOrEqual(30);
    }
  });
  it('터치 문구에는 글쇠 이름이 없다', () => {
    for (const t of Object.values(TIPS)) expect(t.touch).not.toMatch(/\[(\w|Space|Shift|좌클릭|우클릭)\]/);
  });
  it('특수작전 여덟 개와 항모 출격에 모두 있다', () => {
    const of = (id: string): GuideId => ({ 'special-op-airstrike-1': 'strike-1', 'special-op-airstrike-2': 'strike-2', 'special-op-airstrike-3': 'strike-3', 'special-op-defense': 'defense', 'special-op-trench': 'trench', 'special-op-ct': 'ct' } as Record<string, GuideId>)[id] ?? (id as GuideId);
    for (const o of OPS) expect(TIPS[of(o.id)], o.id).toBeTruthy();
  });
  it('자리마다 한 번, 5초 동안 뜬다', () => {
    const saved: string[] = [];
    const c = new TipClock(new Set(), (raw) => saved.push(raw));
    let on = 0;
    for (let t = 0; t < 10; t += 0.1) if (c.step(0.1, 'trench', false)) on += 0.1;
    expect(on).toBeCloseTo(TIP_SEC, 0);
    expect(saved).toEqual(['["trench"]']);
    expect(c.step(0.1, 'ct', false)).toBe(true);
    expect(saved.at(-1)).toBe('["trench","ct"]');
  });
  it('화면이 바쁘면 기다렸다 뜬다', () => {
    const c = new TipClock(new Set(), () => {});
    for (let i = 0; i < 40; i++) expect(c.step(0.1, 'modern', true)).toBe(false);
    expect(c.seen.size).toBe(0);
    expect(c.step(0.1, 'modern', false)).toBe(true);
    expect(c.step(0.1, 'modern', true)).toBe(false);
    expect(c.left).toBeCloseTo(TIP_SEC - 0.1);
  });
  it('자리를 옮기면 앞의 팁은 거둔다', () => {
    const c = new TipClock(new Set(['aagun']), () => {});
    c.step(0.1, 'airdrop', false);
    expect(c.step(0.1, 'aagun', false)).toBe(false);
    expect(c.id).toBeNull();
  });
  it('저장은 새 열쇠를 쓰고 망가진 값을 견딘다', () => {
    expect(TIPS_KEY).toBe('ironfront.tips.v1');
    expect([...readTips('["ct","nope",3]')]).toEqual(['ct']);
    for (const raw of [null, '', '{', '{"a":1}', 'null']) expect(readTips(raw).size).toBe(0);
    expect(game.match(/const KEY = .*/)![0]).not.toContain('tips');
  });
});

describe('마크업과 CSS', () => {
  it.each(['key-guide', 'pause-key-guide', 'timing-tip', 'breach-prompt', 'breach-window', 'door-hp', 'door-damage', 'touch-breach', 'cuas-hud', 'cuas-radar', 'cuas-alerts', 'cuas-jammer', 'cuas-incoming', 'trench-incoming', 'drone-crosshair', 'drone-hud', 'touch-fpv-drone', 'touch-fpv-detonate', 'touch-jammer-gun', 'touch-netgun', 'touch-adshotgun', 'touch-interceptor', 'touch-cdef', 'aa-target-card', 'aa-range'])('%s는 하나뿐이다', (id) => {
    expect(count(`data-testid="${id}"`)).toBe(1);
  });
  it('일시정지 창 안에 같은 한 줄이 들어 있고 원래 단추도 그대로다', () => {
    const pause = html.slice(html.indexOf('<div id="pause"'), html.indexOf('<div id="end"'));
    for (const id of ['pause-key-guide', 'pause-resume', 'pause-scoreboard', 'pause-codex', 'pause-journal', 'pause-quit', 'pause-autofire', 'pause-aim-assist', 'pause-mute']) expect(pause).toContain(`data-testid="${id}"`);
  });
  it.each([
    ['t-modern-gun', '기총'], ['t-modern-missile', '미사일'], ['t-modern-flare', '플레어'], ['t-modern-boost', '부스트'], ['t-dogfight-fire', '기총'], ['t-dogfight-boost', '부스트'], ['t-bomber-fire', '기총'],
    ['t-fire', '발사'], ['t-ads', '조준'], ['t-jump', '점프'], ['t-slide', '숙이기'], ['t-grenade', '투척'], ['t-tank-fire', '주포'], ['t-tank-mg', '기관총'], ['t-special-fire', '발사'], ['t-atk-fire', '로켓'], ['btn-pause', '일시정지'],
  ])('#%s에는 「%s」 라벨이 붙는다', (id, label) => expect(button(id)).toContain(`data-label="${label}"`));
  it.each([
    ['t-breach', '브리칭'], ['t-kick', '발차기'], ['t-jammer-gun', '재머'], ['t-netgun', '넷건'], ['t-adshotgun', '산탄총'], ['t-fpv-drone', '드론'], ['t-fpv-detonate', '기폭'], ['t-interceptor', '요격기'], ['t-cdef', '방어포'],
    ['t-strike-fire', '발사'], ['t-defense-shield', '철우산'], ['t-nvg', '투시경'], ['t-mountain-board', '탑승'], ['t-drop-jump', '강하'], ['t-aa-mount', '탑승'], ['t-use', '문'],
  ])('#%s에는 「%s」 글자가 들어 있다', (id, label) => expect(button(id)).toMatch(new RegExp(`<span[^>]*>${label}</span>`)));
  it('터치 단추는 모두 라벨이나 글자를 갖는다', () => {
    const touch = html.slice(html.indexOf('<div id="touch"'), html.indexOf('<p id="key-guide"'));
    const plain = (touch.match(/<button[\s\S]*?<\/button>/g) ?? []).filter((b) => !b.includes('data-label=') && !/<(span|b)[^>]*>[^<]/.test(b)).map((b) => b.match(/id="([^"]+)"/)![1]);
    // 특수작전 a·b는 부를 때 글자를 넣는다
    expect(plain).toEqual(['t-special-a', 't-special-b']);
  });
  it('라벨은 ::after로 그리고, 모바일에서는 키 안내를 감춘다', () => {
    expect(css).toContain('content: attr(data-label);');
    expect(css).toMatch(/\.touch :is\(#key-guide, #pause-key-guide\),[\s\S]{0,90}display: none;/);
    expect(css.split('{').length).toBe(css.split('}').length);
  });
  it('안내와 팁은 겹침 검사에 들어간다', () => {
    expect(game).toContain('guide: this.guide.state()');
    for (const hook of ['ctShootDoor', 'ctBreach', 'ctDoorState', 'aaLead', 'trenchSpawnDrone', 'trenchIncoming', 'fpvLaunch', 'fpvDetonate', 'fpvState', 'cuasState', 'cuasSpawn', 'cuasJam', 'cuasNet', 'cuasInterceptor', 'cuasCdef']) expect(game, hook).toContain(`    ${hook}: (`);
  });
});
