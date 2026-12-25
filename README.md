# IRONFRONT

브라우저에서 바로 실행되는 로우폴리 3D 거점전 FPS입니다. (v0.2.0) 분대원 6명과 함께 적 8명을 상대로 A·B·C 거점을 뺏고, 적 티켓 200장을 먼저 0으로 만들면 이깁니다.

**라이브**: https://ironfront-fps.pages.dev

Vite, TypeScript, three.js로 만들었습니다. 그래픽은 전부 코드와 Canvas로, 소리는 전부 Web Audio 합성으로 만들기 때문에 외부 텍스처·모델·사운드 파일·CDN이 없습니다.

## 2주차에 추가된 것

- **부서지는 엄폐물**: 나무 상자, 모래주머니, 빨간 드럼통 82개가 총격과 폭발에 금이 가고 부서집니다. 드럼통은 터지면서 근처의 드럼통·엄폐물·병사를 연쇄로 휩쓸습니다.
- **배치 선택**: 쓰러지면 3초 동안 지도에서 본부나 아군 거점을 골라 부활합니다.
- **기관단총 VP-9**: 네 번째 무기입니다. 근거리에서 빠르고, 멀어지면 급격히 약해집니다.
- **봇 수류탄**: 두 팀 봇이 엄폐한 적과 거점 쟁탈전에 수류탄을 던집니다. 외침, 방향·거리·남은 시간 경고, 착탄 예상 위치가 표시됩니다.
- **손맛**: 피격 방향 호, 연속 처치 배너, 탄피, 폭발 흔들림과 섬광, 봇의 움찔거림과 무기 드롭, 거리 눈금이 있는 조준경.
- **모바일 조준 보조**: 터치 기기에서 기본으로 켜지고, 타이틀·일시정지·전투 화면에서 끌 수 있습니다.
- **최적화**: 나무·바위·엄폐물·병사·깃발·파편을 인스턴싱으로 묶고 가려진 면을 없앴습니다.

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
| 1 · 2 · 3 · 4, 휠 | 무기 전환 (네 무기 순환) | 전환 버튼 |
| G | 수류탄 | 수류탄 버튼 |
| 쓰러졌을 때 1 · 2 · 3 · 4 또는 클릭 | 본부 · A · B · C 배치 선택 | 지도에서 누르기 |
| (없음) | 조준 보조 켜기/끄기 | 조준 보조 버튼 |
| M | 음소거 | 스피커 버튼 |
| Esc | 일시정지 | 일시정지 버튼 |

마우스 잠금을 브라우저가 거부해도 게임은 그대로 진행됩니다.

## 게임 규칙

- **거점**: 원 안에 아군이 더 많으면 점령이 진행됩니다. 인원 차이가 클수록 빠르고, 적이 섞여 있으면 느려지며, 동수면 멈춥니다. 적 거점은 중립을 거쳐 넘어옵니다.
- **티켓**: 보유 거점 수에 비례해 상대 티켓이 줄고, 한 명이 쓰러질 때마다 그 팀 티켓이 1장 줄어듭니다.
- **부활**: 3초 뒤 고른 곳에서 부활합니다. 본부와 아군이 점령한 거점만 고를 수 있고, 고르지 않거나 기다리는 사이 거점을 빼앗기면 본부로 갑니다.
- **엄폐물 내구도**: 상자 80, 모래주머니 120, 드럼통 45. 봇의 총알은 엄폐물에 30%만 피해를 줍니다. 다시 시작하면 모두 복구됩니다.
- **수류탄**: 같은 팀은 다치지 않습니다(자기 수류탄은 예외). 드럼통 폭발은 팀을 가리지 않습니다.
- **연속 처치**: 4초 안에 이어서 쓰러뜨리면 더블킬, 트리플킬, 멀티킬, 에이스로 올라갑니다.
- **보급**: 기지나 아군 거점에 머물면 탄약과 수류탄이 채워지고, 잠시 맞지 않으면 체력이 회복됩니다.

| 키 | 무기 | 방식 | 탄창 / 예비 | 피해 (몸통 / 헤드샷) | 최소 피해 거리 | 재장전 | 용도 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | VK-7 돌격소총 | 자동, 분당 690발 | 30 / 120 | 27 / 51 | 75m에서 17 | 2.1초 | 중거리 |
| 2 | LR-10 지정사수총 | 반자동, 고배율 조준경 | 10 / 50 | 58 / 139 | 160m에서 46 | 2.5초 | 장거리, 헤드샷 한 발 |
| 3 | BR-8 산탄총 | 펌프, 9펠릿 | 7 / 35 | 펠릿당 17 / 24 | 26m에서 4 | 2.7초 | 근거리 |
| 4 | VP-9 기관단총 | 자동, 분당 900발 | 32 / 160 | 18 / 25 | 34m에서 7 | 1.45초 | 근거리 돌격 (이동 12% 빠름) |

## 구조

```
src/core/   순수 게임 규칙 (DOM·three.js 없음, 테스트 대상)
            physics 이동 · hit 히트박스 · weapons 무기 · explosion 폭발
            covers 엄폐물 · feedback 피격 방향/연속 처치 · assist 조준 보조 · casings 탄피
            conquest 거점/티켓 · layout 맵 · nav 길찾기 · ai 봇 · sim 매치 진행
src/view/   three.js 렌더링: 월드, 하늘, 병사, 1인칭 무기, 효과
src/ui/     HUD
src/input.ts  키보드·마우스·터치    src/audio.ts  사운드 합성
src/game.ts   루프, 카메라, 화면 상태
tests/      Vitest
```

`core`가 매 프레임 이벤트(발사, 명중, 점령 등)를 내보내고 `view`·`ui`·`audio`가 받아 표현합니다. 맵은 `layout.ts` 한 곳에서 충돌, 그래픽, 미니맵, 길찾기가 모두 만들어집니다.

## 자동 검증용 훅

주요 버튼과 HUD에는 `data-testid`가 있습니다 (`title-play`, `hud-hp`, `hud-ammo`, `hud-weapon`, `hud-cover`, `hud-killstreak`, `hud-aim-assist`, `hit-direction`, `grenade-warning`, `spawn-select`, `spawn-option-hq/a/b/c`, `spawn-timer`, `spawn-confirm`, `title-aim-assist`, `pause-aim-assist`, `touch-aim-assist-toggle`, `point-a/b/c`, `touch-*` 등).

```js
window.__IRONFRONT__.startMatch();
window.__IRONFRONT__.getState();
// { phase: 'title' | 'playing' | 'paused' | 'ended',
//   player: { x, y, z, yaw, pitch, hp, ammo, reserve, weapon, weaponName, ads, moving,
//             dead, respawnRemaining, kills, deaths, grenades },
//   tickets: { ally, enemy },
//   points: [{ id, owner, progress, contested }],
//   bots: { ally, enemy, alive }, fps,
//   spawn: { open, options: [{ id: 'hq' | 'a' | 'b' | 'c', owned, selectable, selected }], remaining },
//   destructibles: { total, alive, destroyed, barrelsAlive },
//   killstreak: { count, label },
//   aimAssist: { enabled, targetAngle },          // 도, 표적이 없으면 null
//   incoming: { kind: 'hit' | 'grenade', angleDeg, ttl } | null,
//   hits: [{ angleDeg, ttl, heavy }],             // 화면에 떠 있는 피격 방향 (최대 3)
//   botGrenades: { active, warning, threat: { angleDeg, ttl, dist } | null },
//   render: { drawCalls, triangles },             // 그림자 패스를 포함한 프레임 합계
//   weapons: ['rifle', 'dmr', 'shotgun', 'smg'] }
```

각도는 시선 기준이고 0이 정면, +90이 오른쪽입니다. `incoming`은 방금 맞은 방향을 먼저 알려 주고, 없으면 날아오는 적 수류탄을 알려 줍니다.

`window.__IRONFRONT__.debug`는 느린 헤드리스 브라우저에서도 장면을 그대로 재현하기 위한 조작입니다. 매치 중에만 동작하고, 결과는 다음 프레임에 화면과 `getState()`에 나타납니다.

| 함수 | 하는 일 |
| --- | --- |
| `killPlayer()` | 플레이어를 쓰러뜨려 배치 선택을 연다 |
| `hitPlayer(angleDeg, dmg)` | 그 방향의 적에게 dmg만큼 맞는다 (25 이상이면 굵은 호) |
| `explodeAt(x, y, z, radius, dmg)` | 드럼통과 같은 환경 폭발. 주변 엄폐물·병사에게 피해 |
| `damageNearestDestructible(amount)` | 가장 가까운 엄폐물에 피해를 주고 상태를 돌려준다 |
| `aimAtNearestEnemy()` | 가장 가까운 적을 겨눈다 (보이는 적 우선) |
| `killNearestEnemy()` | 가장 가까운 적을 쓰러뜨린다 (연속 처치 재현) |
| `spawnGrenadeAt(x, y, z, team)` | `'enemy'` 또는 `'ally'` 봇의 수류탄을 떨어뜨린다 |
| `setAimAssist(on)` | 조준 보조 켜기/끄기 |
| `teleport(x, y, z, yaw?)` | 플레이어를 옮긴다. yaw는 라디안, 0이 북쪽 |
| `setPoint(id, owner)` | 거점 `'A'`·`'B'`·`'C'`의 주인을 바꾼다 |
| `freezeBots(on)` | 봇의 판단과 이동을 멈춘다 |

## 렌더 통계

1280×720에서 같은 위치·같은 방향으로 잰 프레임당 최댓값입니다 (그림자를 다시 그리는 프레임 포함).

| 시점 | 드로우콜 1주차 → 2주차 | 삼각형 1주차 → 2주차 |
| --- | --- | --- |
| 타이틀 | 95 → 70 | 332,394 → 225,670 |
| 본부 | 104 → 76 | 326,886 → 230,154 |
| A 거점 | 76 → 61 | 271,284 → 187,372 |
| B 거점 | 98 → 72 | 300,078 → 201,846 |
| C 거점 | 83 → 65 | 243,706 → 178,136 |
| 중앙로 | 101 → 74 | 328,134 → 217,142 |

## 스크린샷

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![타이틀](docs/screenshots/pc-title.png) | ![모바일 타이틀](docs/screenshots/mobile-title.png) |
| ![연속 처치와 탄피](docs/screenshots/pc-ingame.png) | ![모바일 인게임](docs/screenshots/mobile-ingame.png) |
| ![배치 선택](docs/screenshots/pc-spawn-select.png) | ![모바일 배치 선택](docs/screenshots/mobile-spawn-select.png) |
| ![드럼통 폭발](docs/screenshots/pc-barrel-chain.png) | |
| ![기관단총 조준](docs/screenshots/pc-ads.png) | |
| ![돌격소총 조준 사격](docs/screenshots/pc-firing-ads.png) | |
| ![지정사수총 조준경](docs/screenshots/pc-scope.png) | |

## 알려진 한계

- 멀티플레이, 계정, 결제, 설정 화면(감도·화질)은 없습니다.
- 봇의 길찾기는 엄폐물이 부서져도 그대로여서, 봇은 빈자리를 돌아갑니다.
- 봇은 날아오는 수류탄을 피하지 않습니다.
- 조준 보조 설정은 저장되지 않아 새로고침하면 기본값(터치 기기에서 켜짐)으로 돌아갑니다.
- Ctrl(슬라이딩)과 W를 함께 누르면 브라우저가 탭 닫기로 처리할 수 있어 확인창을 띄웁니다. 달리면서 미끄러질 때는 C를 권합니다.
