# IRONFRONT

브라우저에서 바로 실행되는 로우폴리 3D 거점전 FPS입니다. 분대원 6명과 함께 적 8명을 상대로 A·B·C 거점을 뺏고, 적 티켓 200장을 먼저 0으로 만들면 이깁니다.

**라이브**: https://ironfront-fps.pages.dev

Vite, TypeScript, three.js로 만들었습니다. 그래픽은 전부 코드와 Canvas로, 소리는 전부 Web Audio 합성으로 만들기 때문에 외부 텍스처·모델·사운드 파일·CDN이 없습니다.

## 실행

Node.js 22.12 이상이 필요합니다.

```bash
npm install
npm run dev
```

| 명령 | 하는 일 |
| --- | --- |
| `npm run dev` | 개발 서버 |
| `npm test` | Vitest 단위 테스트 |
| `npm run build` | 타입 검사 후 `dist/`에 정적 사이트 생성 |
| `npm run preview` | 빌드 결과 확인 |

`dist/`는 서버 코드가 없는 정적 사이트입니다. Cloudflare Pages에서는 빌드 명령을 `npm run build`, 출력 폴더를 `dist`로 지정하면 됩니다.

## 조작

| PC | 동작 | 모바일 |
| --- | --- | --- |
| WASD | 이동 | 왼쪽 스틱 |
| 마우스 | 시점 | 오른쪽 화면 드래그 (버튼 위에서 끌어도 됨) |
| Shift | 달리기 | 스틱을 끝까지 밀기 |
| Space | 점프 | 위 화살표 버튼 |
| C, Ctrl | 슬라이딩 (이동 중에만) | 아래 화살표 버튼 |
| 좌클릭 | 발사 | 빨간 버튼 (누르고 있기) |
| 우클릭 누르고 있기 | 조준 | 조준 버튼 (켜기/끄기) |
| R | 재장전 | 재장전 버튼 |
| 1 · 2 · 3, 휠 | 무기 전환 | 전환 버튼 |
| G | 수류탄 | 수류탄 버튼 |
| M | 음소거 | 스피커 버튼 |
| Esc | 일시정지 | 일시정지 버튼 |

마우스 잠금을 브라우저가 거부해도 게임은 그대로 진행됩니다.

## 게임 규칙

- **거점**: 원 안에 아군이 더 많으면 점령이 진행됩니다. 인원 차이가 클수록 빠르고, 적이 섞여 있으면 느려지며, 동수면 멈춥니다. 적 거점은 중립을 거쳐 넘어옵니다.
- **티켓**: 보유 거점 수에 비례해 상대 티켓이 줄고, 한 명이 쓰러질 때마다 그 팀 티켓이 1장 줄어듭니다.
- **부활**: 3초 뒤 전선에 가까운 안전한 아군 거점에서, 없으면 기지에서 부활합니다.
- **보급**: 기지나 아군 거점에 머물면 탄약과 수류탄이 채워지고, 잠시 맞지 않으면 체력이 회복됩니다.

| 무기 | 방식 | 탄창 | 피해 (몸통 / 헤드샷) | 용도 |
| --- | --- | --- | --- | --- |
| VK-7 돌격소총 | 자동, 분당 690발 | 30 | 27 / 51 | 중거리 |
| LR-10 지정사수총 | 반자동, 고배율 조준경 | 10 | 58 / 139 | 장거리, 헤드샷 한 발 |
| BR-8 산탄총 | 펌프, 9펠릿 | 7 | 펠릿당 17 / 24 | 근거리 |

## 구조

```
src/core/   순수 게임 규칙 (DOM·three.js 없음, 테스트 대상)
            physics 이동 · hit 히트박스 · weapons 무기 · explosion 수류탄
            conquest 거점/티켓 · layout 맵 · nav 길찾기 · ai 봇 · sim 매치 진행
src/view/   three.js 렌더링: 월드, 하늘, 병사, 1인칭 무기, 효과
src/ui/     HUD
src/input.ts  키보드·마우스·터치    src/audio.ts  사운드 합성
src/game.ts   루프, 카메라, 화면 상태
tests/      Vitest
```

`core`가 매 프레임 이벤트(발사, 명중, 점령 등)를 내보내고 `view`·`ui`·`audio`가 받아 표현합니다. 맵은 `layout.ts` 한 곳에서 충돌, 그래픽, 미니맵, 길찾기가 모두 만들어집니다.

## 자동 검증용 훅

주요 버튼과 HUD에는 `data-testid`가 있습니다 (`title-play`, `hud-hp`, `hud-ammo`, `hud-ticket-allies`, `hud-ticket-enemies`, `killfeed`, `minimap`, `point-a/b/c`, `touch-*` 등).

```js
window.__IRONFRONT__.startMatch();
window.__IRONFRONT__.getState();
// { phase: 'title' | 'playing' | 'paused' | 'ended',
//   player: { x, y, z, hp, ammo, reserve, weapon, ads },
//   tickets: { ally, enemy },
//   points: [{ id, owner, progress, contested }],
//   bots: { ally, enemy, alive }, fps }
```

## 스크린샷

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![타이틀](docs/screenshots/pc-title.png) | ![모바일 타이틀](docs/screenshots/mobile-title.png) |
| ![인게임](docs/screenshots/pc-ingame.png) | ![모바일 인게임](docs/screenshots/mobile-ingame.png) |
| ![조준](docs/screenshots/pc-ads.png) | |
| ![사격](docs/screenshots/pc-firing-ads.png) | |

## 알려진 한계

- 멀티플레이, 계정, 결제, 설정 화면(감도·화질)은 없습니다.
- 부활 위치는 자동으로 정해지며 고를 수 없습니다.
- 봇은 수류탄을 던지지 않고, 모바일 조준 보조가 없습니다.
- Ctrl(슬라이딩)과 W를 함께 누르면 브라우저가 탭 닫기로 처리할 수 있어 확인창을 띄웁니다. 달리면서 미끄러질 때는 C를 권합니다.
