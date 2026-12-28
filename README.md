# IRONFRONT

브라우저에서 바로 실행되는 3D 거점전 FPS입니다. (v0.10.1) 분대원 6명과 함께 싸우며, 타이틀에서 캠페인, 다중 시점 상륙전, 두 자유 모드 중 하나를 고릅니다.

- **작전 캠페인 「최후의 불빛 (OPERATION LAST LIGHT) — 연막·근접·장갑」**: 함포, 상륙, 대공포, 전차, 시가지, 공수 저지, 폭격기 터렛, 낙하산 강하, 공중전, 벙커, 대전차전, 절벽을 사흘로 잇는 12단계 캠페인입니다. 막을 끝낼 때마다 저장됩니다.
- **다중 시점 상륙전 「쇠물결 (OPERATION IRON TIDE)」**: 같은 새벽을 구축함의 함포, 해변의 보병, 해안 대공포 세 자리에서 이어서 치릅니다.
- **솔바크 시가전** (기본): A·B·C 거점을 뺏고, 적 티켓 200장을 먼저 0으로 만들면 이깁니다.
- **해안 상륙작전 「OPERATION DAWN」**: 상륙정에서 내려 해변, 방벽, 절벽을 차례로 점령하면 이깁니다.

**라이브**: https://ironfront-fps.pages.dev

Vite, TypeScript, three.js로 만들었습니다. 그래픽은 전부 코드와 Canvas로, 소리는 전부 Web Audio 합성으로 만들기 때문에 외부 텍스처·모델·사운드 파일·CDN이 없습니다. 예외는 함께 싣는 CC0 노을 HDRI 한 장(`public/hdri/`)뿐이고, 실행 중에 외부로 나가는 요청은 없습니다.

## 세계관

**솔바크(SOLVAK)** 는 바다와 내륙을 잇는 가상의 근미래 항구·철도 중계 도시입니다. 해 질 녘 아이언크라운이 일으킨 차단파가 20분 뒤 닿으면 도시의 전력과 전파가 모두 끊깁니다. 블루가드는 지휘관 노바의 무전을 따라 남은 중계 거점 셋을 다시 이어야 합니다.

| 거점 | 이름 | 맡은 일 |
| --- | --- | --- |
| A | 컨테이너 야적장 | 전력 |
| B | 시계탑 광장 | 신호 |
| C | 철교 | 연결 |

해안 상륙작전은 같은 솔바크의 바닷가가 무대입니다. 아이언크라운이 바닷길에 세운 방벽을 블루가드가 상륙정 세 척으로 뚫습니다.

| 전선 | 거점 | 이름 |
| --- | --- | --- |
| 1 | A | 해변 교두보 |
| 2 | B | 방벽 돌파구 |
| 3 | C | 절벽 관측소 |

- **블루가드** (아군): 매, 여우, 곰, 늑대, 수달, 까치
- **아이언크라운** (적군): 정예 코브라·살모사와 전갈, 까마귀, 자칼, 하이에나, 독수리, 들개

지명·진영·인물은 모두 지어낸 것입니다. 글은 전부 `src/story.ts` 한 파일에 있어서 여기만 고치면 화면과 무전이 함께 바뀝니다. 캠페인의 막, 대화 장면, 일지는 같은 파일의 `CAMPAIGN`, `LOGS`, `DIARIES`이고, 장면이 나오는 때는 `src/core/campaign.ts`의 `WHEN`입니다.

## 그래픽

장난감 같은 로우폴리 느낌을 덜고 거친 전장 분위기로 바꿨습니다. 노을 하늘의 HDRI 한 장(v0.10.1) 말고는 텍스처·모델 파일 없이 셰이더와 코드로만 그립니다.

- **후처리** (`view/post.ts`): 빛 번짐, 해에서 뻗는 빛줄기, 색 보정(채도를 낮추고 대비를 올림), 비네트, 필름 그레인, 선명화. 환경 프리셋마다 값이 다릅니다. 모바일에서는 빛줄기·선명화·색수차를 끕니다.
- **표면 질감**: 벽과 바닥에 얼룩, 빗물 자국, 밑동의 때, 잔 요철이 생깁니다. 콘크리트 벽은 엇갈려 쌓은 블록 무늬가 보입니다.
- **젖은 바닥**: 비나 안개가 있으면 길이 젖어 어두워지고, 물웅덩이에 하늘이 비칩니다.
- **하늘**: 각진 구름 덩어리 대신 셰이더로 그린 뭉게구름이 해 쪽에서 빛을 받습니다.
- **병사**: 상자를 쌓은 몸 대신 둥근 팔다리·헬멧·조끼·배낭을 갖췄고, 전투복에 위장 얼룩이 있습니다. 팀은 헬멧 띠·완장·어깨 표식 색으로 가립니다.
- **1인칭 총과 손**: 손가락이 총을 감아쥐고, 총의 강철 부분은 하늘을 비춥니다. 모서리는 깎인 듯 빛을 받습니다.
- **나무**: 잎 뭉치의 윤곽을 흩뜨리고 잎사귀 결을 넣었습니다.

조작·판정·밸런스·맵 충돌은 그대로입니다.

## v0.10.1에 추가된 것

가로로 든 휴대폰의 HUD를 정리하고, 캠페인 네 막의 전장 연출과 하늘·색을 다시 손봤습니다. 막의 순서, 승패, 점수, 조작, 무전, 저장은 v0.10.0과 같습니다.

### 가로 휴대폰 HUD

높이 480px 이하의 가로 화면에서만 바뀝니다. 844×390, 844×360, 667×375에서 배너·전선·수류탄 경고·킬피드·엄폐 게이지를 한꺼번에 띄워 놓고 HUD와 터치 단추가 서로 겹치지 않는지 쟀습니다.

| 겹치던 것 | 지금 자리 |
| --- | --- |
| 배너 · 전선 막대 · 수류탄 경고 · 거점 원 | 수류탄 경고는 오른쪽 위 메뉴 단추 아래로, 전선은 상단 바 밑 한 줄로, 배너는 그 아래 얇은 줄로 |
| 메뉴 단추 넷과 터치 단추 | 상단 바와 같은 줄의 오른쪽 끝에 40px 단추 넷 |
| 킬피드와 사격 단추 | 미니맵 오른쪽 열에 세 줄까지 |
| 오른쪽 터치 단추끼리 | 사격 단추를 감싸는 배치. 지름 44px 이상, 간격 6px 이상 |
| 엄폐 게이지와 이동 스틱 | 미니맵 바로 아래 |

### 전장 연출

- **제1막 상륙**: 함포가 토치카를 다 지운 뒤에도 방벽 위 기관총 진지 셋과 소총수 다섯이 계속 쏘고, 바다와 배 둘레에 포탄이 떨어집니다. 교두보 A를 점령하면 끝납니다. 맞은 자리는 9~13초 비었다가 다시 채워집니다. 옆 상륙정 두 척이 정해진 때에 맞아 기울고, 먼저 내린 전우 여덟이 차례로 쓰러집니다. 자유 해안과 다중 시점 상륙전에서도 같습니다.
- **제5막 적 공수 저지**: 방어선 둘레의 대공포 진지 넷이 사수와 함께 빨강·초록·노랑 예광탄을 쏩니다. 적 수송기 편대가 지나갈 때마다 정해진 기체를 스스로 떨어뜨리고, 그 수는 플레이어의 기록과 따로 셉니다.
- **제6막 폭격기 엄호 사수**: 기체에 도장, 패널 선, 파란 마름모와 쉐브론 표식, 번호, 항법등이 생겼습니다. 첫 파도 뒤 10초와 25초에 동료 폭격기가 한 대씩 맞아 불타며 떨어집니다. 한 대에 편대 내구도가 5 줄지만 그것만으로 지지는 않습니다.
- **제7막 아군 공수 강하**: 수송기 일곱 대가 함께 날고, 대공포에 세 대가 정해진 때에 떨어집니다. 내 수송기는 문 옆의 초록 불로 알아봅니다.

새로 나오는 것들은 보이고 들릴 뿐, 착지 수·방어선·웨이브 규칙과 난수 순서를 건드리지 않습니다.

### 하늘과 색

- **HDRI 하늘과 환경광**: 노을에서는 HDRI의 하늘을 그대로 깔고 안개와 지평선 색도 거기서 읽습니다. 땅과 건물이 찍힌 부분은 쓰지 않습니다. 환경맵(IBL)은 세 프리셋 모두에 걸리고, 흐림과 밤은 밝기만 받아 잿빛과 남색으로 눌러 씁니다.
- **폴백**: 읽는 동안이나 읽지 못했을 때는 v0.10.0의 절차적 하늘 그대로입니다. 오류 화면이나 기다리는 시간은 없습니다.
- **컬러 그레이딩**: 어두운 곳은 청록, 밝은 곳은 호박색으로 끌고, 약한 번짐·비네트·필름 입자를 세 프리셋에 같은 방향으로 겁니다. 톤 매핑은 ACES Filmic입니다.
- **성능**: 후처리의 패스와 렌더 타깃 수는 그대로입니다. 하늘은 셰이더 한 번 안에서 읽고, 도장·대공포·병사는 인스턴스로 그립니다. HDRI는 1.4MB이고 게임이 뜬 뒤에 받습니다. 원본의 이름·작성자·라이선스는 `public/hdri/CREDITS.md`에 있습니다.

## 10주차에 추가된 것: 12단계 캠페인 「연막·근접·장갑」

공중전과 절벽 사이에 땅에서 치르는 막 둘이 끼어 12단계가 됐고, 걸어 다니는 모든 미션에 연막탄이 생겼습니다. 기존 열 막의 규칙, 무전, 일지, 컷신은 그대로이고, 옛 제9막 「마지막 신호」가 제11막으로 옮겨졌습니다.

| 막 | 자리 | 이겨야 하는 것 | 지는 때 |
| --- | --- | --- | --- |
| 서막~제8막 | 9주차와 같음 | | |
| **제9막 · 벙커 소탕** (신규) | 벙커 안의 보병 | 네 구역의 적 22명 제압 | 쓰러지면 마지막 확보 구역부터 |
| **제10막 · 장갑 저지** (신규) | 대전차 로켓 발사기를 든 보병 | 세 파도의 장갑차 4대와 전차 2대 격파 | 쓰러지면 처음부터 |
| 제11막 · 마지막 신호 | 보병 | 관측소 C 점령, 지원 요청 6초 송신 | 아군 티켓 0 |

- **저장**: 진행, 막별 기록 열두 칸, 최고 총점은 새 키 `ironfront.campaign12`에 저장합니다. 막을 깨는 순간 카드나 컷신보다 먼저 저장하고, 망가진 값은 칸마다 기본값으로 읽습니다.
- **v0.9.0 저장 이어받기**: 새 키가 비어 있으면 `ironfront.campaign10`에서 0~8의 완료와 기록은 그대로, 옛 9는 11의 완료로 옮깁니다. 그것도 없으면 `ironfront.campaign6`에서 이어받습니다. 옛 키는 읽기만 합니다. 총점의 잣대가 달라 최고 기록은 새로 시작합니다.
- **총점**: 열두 막의 점수에, 모두 끝냈다면 한 시간 안에 마친 만큼의 시간 점수를 더합니다. 기준 시간은 제9막 7분, 제10막 5분입니다.
- **작전 일지**: 제1·4·11막을 끝내면 열립니다. 새 두 막은 일지를 건드리지 않습니다.

### 연막탄

`5`번 키를 누르면 보는 쪽으로 바로 던집니다. `G` 수류탄과 `1`~`4` 무기 교체는 그대로입니다. 한 번에 3개를 갖고, 부활·재시도·체크포인트에서 다시 채웁니다.

- 바닥에 닿고 1.2초 뒤 터져 반경 6.5m, 높이 4m로 부풀고 14초 동안 남습니다. 마지막 2.8초에 옅어집니다. 바깥에서는 바람에 조금씩 밀립니다.
- 적과 나 사이에 연기가 끼면 적이 알아보는 거리가 최대 85%, 명중이 최대 75% 줄어듭니다. 연기를 5m 지나면 완전히 가린 것으로 칩니다. 연기 속에 서 있으면 시야가 더 줄고 「연기 은폐」가 뜹니다.
- 봇의 눈과 총, 토치카, 벙커의 기관총, 장갑차와 전차가 모두 연기에 가립니다. 아군의 눈도 똑같이 가립니다.
- 연기는 닫힌 문과 벽을 지나지 못하고, 열린 문으로는 지나갑니다.
- 구름이 하나도 없으면 계산과 난수 순서가 v0.9.0과 같습니다.

### 제9막 벙커 소탕

절벽 밑 벙커를 혼자 비웁니다. 진입 통로 → 통제실 → 중앙 통로와 병영 → 지휘실이고, 구역마다 적이 5~6명입니다.

- **문**: 문 14개를 `E`로 여닫습니다. 닫힌 문은 길, 시선, 총알, 연기를 막고, 총이나 폭발로는 열리지 않습니다. 다음 구역의 철문은 앞 구역을 비워야 풀립니다.
- **소리**: 뛰는 발은 9m, 걷는 발은 3.6m, 문은 11m, 총성은 19m까지 들립니다. 벽 너머에서는 더 가까워야 들립니다. 들은 적은 그 자리로 와서 뒤집니다.
- **중앙 통로**: 끝에 기관총 한 정이 있습니다. 그냥 뛰면 몇 초 만에 쓰러지므로 연막을 던지고 건너거나 북쪽 병영으로 돌아갑니다.
- **체크포인트**: 구역을 확보할 때마다 저장되고 탄약과 연막이 찹니다. 쓰러지면 마지막 확보 구역에서 다시 시작합니다. 타이틀로 나가면 구역 1부터입니다.

### 제10막 장갑 저지

들판 교차로의 참호에서 대전차 로켓으로 적 장갑 대열을 세웁니다.

| 맞은 곳 | 각도 | 배율 | 장갑차 (100) | 전차 (250) |
| --- | --- | --- | --- | --- |
| 정면 | 앞 ±35° | ×0.1, 도탄 | 10발 | 25발 |
| 측면 | 나머지 | ×1.0, 유효타 | 1발 | 3발 |
| 후면 | 뒤 ±45° | ×1.6, 치명타 | 1발 | 2발 |

- 로켓은 초속 105m이고 조금 떨어집니다. 멀면 위를, 달리면 앞을 겨눕니다. 조준경의 눈금 50·100·150·200이 낙차입니다.
- 쏘면 기수가 들리고 뒤로 연기가 뿜어집니다. 재장전은 3.2초이고, 쏜 뒤 0.6초가 지나면 저절로 시작합니다.
- 로켓은 6발입니다. 파도를 막을 때마다 다시 6발로 채우고, 다 떨어지면 7초 뒤 3발을 더 받습니다.
- 차는 도로를 따라오다 멈춰서 쏘고, 교차로에서 남북으로 갈라지며 옆을, 지나가면 뒤를 보입니다. 조준경의 색이 회색(정면), 노랑(측면), 빨강(후면)으로 바뀝니다.

벙커, 문, 로켓, 차량, 연기와 새 소리(연막 분사, 실내 메아리, 문, 도탄, 엔진)도 모두 코드로 만든 도형과 Web Audio 합성입니다.

## 9주차에 추가된 것: 10단계 대서사 캠페인 「하늘과 땅」

아래는 10막이던 v0.9.0의 설명입니다. 제9막 「마지막 신호」는 이제 제11막입니다.

6막이던 캠페인에 하늘에서 치르는 막 넷을 더해 10단계가 됐습니다. 기존 여섯 막의 규칙, 조작, 무전, 컷신은 그대로이고, 옛 제5막 「마지막 신호」가 제9막으로 옮겨졌습니다.

| 막 | 자리 | 이겨야 하는 것 | 지는 때 |
| --- | --- | --- | --- |
| 서막 · 함포 지원 | 구축함 함포 | 토치카 3기 파괴 | |
| 제1막 · 새벽 상륙 | 보병 | 교두보 A, 돌파구 B 점령 | 아군 티켓 0 |
| 제2막 · 대공포 방어 | 2연장 대공포 | 적 공격기 15기 격추 | 티켓 0 |
| 제3막 · 전차 돌파 | 아군 전차 | 바리케이드, 적 차량·진지, 관문 | 전차 내구도 0 |
| 제4막 · 꺼진 시계탑 | 보병 | 시계탑 B 점령, 중계기 3기 파괴 | 아군 티켓 0 |
| **제5막 · 적 공수 저지** (신규) | 들판 방어선의 보병 | 낙하산 다섯 무리 28명 저지 | 방어선 0 |
| **제6막 · 폭격기 엄호 사수** (신규) | 편대 폭격기의 회전 터렛 | 적 요격기 여섯 파도 24기 격퇴 | 편대 0 |
| **제7막 · 아군 공수 강하** (신규) | 수송기 문 → 낙하산 → 보병 | 착지 뒤 적 소대 8명 격퇴 또는 마을 C 점령 | 착지 뒤 세 번 쓰러짐 |
| **제8막 · 하늘의 결투** (신규) | 프로펠러 전투기 | 적 전투기 세 파도 8기 격추 | 기체 0 |
| 제9막 · 마지막 신호 | 보병 | 관측소 C 점령, 지원 요청 6초 송신 | 아군 티켓 0 |

- **저장**: 진행, 막별 기록 열 칸, 최고 총점은 새 키 `ironfront.campaign10`에 저장합니다. 막을 깨는 순간 카드나 컷신보다 먼저 저장하고, 망가진 값은 칸마다 기본값으로 읽습니다.
- **v0.8.0 저장 이어받기**: 새 키가 비어 있고 `ironfront.campaign6`이 있으면 0~4의 완료와 기록은 그대로, 옛 5는 9의 완료로 옮깁니다. 옛 키는 읽기만 하고 고치지 않습니다.
- **막 사이**: 완료 카드에 점수, 기록, 분대의 대화, 다음 막 예고가 나옵니다. 실패하면 그 막만 다시 합니다.
- **총점**: 열 막의 점수에, 모두 끝냈다면 50분 안에 마친 만큼의 시간 점수를 더합니다.
- **작전 일지**: 지금처럼 제1·4·9막을 끝내면 열립니다.

### 제5막 적 공수 저지

해 질 녘 들판의 방어선입니다. 수송기가 지나가면 적 공수부대가 낙하산을 펴고 초속 3.3m로 내려옵니다. 바람에 흐르므로 발밑을 보고 겨눕니다.

- 하늘에서 떨어뜨리면 「낙하 저지」이고, 땅에 닿으면 보통 적이 되어 방어선으로 걸어오며 쏩니다.
- 착지한 적은 방어선(100)을 깎습니다. 멀리서는 초당 0.16, 코앞에서는 0.9입니다.
- 무리는 4·5·6·6·7명입니다. 빨리 치우면 다음 무리가 일찍 옵니다.

### 제6막 폭격기 엄호 사수

선두 폭격기의 위쪽 터렛입니다. 폭격기 네 대가 곁에서 함께 납니다. 좌표는 편대와 함께 움직입니다.

- 쌍열 기관총은 초당 14발, 탄은 초속 300m입니다. 적기 앞의 노란 원을 겨누면 맞습니다.
- 3.8초쯤 이어 쏘면 과열로 2.4초 잠깁니다.
- 적 요격기는 곧게 달려들어 쏘고, 스쳐 지나간 뒤 돌아서 다시 옵니다. 쏘는 동안 편대가 기체마다 초당 1.6씩 깎입니다.
- 네 번째 파도를 막으면 폭격 지점을 지나고, 남은 두 파도를 막으면 돌아갑니다.

### 제7막 아군 공수 강하

- **문**: 문이 열리고 5.6초 뒤 초록 불이 켜집니다. 그때부터 뛸 수 있고, 12초까지 망설이면 떠밀립니다.
- **강하**: 고도 250m에서 뛰어 1.5초 뒤 낙하산이 펴집니다. 바람은 높이마다 방향이 다릅니다. 불빛 원(반지름 12m) 안에 내리면 점수가 붙습니다.
- **서치라이트**: 셋이 하늘을 훑습니다. 오래 드러나면 예광탄이 노리지만, 공중에서 쓰러지지는 않습니다.
- **지상**: 내린 자리에서 바로 보병 전투가 이어집니다. 분대 6명이 둘레에 모입니다.

### 제8막 하늘의 결투

- 기수는 겨눈 곳을 따라 돌고, 손을 떼면 날개와 기수가 스스로 수평으로 돌아옵니다. 뒤집히지 않습니다.
- 속도는 스로틀로 초속 46~86m, 부스트가 34를 더합니다. 부스트는 4초를 쓰고 9초에 다시 찹니다.
- 아군 전투기 3기가 함께 싸우고 스스로 격추합니다. 적은 플레이어와 아군을 나눠 노리고, 겨눠지면 꺾어 달아납니다.
- 땅에 부딪히지 않게 기수가 저절로 들리고, 싸움터 밖으로 나가면 돌아옵니다. 4분을 버티면 남은 적이 물러납니다.

폭격기, 전투기, 낙하산, 구름, 들판, 엔진과 기관총 소리는 모두 코드로 만든 도형과 셰이더, Web Audio 합성입니다.

## 8주차에 추가된 것: 통합 캠페인

아래는 6막이던 v0.8.0의 설명입니다. 제5막 「마지막 신호」는 이제 제11막입니다.

타이틀의 「작전 캠페인」을 누르면 캠페인 시트가 열립니다. 이어 하기, 열린 막 고르기, 작전 일지, 처음부터가 모두 여기에 있습니다. 앞 막의 결과는 다음 막에 이어지고, 막을 깨는 순간 체크포인트가 저장됩니다.

| 막 | 자리 | 이겨야 하는 것 | 다음 막으로 |
| --- | --- | --- | --- |
| 서막 · 함포 지원 | 구축함 함포 | 토치카 3기 파괴 | 전환 컷신. 잔해와 구덩이가 해변에 남는다 |
| 제1막 · 새벽 상륙 | 보병 | 교두보 A, 돌파구 B 점령 | 공습 경보와 「대공포 탑승」 |
| 제2막 · 대공포 방어 | 2연장 대공포 | 적 공격기 15기 격추 | 완료 카드 → 19초 전차 컷신 |
| **제3막 · 전차 돌파 (신규)** | 아군 전차 | 바리케이드 4곳, 적 차량·진지 9곳, 전선 관문 | 완료 카드 → 시가지 |
| 제4막 · 꺼진 시계탑 | 보병 | 시계탑 B 점령, 중계기 3기 파괴 | 완료 카드 → 절벽 |
| 제5막 · 마지막 신호 | 보병 | 관측소 C 점령, 지원 요청 6초 송신 | 통합 엔딩 |

- **체크포인트**: 진행, 막별 기록, 최고 총점은 `ironfront.campaign6`에 저장됩니다. 망가진 값은 칸마다 기본값으로 읽습니다. 3막 캠페인(`ironfront.campaign`)과 다중 시점(`ironfront.multiview`)의 저장은 따로입니다. 제1·4·5막을 끝내면 작전 일지도 지금처럼 열립니다.
- **실패**: 그 막만 처음부터 다시 합니다. 앞 막의 기록과 체크포인트는 그대로입니다.
- **통합 엔딩**: 총점, 막별 기록 카드 6장, 분대의 뒷이야기, 최고 기록 갱신 여부가 나옵니다. 총점은 여섯 막의 점수에 30분 안에 마친 만큼의 시간 점수를 더합니다.

### 제3막 전차 돌파

출발선에서 전선 관문 한가운데까지 282m입니다. 해변, 방벽 틈, 밭과 마을, 능선의 고갯길, 골짜기를 차례로 지납니다. 아군 전차 2대와 분대원 6명이 함께 밀고 갑니다.

- **주포**: 재장전 2.6초, 포탄은 초속 150m로 날며 떨어집니다. 조준선을 적 가까이에 두면 사통 장치가 거리와 앞지름을 맞춥니다. 직격은 100, 4.8m 안의 폭발은 거리에 따라 최대 46을 깎습니다. 포탄은 40발이고, 바리케이드를 부술 때마다 12발과 내구도 18을 채웁니다.
- **적**: 경전차 4대(내구 160), 장갑차 2대(100), 대전차 진지 3곳(90)과 보병 12명입니다. 바리케이드는 내구 200으로 두 발이면 무너집니다. 적은 쏘기 1.8초 전부터 겨누며, 그동안 경고와 방향이 뜹니다. 한꺼번에 플레이어를 노리는 적은 대체로 둘까지입니다.
- **아군**: 전차 2대는 옆에서 따라오며 스스로 쏘고, 적의 포격도 나눠 받습니다. 분대원은 전차 뒤에 붙어 적 보병과 싸웁니다.
- **부서지는 것**: 돌담, 모래주머니, 울타리, 나무는 밀고 지나갈 수 있습니다. 집과 철골은 포탄으로만 부서지고, 드럼통은 터지며 둘레를 함께 부숩니다. 부순 전차는 불타며 연기 기둥을 남깁니다.
- **관문**: 바리케이드와 적을 모두 부수면 열리고, 안에서 7초를 버티면 확보합니다. 실제 규칙으로 도는 봇은 65~68초에 끝냈습니다.

전차, 전선 지형, 포성, 궤도 소리는 모두 코드로 만든 도형과 Web Audio 합성입니다.

## 7주차에 추가된 것: 다중 시점 상륙전

타이틀의 「다중 시점 상륙전」을 누르면 카드 없이 바로 시작합니다. 한 자리에서 한 일이 다음 자리의 전장에 그대로 남습니다.

| 시점 | 하는 일 | 다음으로 넘어가는 때 |
| --- | --- | --- |
| 1. 해군 함포 | 해안에서 140m 떨어진 구축함에서 토치카 P1·P2·P3를 포격 | 셋을 모두 부수면 5초 컷신 뒤 상륙정으로 |
| 2. 상륙 보병 | 캠페인 1막과 같은 규칙으로 교두보 A, 돌파구 B 점령 | B를 점령하면 공습 경보와 「대공포 탑승」 단추 |
| 3. 대공포 사수 | 2연장 대공포로 적 공격기 세 편대(4·5·6기) 격추 | 15기를 모두 떨어뜨리면 완료 카드 |

- **함포**: 재장전 3.2초, 비행 시간은 거리에 따라 1.2~2.0초입니다. 토치카의 내구도는 100이고 4.5m 안의 직격은 60, 9m 안의 근접은 30을 깎아 직격 두 발이면 무너집니다. 조준경에는 방위, 거리, 탄착 예정 시간이 나오고, 빗나가면 어느 쪽으로 몇 m 벗어났는지 알려 줍니다. 배율은 1배와 3배입니다.
- **함포가 남긴 것**: 부순 토치카는 보병 시점에서 처음부터 꺼져 있습니다. 무너진 콘크리트와 연기, 포탄이 떨어진 자리의 구덩이와 그을음이 남고, 내리자마자 분대원이 조용한 토치카 이야기를 합니다.
- **대공포**: 초당 10발을 두 총열이 번갈아 쏘고, 탄속은 초속 190m입니다. 계속 쏘면 4초 남짓에 과열되어 2.5초 동안 쏠 수 없습니다. 노란 고리는 지금 쏘면 맞는 자리이고, 붉은 꺾쇠는 고른 기체입니다.
- **급강하**: 경고가 뜨고 폭탄이 떨어질 땅에 붉은 고리가 생깁니다. 맞으면 아군 티켓이 10~15장 줄고, 떨어뜨리기 전에 격추하면 막을 수 있습니다. 모두 맞아도 150장이라 200장으로 앉으면 지지 않습니다. 티켓이 0이 되면 「다시 방어」로 그 시점만 다시 합니다.
- **완료 카드**: 세 시점의 기록과 총점, 분대의 뒷이야기가 나옵니다. 최고 점수는 브라우저의 `ironfront.multiview`에 저장되고 캠페인 진행과 섞이지 않습니다.

구축함, 공격기, 대공포, 구덩이는 모두 코드로 만든 도형이고, 함포음·사이렌·급강하음·대공포음은 Web Audio로 합성합니다.

## 6주차에 추가된 것: 스토리 캠페인

지금은 통합 캠페인의 제1막, 제4막, 제5막으로 들어가 있습니다. 규칙과 이야기는 그대로입니다.

첫 차단파가 솔바크의 불을 껐습니다. 남은 불빛은 절벽 관측소의 등 하나이고, 해가 지면 둘째 차단파가 옵니다. 바깥에 지원을 부를 송신기는 그 관측소에만 있습니다.

| 막 | 맵 | 이겨야 하는 것 | 대화 장면 |
| --- | --- | --- | --- |
| 1. 새벽 상륙 | 해안 | 해변 교두보 A와 방벽 돌파구 B 점령 | 15 |
| 2. 꺼진 시계탑 | 시가전 | 시계탑 광장 B 점령, 차단 중계기 3기 파괴 | 12 |
| 3. 마지막 신호 | 해안의 절벽 | 절벽 관측소 C 점령, 지원 요청 6초 송신 | 11 |

- **브리핑 카드**: 막마다 손그림 느낌의 전술 지도(코드로 그린 SVG), 목표, 편성, 노바의 명령과 분대원의 한마디가 나옵니다. Enter로 출격하고 Esc로 닫습니다.
- **무전 대화**: 전투를 멈추지 않고 화면 아래 자막으로 한 줄씩(2.4~3초) 이어집니다. 38개 장면이 상륙, 철조망 돌파, 점령, 중계기 파괴, 위기 같은 순간에 맞춰 나옵니다. 말하는 동안 무전 표시등이 켜지고, 적의 목소리면 붉어집니다. 대화 중에는 급한 상황 무전만 끼어듭니다.
- **차단 중계기**: 야적장 남쪽, 북동 뒷골목, 하천 길에 서 있습니다. 내구도는 360이고 폭발은 두 배로 먹힙니다. 남은 수만큼 미니맵에 잡음이 끼고 무전이 지직거립니다. 중계기 자리는 미니맵에 붉은 표식으로 또렷합니다.
- **지원 요청**: 관측소를 점령하면 단추가 뜹니다. F나 단추를 누르면 6초 동안 송신하고, 그동안 남은 적이 모두 몰려옵니다.
- **디브리프와 엔딩**: 막을 끝내면 전투 기록, 분대의 뒷이야기, 새로 열린 일지, 다음 막 예고가 나옵니다. 3막 뒤에는 총평과 다음 작전 예고가 붙은 최종 리포트가 뜹니다.
- **작전 일지**: 작전 일지 11편, 들은 무전 다시 보기, 분대원 6명과 노바의 막별 기록 21편을 모읍니다. 잠긴 글에는 여는 방법이 적혀 있습니다. 타이틀과 일시정지에서 엽니다.
- **저장**: 진행은 브라우저에 저장되고, 새로고침하면 하던 막부터 이어집니다. 캠페인 시트의 「처음부터」를 두 번 누르면 지워집니다. 자유 모드의 선택과 규칙은 캠페인과 섞이지 않습니다.

### 상륙의 저항

캠페인 1막과 자유 해안 모드에 함께 적용됩니다.

- **첫 파도 35초**: 수비병 3명이 늘고, 적 5명이 교두보 뒤 진지에 미리 서 있습니다. 쓰러진 적은 5초가 아니라 3.2초 만에 돌아옵니다. A를 점령하면 첫 파도도 끝납니다.
- **제압사격**: 해변을 보는 토치카는 표적이 없어도 모래밭을 훑습니다. 물과 모래가 튀고 소리가 나지만 이 탄에는 아무도 다치지 않습니다. 먼 기관총 소리와 포격도 잦아집니다.
- **내린 직후의 보호**: 앞에 엄폐물이 있는 자리에 내립니다. 2초는 무적이고, 받는 피해는 10초에 걸쳐 20%에서 100%로 돌아옵니다. 그 10초 동안은 체력이 1 밑으로 내려가지 않고, 8초까지는 토치카가 겨누지 않습니다. 전선 1에서 부활할 때도 같습니다.
- **경고**: 탄이 2초 안에 5발 넘게 가까이 떨어지면 노바가 "고개 숙여! 벙커 기관총!"이라고 알립니다.

## 5주차에 추가된 것

- **모드 선택**: 타이틀의 카드 두 장으로 고릅니다. 처음에는 시가전이고, 고른 모드는 브라우저에 저장되어 다시 시작하거나 새로고침해도 남습니다. 배경 전투·브리핑·작전 기록·엔딩도 모드에 맞게 바뀝니다.
- **상륙정 오프닝**: 상륙정이 해안에 닿고 램프가 내려오면 분대원 6명과 함께 해변으로 뛰어나갑니다. 4.6초 동안 조작이 잠기고, 언제든 건너뛸 수 있습니다.
- **해안 맵**: 서쪽 바다에서 동쪽으로 젖은 모래밭, 방벽, 절벽이 이어집니다. 물결과 거품은 셰이더로 그리고, 파도 소리와 같은 박자로 밀려왔다 빠집니다. 철조망, 삼각 장애물, 모래주머니와 부서지는 엄폐물 90개가 있습니다.
- **3단계 전선**: 거점은 A, B, C 순서로만 열립니다. 하나를 점령할 때마다 양 팀의 본부와 분대의 목표가 다음 전선으로 옮겨 갑니다.
- **기관총 토치카**: 방벽의 2개가 모래밭을, 절벽의 1개가 보급 진지를 점사로 쓸어 냅니다. 사격권에 들어가면 방향과 거리가 경고로 뜨고, 허리 높이 엄폐물 뒤에 서 있기만 해도 안전합니다.
- **해안의 소리와 연출**: 파도, 먼 포격과 물기둥, 상륙정 램프, 토치카 연사를 모두 합성합니다. 모래밭에는 주기적으로 연막이 피어오릅니다. 시가전에서는 모두 꺼집니다.

## 4주차에 추가된 것

- **분대 명령**: 분대원 6명에게 집결, A·B·C 거점 공격, 방어를 지시합니다. 분대는 실제로 플레이어를 따라다니거나, 그 거점으로 가서 점령하거나, 거점 안에서 버팁니다. 목표에는 하늘색 깃발·링·빛기둥과 미니맵 깃발이 서고, 분대가 무전으로 답합니다. 방어를 고르면 마지막으로 명령한 거점을, 없으면 가장 가까운 아군·중립 거점을 지킵니다.
- **정찰 드론**: 처치 1칸, 거점 점령·방어 2칸으로 게이지 3칸을 채우면 8초 동안 모든 적의 위치를 벽 너머까지 비춥니다.
- **부착물**: 소총·기관단총·지정사수총에 조준경, 소음기, 대용량 탄창 중 하나를 답니다. 타이틀이나 배치 선택의 「장비 설정」에서 고르고, 다음 배치부터 적용되며 브라우저에 저장됩니다.
- **환경 프리셋**: 주간 흐림, 황혼, 야간 중에서 고르면 바로 바뀌고 다음 매치에도 유지됩니다.
- **타격감**: 무기마다 다른 반동 흐름, 명중 30ms·처치 50ms의 짧은 멈칫거림, 처치 확정음, 8m 안 근접 명중의 화면 흔들림이 있습니다.
- **킬피드·연승·점수판**: 킬피드에 무기 이름과 연속 처치 수가 나오고 5줄까지만 남습니다. 쓰러지지 않고 5명을 처치하면 「연승」 배지가 붙습니다. 점수판은 Tab을 누르고 있는 동안 보입니다.

## 3주차에 추가된 것

전투를 멈추거나 조작을 빼앗는 연출은 없습니다.

- **작전 브리핑**: 타이틀의 「작전 브리핑」을 누르면 9.5초짜리 3컷이 실제 맵 위에서 재생됩니다. 언제든 건너뛰거나 바로 PLAY할 수 있고, 저절로 재생되지 않습니다.
- **전술 무전**: 시작, 부활, 점령, 거점 상실, 교전, 드럼통 연쇄 폭발, 더블킬·트리플킬·에이스, 티켓 100·50 때 노바와 분대원, 적 정예가 한 줄씩 말합니다. 한 번에 하나만 3초 동안 화면 왼쪽 아래(모바일은 조작 버튼 위)에 뜹니다.
- **작전 기록**: 타이틀과 일시정지에서 여는 설정집입니다. 작전 개요, 진영·분대원, 무기를 볼 수 있고, 닫아도 일시정지는 유지됩니다.
- **엔딩 리포트**: 승패에 따라 다른 결말과 노바의 마지막 무전, 이번 라운드의 전투 기록 9가지를 보여 줍니다.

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
| 5 | 연막탄 (분대 명령이 열려 있으면 방어 명령) | 구름 버튼 (남은 수 배지) |
| X, 이어서 1 · 2 · 3 · 4 · 5 | 분대 명령: 집결 · A 공격 · B 공격 · C 공격 · 방어 (X, Esc로 닫기) | 깃발 버튼, 이어서 명령 누르기 |
| V | 정찰 드론 (게이지가 가득 찼을 때) | 드론 버튼 |
| Tab 누르고 있기 | 점수판 | 줄 셋 버튼 |
| 타이틀·배치 선택의 「장비 설정」 | 부착물과 전장 환경 고르기 | 같은 버튼 |
| 쓰러졌을 때 1 · 2 · 3 · 4 또는 클릭 | 본부 · A · B · C 배치 선택 | 지도에서 누르기 |
| (없음) | 조준 보조 켜기/끄기 | 조준 보조 버튼 |
| F | 지원 요청 (제11막에서 관측소를 점령한 뒤) | 지원 요청 단추 |
| M | 음소거 | 스피커 버튼 |
| Esc | 일시정지, 작전 기록·일지 닫기 | 일시정지 버튼, 닫기 버튼. 캠페인 카드와 일지는 뒤로가기로도 닫힘 |
| 작전 브리핑 카드에서 Enter · Esc | 출격 · 닫기 | 출격 · 건너뛰기(상륙 연출 없이 시작) · 닫기 버튼 |
| 브리핑 중 Esc · Space | 건너뛰고 타이틀로 | 건너뛰기 버튼 |
| 브리핑 중 Enter | 바로 전장으로 | PLAY 버튼 |
| 타이틀의 모드 카드 클릭 | 시가전 · 해안 상륙작전 고르기 | 카드 누르기 |
| 상륙 오프닝 중 Space · Enter · Esc 또는 클릭 | 건너뛰고 바로 돌격 | 화면 아무 곳이나 누르기, 건너뛰기 버튼 |

다중 시점 상륙전에서만 쓰는 조작입니다. 시점 2는 위의 표와 같습니다.

| 시점 | PC | 동작 | 모바일 |
| --- | --- | --- | --- |
| 1. 함포 | 마우스 | 조준 (잠기지 않아도 됨) | 화면 드래그 |
| 1. 함포 | 좌클릭, Space | 한 발 발사 (눌러도 한 발씩) | 빨간 버튼 |
| 1. 함포 | 우클릭 | 배율 1배 · 3배 | 배율 버튼 |
| 경보 뒤 | F 또는 단추 클릭 | 대공포 탑승 | 「대공포 탑승」 단추 |
| 3. 대공포 | 마우스 | 조준 (좌우 한 바퀴, 위아래 5~85도) | 화면 드래그 |
| 3. 대공포 | 좌클릭, Space 누르고 있기 | 연사 | 빨간 버튼 누르고 있기 |
| 컷신 | Space · Enter · Esc | 건너뛰기 (0.6초 뒤부터) | 건너뛰기 버튼 |
| 완료 · 실패 카드 | Esc | 타이틀로 | 뒤로가기, 「타이틀로」 버튼 |

제3막 전차 돌파에서만 쓰는 조작입니다.

| PC | 동작 | 모바일 |
| --- | --- | --- |
| W · S | 전진 · 후진 | 왼쪽 스틱 위아래 |
| A · D | 차체를 왼쪽 · 오른쪽으로 돌리기 | 왼쪽 스틱 좌우 |
| 마우스 | 포탑과 포신 조준 (잠기지 않아도 됨) | 오른쪽 화면 드래그 |
| 좌클릭, Space | 주포 발사 | 빨간 버튼 |
| 우클릭 누르고 있기 | 3배 망원 조준 + 기관총 연사 | 1x/3x 버튼으로 망원 켜기/끄기 |
| E 누르고 있기 | 망원 없이 기관총만 연사 | 기관총 버튼 누르고 있기 |
| 컷신에서 Space · Enter · Esc | 건너뛰기 (0.6초 뒤부터) | 건너뛰기 버튼 |
| Esc | 일시정지, 카드에서는 타이틀로 | 일시정지 버튼, 뒤로가기 |

9주차의 새 막에서 쓰는 조작입니다. 제5막과 착지한 뒤의 제7막은 맨 위 보병 표와 같습니다. 어느 막에서도 마우스가 잠기지 않아도 됩니다.

| 막 | PC | 동작 | 모바일 |
| --- | --- | --- | --- |
| 6. 폭격기 | 마우스 | 터렛 조준 (좌우 한 바퀴, 위아래 −16~80도) | 화면 드래그 |
| 6. 폭격기 | 좌클릭, Space 누르고 있기 | 쌍열 기관총 연사 | 빨간 버튼 누르고 있기 |
| 7. 수송기 문 | Space | 초록 불에 강하 | 「강하」 버튼 |
| 7. 낙하산 | WASD, 방향키 | 보는 방향을 기준으로 앞뒤·좌우로 흐르기 | 왼쪽 스틱 |
| 7. 낙하산 | 마우스 | 둘러보기 (3초 동안 손을 떼면 집결지를 본다) | 오른쪽 화면 드래그 |
| 8. 전투기 | 마우스 | 기수 돌리기 | 왼쪽 스틱 (놓으면 수평으로) |
| 8. 전투기 | A · D, ← · → | 선회 보조 | |
| 8. 전투기 | W · S, ↑ · ↓, Ctrl | 스로틀 올리기 · 내리기(S, ↓, Ctrl) | |
| 8. 전투기 | Shift 누르고 있기 | 부스트 | ≫ 버튼 누르고 있기 |
| 8. 전투기 | 좌클릭, Space 누르고 있기 | 기관총 연사 | 빨간 버튼 누르고 있기 |
| 카드 · 시트 | Esc | 닫기 (완료·실패 카드는 타이틀로) | 뒤로가기 |

10주차의 새 막에서 쓰는 조작입니다. 나머지는 맨 위 보병 표와 같습니다. 두 막에는 분대 명령과 드론이 없습니다.

| 막 | PC | 동작 | 모바일 |
| --- | --- | --- | --- |
| 9. 벙커 | E | 앞의 문 여닫기 | 「문」 버튼 (손이 닿으면 켜짐) |
| 9. 벙커 | 5 | 연막탄 | 구름 버튼 |
| 10. 장갑 | 마우스 | 발사기 조준 | 오른쪽 화면 드래그 |
| 10. 장갑 | 좌클릭, Space | 로켓 발사 | 로켓 버튼 |
| 10. 장갑 | 우클릭 누르고 있기, V(켜기/끄기) | 3배 조준경 | ×3 버튼 (켜기/끄기) |
| 10. 장갑 | R | 재장전 (저절로도 됨) | 재장전 버튼 |

분대 명령 패널이 열려 있는 동안에도 계속 움직일 수 있고, 숫자키는 무기 전환 대신 명령을 고릅니다. 명령을 내리면 패널은 저절로 닫힙니다. 버튼을 마우스로 누를 수 있게 그동안 시점은 멈춥니다. 점수판은 일시정지 화면의 「점수판」으로도 열 수 있습니다.

마우스 잠금을 브라우저가 거부해도 게임은 그대로 진행됩니다.

## 게임 규칙

- **거점**: 원 안에 아군이 더 많으면 점령이 진행됩니다. 인원 차이가 클수록 빠르고, 적이 섞여 있으면 느려지며, 동수면 멈춥니다. 적 거점은 중립을 거쳐 넘어옵니다.
- **티켓**: 보유 거점 수에 비례해 상대 티켓이 줄고, 한 명이 쓰러질 때마다 그 팀 티켓이 1장 줄어듭니다.
- **부활**: 3초 뒤 고른 곳에서 부활합니다. 본부와 아군이 점령한 거점만 고를 수 있고, 고르지 않거나 기다리는 사이 거점을 빼앗기면 본부로 갑니다.
- **엄폐물 내구도**: 상자 80, 모래주머니 120, 드럼통 45. 봇의 총알은 엄폐물에 30%만 피해를 줍니다. 다시 시작하면 모두 복구됩니다.
- **수류탄**: 같은 팀은 다치지 않습니다(자기 수류탄은 예외). 드럼통 폭발은 팀을 가리지 않습니다.
- **연속 처치**: 4초 안에 이어서 쓰러뜨리면 더블킬, 트리플킬, 멀티킬, 에이스로 올라갑니다.
- **연승**: 시간제한 없이, 쓰러지지 않고 5명을 처치할 때마다 무전이 나옵니다. 쓰러지면 0부터 다시 셉니다.
- **발각**: 총을 쏘면 총성이 닿는 거리의 적이 3초 동안 쏜 자리를 경계하고, 2.5초 동안 미니맵의 내 위치에 붉은 발각 표시가 뜹니다. 총성 거리는 VK-7 45m, LR-10 60m, BR-8 50m, VP-9 35m이고 소음기를 달면 0m입니다.
- **전투 기록**: 명중률은 적을 맞힌 발사 수 ÷ 전체 발사 수이고, 산탄총은 한 번 쏜 것을 한 발로 셉니다. 거점 점령은 원 안에 있을 때 점령된 거점 수, 거점 방어는 아군 거점 안으로 들어온 적을 쓰러뜨린 수입니다.
- **무전**: 같은 소식은 5~8초 간격을 두고, 티켓 100·50 알림은 팀마다 라운드에 한 번만 나옵니다. 급한 소식이 먼저 나가고, 5초 넘게 밀린 소식은 버립니다. 쓰러진 분대원은 말하지 않습니다.
- **보급**: 기지나 아군 거점에 머물면 탄약과 수류탄이 채워지고, 잠시 맞지 않으면 체력이 회복됩니다.

### 해안 상륙작전

- **전선**: 열린 거점 하나만 점령할 수 있습니다. 점령 방식은 시가전과 같고, 점령한 단계는 되빼앗기지 않습니다. 절벽 관측소를 점령하면 승리합니다.
- **티켓**: 거점은 티켓을 깎지 않고, 한 명이 쓰러질 때마다 그 팀 티켓이 1장 줄어듭니다. 아군 티켓이 0이 되면 패배하고, 적 티켓이 0이 되면 적이 더 증원되지 않습니다.
- **부활**: 본부와 이미 점령한 단계만 고를 수 있습니다. 본부는 해변, 방벽 앞, 절벽 입구로 나아갑니다.
- **분대 명령**: 어느 거점을 공격하라고 해도 지금 열린 거점으로 갑니다. 방어는 점령한 거점에도 내릴 수 있고, 전선이 넘어가면 공격·방어 명령이 새 거점으로 이어집니다.
- **토치카**: 사거리 32m, 시야 110도입니다. 1.1초 동안 보이면 7발 점사를 시작합니다. 내구도는 600이고, 총알은 절반만, 폭발은 두 배로 먹힙니다. 방벽의 둘은 전선 2와 3이 열릴 때 하나씩 무력화되고, 절벽의 하나는 부술 때까지 남습니다.
- **철조망**: 걸리면 이동 속도가 40%로 줄고 0.7초마다 체력이 4씩 깎입니다. 철조망 때문에 쓰러지지는 않습니다.

| 키 | 무기 | 방식 | 탄창 / 예비 | 피해 (몸통 / 헤드샷) | 최소 피해 거리 | 재장전 | 용도 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | VK-7 돌격소총 | 자동, 분당 690발 | 30 / 120 | 27 / 51 | 75m에서 17 | 2.1초 | 중거리 |
| 2 | LR-10 지정사수총 | 반자동, 고배율 조준경 | 10 / 50 | 58 / 139 | 160m에서 46 | 2.5초 | 장거리, 헤드샷 한 발 |
| 3 | BR-8 산탄총 | 펌프, 9펠릿 | 7 / 35 | 펠릿당 17 / 24 | 26m에서 4 | 2.7초 | 근거리 |
| 4 | VP-9 기관단총 | 자동, 분당 900발 | 32 / 160 | 18 / 25 | 34m에서 7 | 1.45초 | 근거리 돌격 (이동 12% 빠름) |

### 부착물

| 부착물 | 효과 |
| --- | --- |
| 없음 (기본) | 위 표의 제원 그대로 |
| 조준경 | 조준 배율 약 1.5배, 조준 사격 탄퍼짐 45% 감소, 반동 회복 1.5배. VK-7과 VP-9도 조준경 화면을 씁니다 |
| 소음기 | 총성이 적에게 들리지 않아 경계도 발각 표시도 없습니다. 총구 화염과 소리도 작아집니다 |
| 대용량 탄창 | 탄창과 예비탄 +50% (VK-7 45 / 180), 재장전 15% 느림 |

산탄총에는 달 수 없습니다.

## 환경 프리셋

| 프리셋 | 모습 | 날씨 입자 |
| --- | --- | --- |
| 주간 흐림 `overcast` | 밝은 잿빛 하늘, 부드러운 그림자 | 빗줄기 |
| 황혼 `dusk` (기본) | 지난 버전과 같은 노을 | 떠다니는 먼지 |
| 야간 `night` | 짙은 남색 하늘, 달과 별, 가까운 가로등·거점 조명 | 옅은 안개 |

셋 다 같은 맵을 쓰고 규칙은 바뀌지 않습니다. 야간의 점광원은 가까운 가로등 4개(터치 기기는 2개)에만 켜고 그림자를 만들지 않습니다. 비와 안개는 한 번의 인스턴스 드로우로 그립니다.

## 구조

```
src/core/   순수 게임 규칙 (DOM·three.js 없음, 테스트 대상)
            physics 이동 · hit 히트박스 · weapons 무기 · explosion 폭발
            covers 엄폐물 · feedback 피격 방향/연속 처치 · assist 조준 보조 · casings 탄피
            conquest 거점/티켓 · layout 맵 · nav 길찾기 · ai 봇 · sim 매치 진행
            briefing 브리핑 시간표 · radio 무전 대기열 · ending 전투 기록/엔딩 리포트
            squad 분대 명령 · drone 정찰 게이지 · attachments 부착물
            environment 환경 프리셋 · scoreboard 점수판
            mode 모드 선택 · landing 상륙 오프닝 · landmap 해안 맵
            frontline 3단계 전선 · pillbox 토치카 · ambient 해안 앰비언스
            campaign 막·목표·진행 저장·장면 조건 · dialogue 대화 재생
            jammer 차단 중계기 · uplink 지원 요청 · assault 상륙 저항과 보호
            multiview 세 시점의 순서·컷신·점수 저장 · naval 함포 · aa 대공포와 적 공격기
            campaign12 열두 막의 순서·체크포인트·기록·총점·옛 저장 이어받기 (campaign10의 규칙 위에 얹는다)
            smoke 연막 구름·시선 가림·은폐 · cqb 벙커의 문·구역·소리·기관총 · bunkermap 벙커 맵
            antitank 부위 판정·로켓 탄도·재장전·장갑 파도 · crossmap 교차로 맵
            campaign10 열 막의 순서·체크포인트·기록·총점·옛 저장 이어받기 (campaign6의 여섯 막 규칙 위에 얹는다)
            airdrop 적 공수 저지 · bomber 폭격기 터렛 · drop 강하와 지상 합류 · dogfight 공중전
            flight 탄 비행·예측 조준·선회 (폭격기·공중전 공용) · fieldmap 들판과 마을 맵
            campaign6 여섯 막의 순서·기록·총점 · tank 전차전 규칙과 탄도 · front 전차 전선 맵
            resistance 해변의 잔존 저항 · firstwave 첫 파도의 희생 · losses 편대에서 떨어지는 기체 · battery 아군 대공포
            hdri HDRI의 자리·폴백·환경광 세기 · grading 프리셋별 컬러 그레이딩
src/view/   three.js 렌더링: 월드, 바다·상륙정·토치카(coast), 하늘, 날씨, 병사, 1인칭 무기, 효과, 명령·정찰 표식, 중계기, 구축함·잔해·구덩이(naval), 대공포·공격기(aa), 전차와 추격 카메라(tank), 전차 전선(front), 비행기·낙하산(planes), 구름바다와 먼 땅(sky)
            연기(smoke), HDRI 하늘과 환경맵(hdri), 후처리(post)
src/view/missions/  제5~10막의 장면. 막에 들어갈 때 동적 import로 내려받는다
src/ui/     HUD, 분대 명령·점수판·장비 설정, 브리핑·무전·작전 기록·엔딩 화면
            campaign 캠페인 화면 · briefmap 전술 지도 SVG · overlays 뒤로가기로 창 닫기 · tabs 탭
            multiview 다중 시점의 조준경·대공포 HUD와 완료 카드
            campaign12 캠페인 시트·컷신·막 카드·통합 엔딩 · tank 전차 HUD · missions 제5~10막의 HUD
src/story.ts  세계관·캠페인·일지 글과 브리핑 카메라 (순수 데이터)
src/input.ts  키보드·마우스·터치    src/audio.ts  사운드 합성
src/game.ts   루프, 카메라, 화면 상태    src/multiview.ts  다중 시점 상륙전의 진행
src/campaign12.ts  12단계 캠페인의 진행과 저장    src/tankfront.ts  전차 막의 진행(규칙과 화면·소리 잇기)
src/missions/  제5~10막의 진행: 입력 → 규칙(core) → 화면·HUD·소리
src/beach.ts  해변의 저항과 첫 파도의 진행    public/hdri/  노을 HDRI와 출처
tests/      Vitest 898개 (v0.10.0까지 815 + v0.10.1 83: v101-visual 27 · losses 20 · beach 19 · battery 17)
```

`core`가 매 프레임 이벤트(발사, 명중, 점령 등)를 내보내고 `view`·`ui`·`audio`가 받아 표현합니다. 맵은 시가전이 `layout.ts`, 해안이 `landmap.ts`, 제5·7막의 들판이 `fieldmap.ts`, 제9막의 벙커가 `bunkermap.ts`, 제10막의 교차로가 `crossmap.ts`이고, 각 파일 한 곳에서 충돌, 그래픽, 미니맵, 길찾기가 모두 만들어집니다.

## 자동 검증용 훅

주요 버튼과 HUD에는 `data-testid`가 있습니다 (`title-play`, `hud-hp`, `hud-ammo`, `hud-weapon`, `hud-cover`, `hud-killstreak`, `hud-aim-assist`, `hit-direction`, `grenade-warning`, `spawn-select`, `spawn-option-hq/a/b/c`, `spawn-timer`, `spawn-confirm`, `title-aim-assist`, `pause-aim-assist`, `touch-aim-assist-toggle`, `point-a/b/c`, `touch-*` 등). 3주차에는 `title-briefing`, `title-codex`, `pause-codex`, `briefing`, `briefing-title`, `briefing-subtitle`, `briefing-skip`, `briefing-play`, `radio-toast`, `radio-callsign`, `radio-text`, `codex`, `codex-tab-ops/factions/weapons`, `codex-close`, `end-ending`, `end-epilogue`, `end-record`, `end-quit`이 늘었습니다. 4주차에는 `hud-squad`, `squad-panel`, `squad-order-follow/attack-a/attack-b/attack-c/defend`, `touch-squad`, `hud-drone`, `drone-hud`, `touch-drone`, `title-loadout`, `spawn-loadout`, `loadout`, `loadout-tab-rifle/smg/dmr`, `loadout-rifle-none/scope/suppressor/extended`(`smg`·`dmr`도 같은 규칙), `loadout-close`, `env-preset-overcast/dusk/night`, `winstreak`, `scoreboard`, `scoreboard-ally/enemy/points/mine/squad`, `scoreboard-close`, `pause-scoreboard`, `touch-scoreboard`가 늘었습니다. 5주차에는 `mode-select`, `mode-city`, `mode-landing`, `landing`(오프닝 화면), `landing-skip`, `frontline-hud`, `pillbox-warning`이 늘었습니다.

6주차에 늘어난 것은 다음과 같습니다.

| 화면 | `data-testid` |
| --- | --- |
| 타이틀·일시정지 | `title-campaign`, `campaign-progress`, `campaign-reset`, `title-journal`, `pause-journal` |
| 브리핑 카드 | `campaign-brief`, `campaign-brief-title`, `campaign-brief-facts`, `brief-map`, `campaign-brief-stakes`, `campaign-brief-objectives`, `campaign-brief-order`, `campaign-brief-scroll`, `campaign-brief-start`, `campaign-brief-skip`, `campaign-brief-close` |
| 전투 | `dialogue`, `dialogue-callsign`, `dialogue-text`, `dialogue-dots`, `radio-lamp`, `campaign-objectives`, `jam-status`, `uplink-btn`, `uplink-hud`, `landing-line`(상륙정 안의 무전) |
| 디브리프 | `debrief`, `debrief-title`, `debrief-stamp`, `debrief-scroll`, `debrief-lines`, `debrief-record`, `debrief-journal`, `debrief-teaser`, `debrief-next`, `debrief-quit` |
| 최종 리포트 | `end-review`, `end-next` |
| 작전 일지 | `journal`, `journal-count`, `journal-tab-log/radio/squad`, `journal-log/radio/squad`, `journal-scroll`, `journal-close` |

8주차 통합 캠페인에서 늘어난 것은 다음과 같습니다. `title-campaign`은 이제 캠페인 시트를 엽니다.

| 화면 | `data-testid` |
| --- | --- |
| 캠페인 시트 | `campaign-select`, `campaign-stage-0`~`campaign-stage-5`, `campaign-continue`, `campaign-journal`, `campaign-reset`, `campaign-best`, `campaign-select-scroll`, `campaign-select-close` |
| 전차 컷신 | `campaign6-cut`, `campaign6-cut-line`, `campaign6-cut-skip` |
| 전차 HUD | `tank-hud`, `tank-objective`, `tank-targets`, `tank-armor`, `tank-ammo`, `tank-reload`, `tank-zoom`, `tank-reticle`, `tank-range`, `tank-hit`, `tank-msg`, `tank-warn` |
| 전차 터치 | `tank-stick`, `touch-tank-fire`, `touch-tank-zoom`, `touch-tank-mg` |
| 막 완료 카드 | `campaign6-debrief`, `campaign6-debrief-title`, `campaign6-debrief-lines`, `campaign6-debrief-record`, `campaign6-debrief-teaser`, `campaign6-continue`, `campaign6-quit` |
| 실패 카드 | `campaign6-failed`, `campaign6-retry`, `campaign6-failed-quit` |
| 통합 엔딩 | `campaign6-ending`, `campaign6-ending-title`, `campaign6-ending-score`, `campaign6-ending-best`, `campaign6-record-0`~`campaign6-record-5`, `campaign6-ending-lines`, `campaign6-ending-scroll`, `campaign6-ending-again`, `campaign6-ending-quit` |

9주차 10단계 캠페인에서 늘어난 것은 다음과 같습니다. 캠페인 시트와 카드의 이름은 8주차와 같고, 막 카드는 `campaign-stage-0`~`campaign-stage-9`, 엔딩의 기록 카드는 `campaign6-record-0`~`campaign6-record-9`입니다.

| 화면 | `data-testid` |
| --- | --- |
| 제5막 HUD | `airdrop-hud`, `airdrop-objective`, `airdrop-wave`, `airdrop-inbound`, `airdrop-downed`, `airdrop-landed`, `airdrop-line`, `airdrop-msg`, `airdrop-warn` |
| 제6막 HUD | `bomber-hud`, `bomber-reticle`, `bomber-lead`, `bomber-hit`, `bomber-heat`, `bomber-status`, `bomber-formation`, `bomber-wave`, `bomber-kills`, `bomber-msg`, `bomber-warn` |
| 제7막 HUD | `drop-hud`, `drop-alt`, `drop-wind`, `drop-zone`, `drop-hp`, `drop-expose`, `drop-hint`, `drop-warn`, `drop-msg`, `drop-result`, `drop-objective`(착지한 뒤) |
| 제8막 HUD | `dogfight-hud`, `dogfight-reticle`, `dogfight-lead`, `dogfight-hit`, `dogfight-hp`, `dogfight-speed`, `dogfight-alt`, `dogfight-kills`, `dogfight-left`, `dogfight-ally`, `dogfight-msg`, `dogfight-warn` |
| 터치 | `touch-bomber-fire`, `touch-drop-jump`, `touch-dogfight-fire`, `touch-dogfight-boost` |

10주차 12단계 캠페인에서 늘어난 것은 다음과 같습니다. 막 카드는 `campaign-stage-0`~`campaign-stage-11`, 엔딩의 기록 카드는 `campaign6-record-0`~`campaign6-record-11`입니다.

| 화면 | `data-testid` |
| --- | --- |
| 연막 | `smoke-count`(「연막 2」), `smoke-conceal`(「연기 은폐」), `touch-smoke`, `touch-smoke-count` |
| 제9막 HUD | `cqb-hud`, `cqb-sector`, `cqb-enemies`, `cqb-objective`, `cqb-hint`, `cqb-hp`, `cqb-msg`, `cqb-warn`, `touch-use` |
| 제10막 HUD | `atk-hud`, `atk-reticle`, `atk-sight`(겨눈 부위와 거리), `atk-hit`, `atk-rockets`, `atk-reload`, `atk-wave`, `atk-targets`, `atk-objective`, `atk-hp`, `atk-msg`, `atk-warn` |
| 제10막 터치 | `touch-atk-fire`, `touch-atk-zoom`, `touch-atk-reload` |

7주차 다중 시점 상륙전에서 늘어난 것은 다음과 같습니다.

| 화면 | `data-testid` |
| --- | --- |
| 타이틀 | `title-multiview` |
| 공통 | `multiview-hud`, `multiview-phase`, `multiview-cut`, `multiview-skip` |
| 함포 | `naval-scope`, `naval-hud`, `naval-marker`(표적마다 하나, 3개), `naval-reload`, `naval-targets`, `naval-impact-timer`, `naval-zoom`, `naval-msg`, `touch-naval-zoom` |
| 대공포 | `aa-mount-btn`, `aa-hud`, `aa-heat`, `aa-score`, `aa-kills`, `aa-wave`, `aa-lead`, `aa-warn`, `aa-reticle`, `aa-msg` |
| 완료 카드 | `multiview-debrief`, `multiview-stats`, `multiview-again`, `multiview-quit` |
| 실패 카드 | `multiview-failed`, `multiview-retry`, `multiview-failed-quit` |

```js
window.__IRONFRONT__.startMatch();             // 'city' 또는 'landing', 비우면 'city'
window.__IRONFRONT__.getState();
// { phase: 'title' | 'briefing' | 'playing' | 'paused' | 'ended',
//   player: { x, y, z, yaw, pitch, hp, ammo, reserve, weapon, weaponName, ads, moving,
//             dead, respawnRemaining, kills, deaths, grenades,
//             attachment: 'scope' | 'suppressor' | 'extended' | null },   // 지금 든 총에 달린 것
//   tickets: { ally, enemy },
//   points: [{ id, owner, progress, contested }],
//   bots: { ally, enemy, alive }, fps,
//   spawn: { open, options: [{ id: 'hq' | 'a' | 'b' | 'c', owned, selectable, selected }], remaining },
//   destructibles: { total, alive, destroyed, barrelsAlive },
//   killstreak: { count, label, run, badge },     // run: 쓰러지지 않고 처치한 수, badge: '' | '연승'
//   aimAssist: { enabled, targetAngle },          // 도, 표적이 없으면 null
//   incoming: { kind: 'hit' | 'grenade', angleDeg, ttl } | null,
//   hits: [{ angleDeg, ttl, heavy }],             // 화면에 떠 있는 피격 방향 (최대 3)
//   botGrenades: { active, warning, threat: { angleDeg, ttl, dist } | null },
//   render: { drawCalls, triangles },             // 그림자 패스를 포함한 프레임 합계
//   weapons: ['rifle', 'dmr', 'shotgun', 'smg'],
//   squad: { order: { type: 'follow' | 'attack' | 'defend', point: 'A' | 'B' | 'C' | null, since } | null,
//            members: [{ callsign, alive, state: 'free' | 'follow' | 'move' | 'capture' | 'hold' | 'fight' | 'down' }],
//            panelOpen },
//   drone: { charge, ready, active, remaining, scans: [{ x, z }] },   // scans는 활성 중에만
//   attachments: { rifle, smg, dmr },             // 다음 배치에 달릴 선택
//   stealth: { exposed, lastNoiseAt: { x, z, time } | null, noiseRadius },
//   feel: { hitstopMs, hitstopLeft, shake, recoil },   // hitstopMs는 마지막 값을 1초 남긴다, recoil은 도
//   environment: { preset: 'overcast' | 'dusk' | 'night', rain, fog },
//   visual: { hdri: { loaded, using, source: 'hdri' | 'procedural' }, ibl, toneMapping: 'ACESFilmic',
//             grading: { enabled, bloom, splitShadow, splitLight, vignette, grain } },   // 끄면 0과 '#ffffff'
//   hudStress,                                    // debug.hudStress()가 켜져 있는지
//   mode: 'city' | 'landing',
//   landing: { active, phase: 'idle' | 'ramp' | 'charge' | 'done' | 'skipped',
//              elapsed, duration, ramp, craft: { x, z },        // ramp는 0(닫힘)~1(열림)
//              resistance: { active, mgnests, infantry, shells, pillboxesAlive },   // 지금 쏠 수 있는 자리 수, shells는 떨어진 포탄
//              allyFallen, boats: [{ id: 1 | 2, hit, sunk }] },   // 첫 파도에서 쓰러진 전우, 맞은 옆 배
//   frontline: { stage: 1 | 2 | 3, name,          // 시가전이면 null
//                stages: [{ point: 'A' | 'B' | 'C', id: 'beach' | 'breach' | 'cliff', label,
//                           status: 'locked' | 'open' | 'captured' | 'contested', progress, owner }],
//                allySpawn: { x, z }, enemySpawn: { x, z } } | null,
//   pillboxes: [{ id, alive, hp, active, firing, angleDeg, inSight }],   // 시가전이면 []
//   ambient: { muted, volume, waves, artillery, lastCue: 'wave' | 'shell' | 'ramp' | 'pillbox' | null },
//   scoreboard: { open, ally, enemy, points, tickets, mine, squad },   // ally·enemy: [{ name, kills, deaths, alive, me }]
//   story: {
//     version,
//     briefing: { active, state: 'idle' | 'playing' | 'done' | 'skipped',
//                 cut, cuts, elapsed, duration, title, subtitle },   // cut은 1부터
//     codex: { open, tab: 'ops' | 'factions' | 'weapons' },
//     radio: { current, last, queued },         // current·last: { kind, by, team, text } | null
//     ending: { win, headline, epilogue: { by, text }, stats: [[이름, 값]],
//               finale?: { review, next: { title, text } } } | null },   // finale는 캠페인을 끝냈을 때만
//   campaign: {
//     active,                                       // 캠페인 매치인지. 아니면 act는 이어서 할 막이다
//     act: 1 | 2 | 3, actId, title,
//     objectives: [{ id, label, done, progress, optional? }],
//     dialogue: { active, scene, line, by, text, total, played: [장면 id] },   // line은 1부터, 쉬는 동안 0
//     jammers: [{ id: 'J1' | 'J2' | 'J3', alive, hp, destroyed, x, z }],      // 2막이 아니면 []
//     jamming,                                      // 전파 방해의 세기 0~1
//     uplink: { visible, active, progress, duration, done },
//     cleared: [끝낸 막], scenes: [들은 장면 id],
//     journal: { unlocked, total, ids, open, tab: 'log' | 'radio' | 'squad' },
//     brief: { open, act }, debrief: { open, unlocked: [이번 막에 열린 일지 id] } },
//   assault: { time,                                // 매치가 시작되고 지난 시간(초)
//              surging, sheltered, garrison, pinnedAgo },   // pinnedAgo는 마지막 화력 집중 경고 뒤 지난 시간 | null
//   multiview: {
//     active, view: 0 | 1 | 2 | 3,                // 0은 다중 시점이 아닐 때
//     phase: 'idle' | 'naval' | 'transition' | 'assault' | 'aa-prompt' | 'aa-intro' | 'aa' | 'debrief' | 'failed',
//     elapsed, time,                              // 이 단계의 시간, 매치 전체 시간(초)
//     cut: 'transition' | 'aa-intro' | null, record: { reached, clears, best, sec },   // record는 저장된 기록
//     naval: { aim: { yaw, pitch, x, y, z, ground, dist, sec }, zoom: 1 | 3, reload, ready,
//              shells: [{ x, z, left }],
//              targets: [{ id, hp, destroyed, hits, x, z, sx, sy, on }],     // sx·sy는 화면 좌표(px)
//              corridorOpen, fired, hits, craters } | null,                 // craters는 개수
//     wrecks: [{ id, destroyed, x, z }], craters: [{ x, z, r, kind: 'sand' | 'dirt' | 'concrete' }],
//     assault: { points, kills, deaths },
//     aa: { mounted, yaw, pitch, heat, overheated, firing, score, kills, total, wave, waves, streak, accuracy,
//           tickets, lost, shots, bombs: [{ x, z, left }],
//           planes: [{ id, alive, hp, kind: 'raider' | 'heavy' | 'diver', diving, x, y, z, sx, sy, on, dist,
//                      lead: { x, y, z, t, sx, sy, on } | null }] } | null,
//     debrief: { open, stats }, failed: { open, at: 'assault' | 'aa' | null } } }
```

각도는 시선 기준이고 0이 정면, +90이 오른쪽입니다. `incoming`은 방금 맞은 방향을 먼저 알려 주고, 없으면 날아오는 적 수류탄을 알려 줍니다.

연막의 상태는 `getState().smoke`입니다.

```js
// { count,                                      // 남은 연막탄
//   flying,                                     // 던졌지만 아직 터지지 않은 수
//   clouds: [{ x, y, z, radius, age, life, density }],   // radius: 지금 반경(m), density: 짙기 0~1
//   playerInSmoke, playerConceal,               // playerConceal: 내 자리의 은폐도 0~1
//   enemySightMult, enemyAccuracyMult }         // 가장 가까운 적이 나를 볼 때의 배율. 연기가 없으면 1
```

캠페인의 상태는 `getState().campaign12`입니다. `cqb`와 `antitank`는 그 막을 하는 동안만 `active: true`입니다.

```js
// { active, phase: 아래 campaign10의 단계 + 'cqb' | 'antitank',
//   stage: 0..11 | null, title, elapsed, next, cleared, unlocked, label,
//   records, scores, total, best, final, cut, open,   // records와 scores는 열두 칸
//   tank, airdrop, bomber, drop, dogfight,            // campaign10과 같다
//   cqb: { active, sector: 1..4, name, sectors, secured, left, killed, total, hp, done, failed, sec,
//          checkpoint, retries, smokes, crossed, gunner,   // checkpoint: 저장된 확보 구역 수, gunner: 기관총 사수가 살아 있는지
//          door, player: { x, z },                    // door: 손이 닿는 문의 id | null
//          doors: [{ id, x, z, state: 'closed' | 'opening' | 'open' | 'closing', locked }],
//          foes: [{ x, z, hunting }] },               // hunting: 소리를 듣고 찾는 중
//   antitank: { active, wave, waves, rockets, loaded, reload, hp, left, killed, total, fired, done, failed, sec,
//               zoomed, kick, hits: { front, side, rear }, kills, approach,   // approach: 다가오는 차까지의 도로 거리 | null
//               sight: { id, kind, zone, hit, range } | null, flying,         // sight: 지금 겨눈 차와 부위
//               vehicles: [{ id, kind: 'car' | 'tank', hp, alive, x, z, heading, speed, sees, zone }] } }
```

`getState().campaign10`도 그대로 있습니다. 같은 진행을 옛 열 막의 번호(0~9, 제11막이 9)로 옮긴 값이고, 제9·10막을 하는 동안 `stage`는 `null`입니다. 제5~8막의 상태는 그 막을 하는 동안만 `active: true`이고, 아니면 수가 0이고 목록이 빕니다.

```js
// { active, phase: 'idle' | 'naval' | 'assault' | 'aa' | 'tank-intro' | 'tank' | 'city' | 'anti_airdrop' | 'bomber_gunner'
//                  | 'paratrooper_drop' | 'dogfight' | 'cliff' | 'card' | 'failed' | 'ending',
//   stage: 0..9 | null, title, elapsed,
//   next, cleared, unlocked, label,               // 저장된 진행. label은 타이틀의 이어 하기 문구
//   records, scores, total, best: { score, sec }, final,   // records와 scores는 열 칸. 기록이 없으면 null과 0
//   cut, open, tank,                              // campaign6과 같다
//   airdrop: { active, wave, waves, inbound, downed, landed, total, left, lineHp, done, failed, sec,
//              mine, cleared,                     // 플레이어가 떨어뜨린 수, 치운 수
//              aa: { guns, firing, aiDowned },    // 아군 대공포. aiDowned는 downed·mine과 따로 센다
//              targets: [{ id, state: 'fall' | 'downed' | 'ground' | 'body', x, y, z }] },
//   bomber: { active, yaw, pitch, heat, overheated, firing, status: '사격 가능' | '과열' | '식는 중', formation, wave, waves,
//             kills, total, shots, hits, accuracy, bombed, threat, done, failed, sec,   // bombed: 폭격 지점을 지났는지
//             wingmen: [{ id, hit, down }], formationLost,   // 동료 폭격기 넷, 맞은 수
//             targets: [{ id, state: 'attack' | 'break' | 'turn' | 'falling', alive, hp, dist, x, y, z }] },
//   drop: { active, phase: 'plane' | 'fall' | 'ground', alt, x, z, vx, vy, vz, door, green, canopy,   // door·canopy는 0~1
//           zone: { x, z, r }, distance, error, inside,   // distance: 지금 거리, error: 착지 오차(내리기 전 -1)
//           expose, hp, wind: { x, z }, lights: [{ x, z, tracking }],
//           planes: [{ id, hit, down }],         // 함께 나는 수송기 일곱
//           manned, foes, kills, deaths, done, failed, sec },   // manned: 낙하산을 조종하는 중인지, foes: 남은 적 소대
//   dogfight: { active, x, y, z, yaw, pitch, bank, speed, throttle, boost, burning, firing, hp, wave, waves,
//               kills, mateKills, total, left, allies, shots, hits, accuracy,
//               tail, stray, withdrawn, done, failed, sec,   // tail: 뒤를 문 적까지의 거리 | null, stray: 싸움터 밖
//               targets: [{ id, hp, mode: 'chase' | 'evade' | 'extend', dist, x, y, z }] } }
```

`airdrop`, `bomber`, `drop`은 `getState()` 바로 아래에도 같은 값으로 있습니다.

`getState().campaign6`도 그대로 있습니다. 같은 진행을 옛 여섯 막의 번호(0~5, 제11막이 5)로 옮긴 값입니다. 새 막을 하는 동안 `stage`는 `null`입니다.

```js
// { active, phase: 'idle' | 'naval' | 'assault' | 'aa' | 'tank-intro' | 'tank' | 'city' | 'cliff' | 'card' | 'failed' | 'ending',
//   stage: 0..5 | null, title, elapsed,
//   next, cleared, unlocked, label,               // 저장된 진행. label은 타이틀의 이어 하기 문구
//   records, scores, total, best: { score, sec }, final,   // records는 막별 기록 여섯 칸(없으면 null)
//   cut: { active, elapsed, sec }, open,          // open: 열린 카드 'card' | 'failed' | 'ending' | 'select' | null
//   tank: { active, x, z, heading, turretYaw, pitch, speed, reload, ready, zoom, hp, alive, shells,
//           barricades: [{ id: 'R1'..'R4', hp, destroyed, x, z }],
//           enemies: [{ id, kind: 'light' | 'car' | 'gun', hp, destroyed, awake, x, z, sx, sy }],   // sx·sy는 화면 좌표(px)
//           gate: { progress, secured, open, x, z }, mg, shots, hits, kills, sec,
//           assists, score, aim: { x, z, dist, lock }, mates: [{ id, hp, alive, x, z }], squad, goal: { kind, id } } }
```

`window.__IRONFRONT__.debug`는 느린 헤드리스 브라우저에서도 장면을 그대로 재현하기 위한 조작입니다. 브리핑, 작전 기록, 캠페인의 카드·일지·초기화, `setAttachment`, `setEnvironment`, `setMode`, `startMatch`를 뺀 나머지는 매치 중에만 동작하고, 결과는 다음 프레임에 화면과 `getState()`에 나타납니다.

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
| `startBriefing()` / `skipBriefing()` | 타이틀에서 브리핑을 시작한다 / 건너뛰고 타이틀로 돌아간다 |
| `squadOrder(type, point?)` | 패널 없이 분대에 명령한다. type은 `follow` `attack` `defend`. 거점을 비우면 규칙이 고른다 |
| `chargeDrone(n?)` | 드론 게이지를 n칸 채운다 (기본 3) |
| `launchDrone()` | 게이지가 가득 찼으면 드론을 띄우고 true를 돌려준다 |
| `setAttachment(weapon, attachment)` | `rifle`·`smg`·`dmr`의 부착물을 바꾼다 (`null`이면 없음). 매치 중이면 지금 든 총에도 바로 달고 탄약을 채운다 |
| `setEnvironment(preset)` | `overcast`·`dusk`·`night`로 바꾼다. 타이틀에서도 동작한다 |
| `radio(kind, point?)` | 쿨다운과 대기열을 건너뛰고 무전을 띄운다. kind는 `start` `respawn` `captured` `enemyCaptured` `lost` `contest` `chain` `double` `triple` `ace` `ally100` `ally50` `enemy100` `enemy50` `orderFollow` `orderAttack` `orderDefend` `droneUp` `droneDown` `winstreak` `ashore` `breachOpen` `cliffOpen` `pillboxDown` `pinned` |
| `openCodex(tab?)` / `closeCodex()` | 작전 기록을 연다(전투 중이면 일시정지) / 닫는다 |
| `showEnding(win)` | 지금까지의 기록으로 승리/패배 리포트를 띄우고 매치를 끝낸다 |
| `setMode(mode)` | 타이틀에서 `city`·`landing`을 고른다. 타이틀이 아니면 false |
| `startMatch(mode?)` | 그 모드로 매치를 시작한다. 비우면 `city` |
| `skipLanding()` | 상륙 오프닝을 건너뛴다 |
| `triggerShell(x?, z?)` | 해안에 포탄을 떨어뜨려 물기둥과 포격음을 낸다. 자리를 비우면 바다의 아무 곳 |
| `setPillbox(id, active?)` | 토치카 `P1`·`P2`·`P3`를 켜거나 끈다. active를 비우면 뒤집는다. 부서진 토치카는 되살아나지 않는다 |
| `destroyPillbox(id?)` | 토치카를 부순다. 비우면 남은 것 중 첫 번째 |
| `captureStage(n?)` | n단계까지, 비우면 지금 단계를 바로 점령한다 |
| `placeAtStage(n?)` | 그 단계(비우면 지금 단계)의 거점 가까이로 플레이어를 옮긴다 |

`skipLanding`부터는 해안 맵에서만 동작합니다. `teleport`, `captureStage`, `placeAtStage`는 오프닝이 재생 중이면 먼저 건너뜁니다.

캠페인 함수입니다.

| 함수 | 하는 일 |
| --- | --- |
| `startCampaign(act?)` | 카드를 건너뛰고 그 막을 시작한다. 비우면 저장된 막 |
| `openBrief(act?)` / `closeBrief()` | 브리핑 카드를 편다(매치 중이면 타이틀로 나간 뒤) / 닫는다 |
| `triggerScene(id?)` | 이번 막의 대화 장면을 바로 튼다. 비우면 아직 안 나온 첫 장면. 튼 장면의 id나 null을 돌려준다 |
| `destroyJammer(id?)` | 중계기를 부순다. 비우면 남은 것 중 첫 번째 |
| `completeAct()` | 이번 막의 목표를 모두 이루고 디브리프로 넘어간다 |
| `advanceAct()` | 디브리프와 카드 없이 다음 막을 바로 시작한다. 3막이면 최종 리포트가 뜬다 |
| `startUplink()` | 지원 요청을 시작한다. 관측소를 점령한 뒤에만 된다 |
| `openJournal(tab?)` | 작전 일지를 연다(전투 중이면 일시정지) |
| `unlockAllJournal()` | 일지와 무전 기록을 모두 연다. 열린 일지 수를 돌려준다 |
| `resetCampaign()` | 저장된 진행을 지운다 |

다중 시점 상륙전 함수입니다. `startMultiview` 말고는 그 단계에서만 동작하고, 아니면 `false`(`spawnPlane`은 `null`, `killPlane`은 `0`)를 돌려줍니다.

| 함수 | 하는 일 |
| --- | --- |
| `startMultiview(phase?)` | 그 단계부터 시작한다. 비우면 `naval`. 앞 단계는 모두 끝낸 것으로 친다. `failed`는 대공포 실패 카드를 띄운다 |
| `exitMultiview()` | 타이틀로 나간다 |
| `navalAim(yaw?, pitch?)` | 함포를 겨눈다(라디안, 동쪽이 −π/2). 비우면 남은 첫 토치카를 겨눈다 |
| `navalZoom(on?)` | 3배율을 켜고 끈다. 비우면 뒤집는다 |
| `navalFire(x?, z?)` | 한 발 쏜다. 자리를 비우면 조준점에 떨어진다. 장전 중이면 `false` |
| `completeNaval()` | 남은 토치카를 직격으로 모두 부수고 컷신으로 넘어간다 |
| `mountAA()` | 경보가 울린 뒤 대공포에 오른다 |
| `setAAFiring(on)` | 방아쇠를 누르거나 놓는다 |
| `spawnPlane(kind?)` | 적 공격기 한 기를 더 띄우고 id를 돌려준다. `raider`(기본) · `heavy` · `diver` |
| `killPlane(n?)` | 살아 있는 기체를 n기(기본 1) 떨어뜨리고 떨어뜨린 수를 돌려준다 |
| `completeAA()` | 남은 편대를 모두 격추하고 완료 카드로 넘어간다 |
| `skipMultiviewCut()` | 전환 컷신을 건너뛴다 |
| `multiviewAgain()` | 완료 카드에서는 처음부터, 실패 카드에서는 그 시점부터 다시 한다 |

v0.10.1에 늘어난 함수입니다.

| 함수 | 하는 일 |
| --- | --- |
| `hudStress(on?)` | 매치 중에 배너, 전선 막대, 「수류탄! 1.9초」 경고, 킬피드, 엄폐 게이지를 한꺼번에 띄우고 이어 간다. 비우면 뒤집는다. 켜져 있는지 돌려준다 |
| `setHDRI(on)` | HDRI 하늘과 환경광을 켜고 끈다. 끄면 절차적 하늘. 지금 HDRI를 쓰는지 돌려준다(읽지 못했으면 켜도 `false`) |
| `setGrading(on)` | 컬러 그레이딩을 켜고 끈다. 끄면 후처리 없이 원색으로 나온다 |
| `visual()` | `getState().visual`에 HDRI 주소와 상태, 프리셋, 노출, 환경광 세기를 더해 돌려준다. 타이틀에서도 된다 |
| `bomberWingmanHit()` | 다음 동료 폭격기를 바로 맞히고 그 id를 돌려준다. 남은 것이 없으면 `null` |
| `dropPlaneHit(n?)` | 함께 나는 수송기 n대(기본 1)를 맞히고 그 수를 돌려준다 |
| `airdropAAFire(on?)` | 아군 대공포를 계속 쏘게 하거나(비우거나 `true`) 멈춘다(`false`). `null`이면 다시 스스로 정한다 |
| `airdropAADown(n?)` | 대공포가 적 수송기 n대(기본 1, 한 편대에 셋까지)를 떨어뜨리고 그 수를 돌려준다 |

12단계 캠페인과 연막 함수입니다. `cqb`와 `atk` 함수는 그 막에서만 동작하고, 아니면 `false`, `null`, `0`을 돌려줍니다.

| 함수 | 하는 일 |
| --- | --- |
| `startCampaign12(stage?)` | 카드를 건너뛰고 그 막(0~11)을 시작한다. 비우면 서막. 잠긴 막도 된다 |
| `campaign12Continue()` | 완료 카드에서는 다음 막으로, 아니면 저장된 막부터 시작한다 |
| `selectCampaign12Stage(n)` | 캠페인 시트를 열고 그 막의 브리핑 카드를 편다. 잠긴 막이면 `false` |
| `exitCampaign12()` | 타이틀로 나간다. 저장은 남는다 |
| `campaign12Next()` | 완료 카드에서만 다음 막으로 넘어간다 |
| `campaign12Advance()` | 지금 단계를 바로 끝내고 다음으로 넘어간다. 되풀이하면 엔딩까지 간다 |
| `skipCampaign12Cut()` | 전차 컷신을 건너뛴다 |
| `resetCampaign12()` | 12단계 캠페인의 저장만 지운다. 옛 저장에서 다시 이어받지 않는다 |
| `throwSmoke()` | 보는 쪽으로 연막탄을 던진다. 남은 것이 없거나 1초 안이면 `false` |
| `smokePop()` | 가장 최근에 던진 연막탄을 바로 터뜨린다 |
| `smokeSet(x, z, r?, life?)` | 다 부푼 구름을 바로 놓는다. 기본 반경 6.5m, 14초 |
| `smokeClear()` | 구름과 날아가는 연막탄을 모두 치운다 |
| `cqbOpenDoor(id?)` | 문을 열고 id를 돌려준다. 비우면 가장 가까운 닫힌 문. 잠겼으면 `null` |
| `cqbKill(n?)` | 지금 구역의 적 n명(기본 1)을 쓰러뜨리고 그 수를 돌려준다 |
| `cqbDamage(n)` | 내 체력을 n만큼 깎는다. 0이면 실패 카드 |
| `cqbNextSector()` | 지금 구역을 바로 확보하고 다음 구역 앞에 선다 |
| `completeCqb()` | 남은 구역을 모두 확보한다. 3.4초쯤 뒤 완료 카드가 뜬다 |
| `atkAimZone('front' \| 'side' \| 'rear')` | 가장 가까운 차의 그 부위를 겨눈다. 보이지 않는 부위면 차를 앞 도로로 옮겨 돌려 세우고 6초 동안 붙든다 |
| `atkFire()` | 로켓 한 발. 재장전 중이면 `false` |
| `atkFinishReload()` | 재장전을 바로 끝낸다 |
| `atkKill(n?)` | 차 n대(기본 1)를 부수고 그 수를 돌려준다 |
| `atkDamage(n)` | 내 체력을 n만큼 깎는다. 0이면 실패 카드 |
| `completeAntitank()` | 남은 파도까지 모두 부순 것으로 친다. 3.6초쯤 뒤 완료 카드가 뜬다 |

9주차의 함수도 그대로 있고 12단계 캠페인을 움직입니다. 막 번호는 옛 번호(0~9)를 받아 0~8과 11로 옮깁니다. `campaign10Advance()`는 새 두 막도 거쳐 갑니다. 막 이름으로 시작하는 함수는 그 막에서만 동작하고, 아니면 `false`나 `0`을 돌려줍니다. 각도는 라디안이고 yaw 0이 앞(북쪽), +가 왼쪽입니다.

| 함수 | 하는 일 |
| --- | --- |
| `startCampaign10(stage?)` | 카드를 건너뛰고 그 막(0~9)을 시작한다. 비우면 서막. 잠긴 막도 된다 |
| `campaign10Continue()` | 완료 카드에서는 다음 막으로, 아니면 저장된 막부터 시작한다 |
| `selectCampaign10Stage(n)` | 캠페인 시트를 열고 그 막의 브리핑 카드를 편다. 잠긴 막이면 `false` |
| `exitCampaign10()` | 타이틀로 나간다. 저장은 남는다 |
| `campaign10Next()` | 완료 카드에서만 다음 막으로 넘어간다 |
| `campaign10Advance()` | 지금 단계를 바로 끝내고 다음으로 넘어간다. 되풀이하면 엔딩까지 간다 |
| `skipCampaign10Cut()` | 전차 컷신을 건너뛴다 |
| `resetCampaign10()` | `resetCampaign12()`와 같다. 옛 저장은 그대로 둔다 |
| `airdropHit(n?)` | 내려오는 적 n명(기본 1)을 떨어뜨리고 그 수를 돌려준다 |
| `airdropLand(n?)` | 내려오는 적 n명을 바로 착지시킨다 |
| `airdropDamageLine(n)` | 방어선을 n만큼 깎는다. 0이면 실패 카드 |
| `completeAirdrop()` | 남은 무리까지 모두 막은 것으로 친다. 3초쯤 뒤 완료 카드가 뜬다 |
| `bomberAim(yaw?, pitch?)` | 터렛을 바로 돌린다. 비우면 가까운 적기의 예측 조준점 |
| `bomberFire(on)` | 방아쇠를 누르거나 놓는다 |
| `bomberHeat(n?)` | 과열 정도를 0~100으로 정한다. 비우면 바로 과열 |
| `bomberKill(n?)` | 적기 n기를 격추하고 그 수를 돌려준다 |
| `bomberDamageFormation(n)` | 편대를 n만큼 깎는다. 0이면 실패 카드 |
| `completeBomber()` | 남은 파도까지 모두 격추하고 끝낸다 |
| `dropJump()` | 초록 불을 기다리지 않고 문에서 뛴다 |
| `dropSteer(x, z)` | 조종 줄을 당긴다. 월드 축이고 각각 −1~1(x 동쪽, z 남쪽이 +). `0, 0`이면 놓는다 |
| `dropLand()` | 지금 자리에 바로 내린다 |
| `dropExpose(n?)` | 서치라이트에 드러난 정도를 0~1로 정한다. 비우면 1 |
| `completeDrop()` | 내려서 적 소대까지 물리친 것으로 끝낸다 |
| `dogfightSteer(yaw?, pitch?)` | 기수를 그 방향으로 돌린다. 비우면 가까운 적기의 예측 조준점 |
| `dogfightThrottle(n)` / `dogfightBoost(on)` | 스로틀을 0~1로 정한다 / 부스트를 켜고 끈다 |
| `dogfightFire(on)` | 방아쇠를 누르거나 놓는다 |
| `dogfightKill(n?)` | 적기 n기를 격추하고 그 수를 돌려준다 |
| `dogfightDamage(n)` | 내 기체를 n만큼 깎는다. 0이면 실패 카드 |
| `completeDogfight()` | 남은 적을 모두 격추하고 끝낸다 |

8주차의 함수도 그대로 있고 12단계 캠페인을 움직입니다. 막 번호는 옛 번호(0~5)를 받아 0~4와 11로 옮깁니다. `campaign6Next()`는 `campaign12Advance()`와 같습니다. `tank`로 시작하거나 끝나는 함수와 `destroyBarricade`는 전차 막에서만 동작하고, 아니면 `false`나 `0`을 돌려줍니다.

| 함수 | 하는 일 |
| --- | --- |
| `startCampaign6(stage?)` | 카드를 건너뛰고 옛 번호의 막(0~5)을 시작한다. 비우면 서막. 잠긴 막도 된다 |
| `campaign6Continue()` | 완료 카드에서는 다음 막으로, 아니면 저장된 막부터 시작한다 |
| `selectCampaign6Stage(n)` | 캠페인 시트를 열고 그 막의 브리핑 카드를 편다. 잠긴 막이면 `false` |
| `exitCampaign6()` | 타이틀로 나간다. 저장은 남는다 |
| `campaign6Next()` | 지금 단계를 바로 끝내고 다음 단계로 넘어간다. 되풀이하면 엔딩까지 간다 |
| `skipCampaign6Cut()` | 전차 컷신을 건너뛴다 |
| `tankDrive(forward, turn)` | 앞뒤와 오른쪽 돌기(각각 −1~1). `0, 0`이면 멈춘다 |
| `tankAim(yaw?, pitch?)` | 시선과 포탑을 맞춘다(라디안, 동쪽이 −π/2). 비우면 다음 목표를 겨눈다 |
| `tankZoom(on?)` | 3배 망원을 켜고 끈다. 비우면 뒤집는다 |
| `tankFire(x?, z?)` | 주포 한 발. 자리를 비우면 조준점에 쏜다. 장전 중이면 `false` |
| `tankMG(on)` | 기관총 방아쇠를 누르거나 놓는다 |
| `damageTank(n)` | 전차 내구도를 n만큼 깎는다. 0이 되면 실패 카드가 뜬다 |
| `destroyBarricade(n?)` / `destroyEnemyTank(n?)` | 앞에서부터 n곳(기본 1)을 부수고 부순 수를 돌려준다 |
| `completeTank()` | 남은 것을 모두 부수고 관문을 확보한다. 4초쯤 뒤 완료 카드가 뜬다 |
| `resetCampaign6()` | 통합 캠페인의 저장만 지운다 |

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

3주차에 다시 잰 값은 본부 76 / 230,154로 2주차와 같고, 브리핑이 재생되는 동안의 최댓값은 68 / 224,204입니다.

4주차에는 분대 명령 표식과 드론 정찰을 켠 채 본부에서, 그리고 광장에서 약 9초 동안 교전하며 최댓값을 쟀습니다 (480×270, 목표 드로우콜 90 이하).

| 환경 | 본부 | 광장 교전 중 최댓값 |
| --- | --- | --- |
| 주간 흐림 | 76 / 229,227 | 76 / 229,335 |
| 황혼 | 76 / 230,647 | 79 / 231,027 |
| 야간 | 77 / 230,564 | 76 / 227,552 |

그래픽 개선 뒤 같은 방법(480×270, 본부 5초·광장 8초)으로 다시 잰 값입니다. 후처리 6패스와 둥근 병사·나무만큼 늘었고, 드로우콜 목표 90 이하는 지킵니다.

| 환경 | 본부 | 광장 교전 중 최댓값 |
| --- | --- | --- |
| 주간 흐림 | 80 / 268,838 | 81 / 269,674 |
| 황혼 | 81 / 270,636 | 80 / 256,902 |
| 야간 | 80 / 269,772 | 80 / 256,968 |

5주차에는 여러 자리(시가전 6곳, 해안 7곳)에서 네 방향을 보며 최댓값을 쟀습니다. 목표는 시가전 90 이하, 해안 110 이하입니다.

| 모드 | 화면 | 드로우콜 / 삼각형 최댓값 |
| --- | --- | --- |
| 시가전 | PC 1280×720 | 83 / 271,248 |
| 해안 상륙작전 | PC 1280×720 | 93 / 251,972 |
| 해안 상륙작전 | 모바일 390×844 | 93 / 248,440 |

6주차에는 같은 방법으로 시가전 4곳, 캠페인 2막 6곳, 1막 6곳을 쟀습니다. 중계기 3기는 드로우콜 한 번으로 그립니다. 해안의 삼각형은 수비병 3명만큼 늘었습니다.

| 모드 | 화면 | 드로우콜 / 삼각형 최댓값 |
| --- | --- | --- |
| 시가전 | PC 1280×720 | 82 / 271,736 |
| 캠페인 2막 (시가전 + 중계기) | PC 1280×720 | 86 / 274,064 |
| 캠페인 1막 (해안) | PC 1280×720 | 95 / 269,276 |
| 캠페인 1막 (해안) | 모바일 390×844 | 93 / 265,942 |

실제로 뛰며 교전한 해안 네 판의 드로우콜 최댓값은 99였습니다.

7주차에는 다중 시점 상륙전을 처음부터 끝까지 진행하며 단계마다 최댓값을 쟀습니다. 구축함, 공격기, 탄, 잔해, 구덩이는 병합하거나 인스턴스로 그리고 해당 시점에서만 켭니다. 목표는 110 이하입니다.

| 단계 | PC 1280×720 | 모바일 390×844 |
| --- | --- | --- |
| 시점 1 함포 | 85 / 214,500 | 82 / 209,920 |
| 전환 컷신 | 82 / 209,700 | 79 / 205,056 |
| 시점 2 상륙 보병 | 98 / 271,576 | 97 / 267,458 |
| 공습 경보·탑승 컷신 | 98 / 269,108 | 98 / 265,466 |
| 시점 3 대공포 | 84 / 208,018 | 82 / 203,184 |

같은 방식으로 다시 잰 시가전은 80 / 267,752, 자유 해안은 92 / 267,488입니다.

8주차에는 통합 캠페인의 단계마다 최댓값을 쟀습니다. 전차 막은 봇이 출발부터 관문 확보까지 실제로 치른 한 판입니다. 전차 전선은 보병 전장을 끄고 그리며, 전차·바리케이드·소품·연기는 병합하거나 인스턴스로 그립니다. 목표는 드로우콜 110 이하, 삼각형 35만 이하입니다.

| 단계 | PC (16:9) | 모바일 (390:844) |
| --- | --- | --- |
| 서막 함포 | 79 / 211,158 | 77 / 206,530 |
| 전환 컷신 | 90 / 263,502 | 86 / 256,554 |
| 제1막 상륙 | 106 / 276,786 | 99 / 269,500 |
| 공습 경보 | 102 / 274,014 | 97 / 266,814 |
| 제2막 대공포 | 77 / 202,334 | 73 / 197,576 |
| 전차 컷신 | 78 / 310,578 | 78 / 290,598 |
| 제3막 전차 | 85 / 318,204 | 86 / 299,414 |
| 제4막 시가지 | 83 / 270,108 | 86 / 264,902 |
| 제5막 절벽 | 90 / 265,380 | 89 / 261,606 |

같은 방식으로 다시 잰 자유 시가전은 87 / 275,176, 자유 해안은 93 / 269,096입니다. 헤드리스 소프트웨어 렌더러로 잰 값이라 실제 기기의 프레임은 재지 못했습니다.

9주차에는 10단계의 모든 막에서 교전, 착지, 격추를 `debug`로 일으키며 최댓값을 쟀습니다. 낙하산, 비행기, 연기, 구름, 예광탄은 인스턴스나 병합으로 그리고, 하늘의 막에서는 땅의 전장을 끕니다. 목표는 드로우콜 110 이하, 삼각형 35만 이하입니다.

| 단계 | PC 1280×720 | 모바일 390×844 |
| --- | --- | --- |
| 서막 함포 | 87 / 214,842 | 82 / 209,910 |
| 제1막 상륙 | 94 / 268,208 | 91 / 263,730 |
| 제2막 대공포 | 75 / 202,174 | 73 / 197,792 |
| 전차 컷신 | 77 / 307,458 | 77 / 288,658 |
| 제3막 전차 | 83 / 314,108 | 85 / 296,412 |
| 제4막 시가지 | 83 / 273,200 | 80 / 264,278 |
| 제5막 적 공수 저지 | 87 / 178,386 | 85 / 172,142 |
| 제6막 폭격기 | 23 / 42,612 | 22 / 39,492 |
| 제7막 수송기 문 | 20 / 37,392 | 20 / 37,058 |
| 제7막 낙하산 | 59 / 101,680 | 59 / 96,964 |
| 제7막 지상 교전 | 87 / 162,740 | 85 / 156,834 |
| 제8막 전투기 | 19 / 13,070 | 19 / 12,894 |
| 제9막 절벽 | 86 / 262,116 | 80 / 252,108 |

새 막의 화면은 들어갈 때 내려받습니다(막마다 1~8 kB, 함께 쓰는 비행기·하늘 조각 약 18 kB). three.js도 따로 나눠서, 1,051.70 kB이던 한 덩어리가 505.58 kB와 570.09 kB로 갈라졌고 빌드 경고가 사라졌습니다.

10주차에는 열두 막을 다시 쟀습니다. 걸어 다니는 막에서는 연막 구름 셋을 피우고 교전시킨 값입니다. 연기는 구름 수와 관계없이 드로우콜 한 번입니다.

| 단계 | PC 1280×720 | 모바일 390×844 |
| --- | --- | --- |
| 서막 함포 | 79 / 211,158 | 78 / 239,334 |
| 제1막 상륙 | 94 / 269,148 | 90 / 262,602 |
| 제2막 대공포 | 73 / 206,622 | 71 / 201,892 |
| 제3막 전차 | 81 / 314,056 | 81 / 295,256 |
| 제4막 시가지 | 83 / 272,204 | 79 / 251,370 |
| 제5막 적 공수 저지 | 87 / 218,710 | 85 / 219,244 |
| 제6막 폭격기 | 19 / 37,224 | 이번에 따로 재지 않음 |
| 제7막 공수 강하 | 69 / 114,560 | 67 / 108,770 |
| 제8막 전투기 | 17 / 13,786 | 이번에 따로 재지 않음 |
| **제9막 벙커** | 57 / 95,080 | 56 / 95,056 |
| **제10막 교차로** | 87 / 145,872 | 86 / 139,656 |
| 제11막 절벽 | 94 / 268,052 | 90 / 261,090 |

v0.10.1에서 바뀐 막을 같은 목표(110 / 35만 이하)로 다시 쟀습니다. 네 방향을 보거나 기체를 떨어뜨리며 잰 최댓값이고, 모바일은 가로 844×390입니다.

| 단계 | PC 1280×720 | 모바일 844×390 |
| --- | --- | --- |
| 제1막 상륙 | 94 / 318,188 | 94 / 314,438 |
| 제4막 시가지 | 84 / 274,172 | 이번에 따로 재지 않음 |
| 제5막 적 공수 저지 | 93 / 213,170 | 93 / 207,982 |
| 제6막 폭격기 | 21 / 34,284 | 21 / 34,142 |
| 제7막 수송기 문 | 36 / 58,704 | 이번에 따로 재지 않음 |
| 제7막 낙하산 | 59 / 106,884 | 59 / 102,168 |
| 제7막 지상 교전 | 88 / 163,876 | 이번에 따로 재지 않음 |

10주차의 두 막도 들어갈 때 내려받습니다(벙커 2.11 kB, 교차로 3.42 kB). 앱 본체 JS는 505.58 kB에서 565.82 kB(gzip 186.58 → 207.24 kB)로 늘었고, three.js 조각은 그대로입니다.

## 스크린샷

장면은 위의 `debug` 함수로 재현했습니다.

### v0.10.1

| | |
| --- | --- |
| ![가로 휴대폰 HUD: 배너·전선·경고·킬피드·엄폐 게이지를 모두 띄운 상태](docs/screenshots/land-v101-hud.jpg) | ![제1막: 상륙 도중 맞은 옆 배](docs/screenshots/pc-v101-landing-boat.jpg) |
| ![제1막: 방벽 위에 남은 기관총과 소총수](docs/screenshots/pc-v101-landing-resist.jpg) | ![제5막: 불을 뿜는 아군 대공포 진지](docs/screenshots/pc-v101-aa.jpg) |
| ![제6막: 불붙은 동료 폭격기](docs/screenshots/pc-v101-bomber-loss.jpg) | ![제7막: 문 밖에서 불타며 떨어지는 수송기](docs/screenshots/pc-v101-drop-loss.jpg) |
| ![HDRI 하늘과 그레이딩을 켠 해변](docs/screenshots/pc-v101-look-on.jpg) | ![같은 자리에서 둘 다 끈 모습](docs/screenshots/pc-v101-look-off.jpg) |

### 12단계 캠페인

엔딩의 서막~제10막 기록은 미리 넣어 둔 저장값이고, 제11막은 `debug`로 바로 끝낸 기록입니다.

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![12단계 캠페인 시트](docs/screenshots/pc-ground-select.jpg) | ![모바일 캠페인 시트](docs/screenshots/mobile-ground-select.jpg) |
| ![제9막 브리핑 카드와 지도](docs/screenshots/pc-ground-brief-cqb.jpg) | ![모바일 제9막 브리핑](docs/screenshots/mobile-ground-brief-cqb.jpg) |
| ![제10막 브리핑 카드와 지도](docs/screenshots/pc-ground-brief-atk.jpg) | |
| ![시가전의 연막](docs/screenshots/pc-ground-smoke.jpg) | ![모바일 연막 버튼과 구름](docs/screenshots/mobile-ground-smoke.jpg) |
| ![제9막: 열린 철문과 진입 통로](docs/screenshots/pc-ground-cqb-door.jpg) | ![모바일 문 버튼](docs/screenshots/mobile-ground-cqb-door.jpg) |
| ![제9막: 통제실의 사격](docs/screenshots/pc-ground-cqb-fight.jpg) | ![모바일 제9막 HUD](docs/screenshots/mobile-ground-cqb-fight.jpg) |
| ![제9막: 기관총 앞을 가린 연막](docs/screenshots/pc-ground-cqb-smoke.jpg) | ![모바일 중앙 통로의 연막](docs/screenshots/mobile-ground-cqb-smoke.jpg) |
| ![제10막: 참호와 대전차 로켓 발사기](docs/screenshots/pc-ground-atk-ready.jpg) | ![모바일 제10막 HUD](docs/screenshots/mobile-ground-atk-ready.jpg) |
| ![제10막: 로켓 발사](docs/screenshots/pc-ground-atk-fire.jpg) | ![모바일 로켓 발사와 궤적](docs/screenshots/mobile-ground-atk-fire.jpg) |
| ![제10막: 조준경으로 겨눈 전차의 옆](docs/screenshots/pc-ground-atk-scope.jpg) | ![모바일 조준경](docs/screenshots/mobile-ground-atk-scope.jpg) |
| ![제10막: 정면 도탄](docs/screenshots/pc-ground-atk-bounce.jpg) | ![모바일 정면 도탄](docs/screenshots/mobile-ground-atk-bounce.jpg) |
| ![제10막: 후면 치명타와 격파](docs/screenshots/pc-ground-atk-rear.jpg) | ![모바일 격파](docs/screenshots/mobile-ground-atk-rear.jpg) |
| ![12단계 엔딩: 총점과 기록 카드 12장](docs/screenshots/pc-ground-ending.jpg) | ![모바일 엔딩](docs/screenshots/mobile-ground-ending.jpg) |
| ![엔딩의 뒷이야기](docs/screenshots/pc-ground-ending-lines.jpg) | ![모바일 뒷이야기](docs/screenshots/mobile-ground-ending-lines.jpg) |

### 10단계 캠페인

엔딩의 서막~제8막 기록은 미리 넣어 둔 저장값이고, 제9막은 `debug`로 바로 끝낸 기록입니다.

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![10단계 캠페인 시트](docs/screenshots/pc-sky-select.jpg) | ![모바일 캠페인 시트](docs/screenshots/mobile-sky-select.jpg) |
| ![제6막 브리핑 카드와 지도](docs/screenshots/pc-sky-brief.jpg) | |
| ![제5막: 들판으로 내려오는 낙하산 편대](docs/screenshots/pc-sky-airdrop.jpg) | ![모바일 제5막 HUD](docs/screenshots/mobile-sky-airdrop.jpg) |
| ![제5막: 낙하산을 향한 사격](docs/screenshots/pc-sky-airdrop-fire.jpg) | ![모바일: 착지한 적과 방어선](docs/screenshots/mobile-sky-airdrop-line.jpg) |
| ![제6막: 터렛과 예측 조준점](docs/screenshots/pc-sky-bomber.jpg) | ![모바일 제6막 HUD](docs/screenshots/mobile-sky-bomber.jpg) |
| ![제6막: 적 요격기 격추](docs/screenshots/pc-sky-bomber-kill.jpg) | ![모바일 격추](docs/screenshots/mobile-sky-bomber-kill.jpg) |
| ![제7막: 수송기 문과 초록 불](docs/screenshots/pc-sky-drop-door.jpg) | ![모바일 수송기 문과 강하 버튼](docs/screenshots/mobile-sky-drop-door.jpg) |
| ![제7막: 낙하산과 불빛 원](docs/screenshots/pc-sky-drop-fall.jpg) | ![모바일 제7막 HUD](docs/screenshots/mobile-sky-drop-fall.jpg) |
| ![제7막: 착지 직전의 서치라이트](docs/screenshots/pc-sky-drop-low.jpg) | ![모바일 착지 직전](docs/screenshots/mobile-sky-drop-low.jpg) |
| ![제7막: 마을 앞 지상 교전](docs/screenshots/pc-sky-drop-ground.jpg) | ![모바일 지상 교전](docs/screenshots/mobile-sky-drop-ground.jpg) |
| ![제8막: 적 전투기와 예측 조준점](docs/screenshots/pc-sky-dogfight.jpg) | ![모바일 제8막 HUD](docs/screenshots/mobile-sky-dogfight.jpg) |
| ![제8막: 격추](docs/screenshots/pc-sky-dogfight-kill.jpg) | ![모바일 격추](docs/screenshots/mobile-sky-dogfight-kill.jpg) |
| ![10단계 엔딩: 총점과 기록 카드 10장](docs/screenshots/pc-sky-ending.jpg) | ![모바일 엔딩](docs/screenshots/mobile-sky-ending.jpg) |
| ![엔딩의 뒷이야기](docs/screenshots/pc-sky-ending-lines.jpg) | ![모바일 뒷이야기](docs/screenshots/mobile-sky-ending-lines.jpg) |

### 통합 캠페인

8주차(6막)의 모습입니다. 엔딩의 서막~제4막 기록은 미리 넣어 둔 저장값이고, 제5막은 `debug`로 바로 끝낸 기록입니다.

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![타이틀의 이어 하기 문구](docs/screenshots/pc-last-title.jpg) | ![모바일 타이틀](docs/screenshots/mobile-last-title.jpg) |
| ![캠페인 시트: 완료·이어 하기·잠김](docs/screenshots/pc-last-select.jpg) | ![모바일 캠페인 시트](docs/screenshots/mobile-last-select.jpg) |
| ![제3막 브리핑 카드와 전선 지도](docs/screenshots/pc-last-brief.jpg) | ![모바일 브리핑](docs/screenshots/mobile-last-brief.jpg) |
| ![전차에 오르는 컷신](docs/screenshots/pc-last-cut.jpg) | ![모바일 컷신](docs/screenshots/mobile-last-cut.jpg) |
| ![아군 전차 주행](docs/screenshots/pc-last-drive.jpg) | ![모바일 전차 HUD와 터치 조작](docs/screenshots/mobile-last-drive.jpg) |
| ![주포 발사와 재장전](docs/screenshots/pc-last-fire.jpg) | ![모바일 발사](docs/screenshots/mobile-last-fire.jpg) |
| ![바리케이드 파괴](docs/screenshots/pc-last-barricade.jpg) | ![모바일 바리케이드 파괴](docs/screenshots/mobile-last-barricade.jpg) |
| ![3배 망원 조준](docs/screenshots/pc-last-zoom.jpg) | ![모바일 망원](docs/screenshots/mobile-last-zoom.jpg) |
| ![적 경전차 격파](docs/screenshots/pc-last-kill.jpg) | ![모바일 격파](docs/screenshots/mobile-last-kill.jpg) |
| ![고갯길에서 본 골짜기와 관문](docs/screenshots/pc-last-ridge.jpg) | ![모바일 고갯길](docs/screenshots/mobile-last-ridge.jpg) |
| ![전선 관문 확보 중](docs/screenshots/pc-last-gate.jpg) | ![모바일 관문](docs/screenshots/mobile-last-gate.jpg) |
| ![막 완료 카드](docs/screenshots/pc-last-card.jpg) | ![모바일 완료 카드](docs/screenshots/mobile-last-card.jpg) |
| ![통합 엔딩: 총점과 기록 카드 6장](docs/screenshots/pc-last-ending.jpg) | ![모바일 엔딩](docs/screenshots/mobile-last-ending.jpg) |
| ![엔딩의 뒷이야기](docs/screenshots/pc-last-ending-lines.jpg) | ![모바일 엔딩의 뒷이야기](docs/screenshots/mobile-last-ending-lines.jpg) |
| ![모두 끝낸 뒤의 타이틀](docs/screenshots/pc-last-title-done.jpg) | ![모바일 완료 뒤 타이틀](docs/screenshots/mobile-last-title-done.jpg) |

### 다중 시점 상륙전

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![타이틀의 다중 시점 상륙전 카드](docs/screenshots/pc-tide-title.jpg) | ![모바일 타이틀](docs/screenshots/mobile-tide-title.jpg) |
| ![함포 조준경과 토치카 표식](docs/screenshots/pc-tide-naval.jpg) | ![모바일 함포 조준경](docs/screenshots/mobile-tide-naval.jpg) |
| ![3배율로 본 직격 순간과 재장전](docs/screenshots/pc-tide-impact.jpg) | ![모바일 직격](docs/screenshots/mobile-tide-impact.jpg) |
| ![함포에서 상륙정으로 넘어가는 컷신](docs/screenshots/pc-tide-cut.jpg) | ![모바일 전환 컷신](docs/screenshots/mobile-tide-cut.jpg) |
| ![보병 시점에 남은 토치카 잔해와 구덩이](docs/screenshots/pc-tide-wreck.jpg) | ![모바일 토치카 잔해](docs/screenshots/mobile-tide-wreck.jpg) |
| ![공습 경보와 대공포 탑승 단추](docs/screenshots/pc-tide-alarm.jpg) | ![모바일 공습 경보](docs/screenshots/mobile-tide-alarm.jpg) |
| ![대공포와 첫 편대, 리드 표시](docs/screenshots/pc-tide-aa.jpg) | ![모바일 대공포](docs/screenshots/mobile-tide-aa.jpg) |
| ![급강하 경고와 격추](docs/screenshots/pc-tide-fire.jpg) | ![모바일 격추](docs/screenshots/mobile-tide-kill.jpg) |
| ![과열로 잠긴 대공포](docs/screenshots/pc-tide-overheat.jpg) | ![모바일 과열](docs/screenshots/mobile-tide-overheat.jpg) |
| ![격추된 적 공격기](docs/screenshots/pc-tide-kill.jpg) | |
| ![완료 카드](docs/screenshots/pc-tide-debrief.jpg) | ![모바일 완료 카드](docs/screenshots/mobile-tide-debrief.jpg) |

### 스토리 캠페인

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![작전 브리핑 카드](docs/screenshots/pc-campaign-brief.jpg) | ![모바일 작전 브리핑 카드](docs/screenshots/mobile-campaign-brief.jpg) |
| ![1막 상륙 직후의 교전과 무전 대화](docs/screenshots/pc-campaign-assault.jpg) | ![모바일 1막 교전](docs/screenshots/mobile-campaign-assault.jpg) |
| ![2막 차단 중계기와 전파 방해](docs/screenshots/pc-campaign-jammer.jpg) | ![모바일 2막 차단 중계기](docs/screenshots/mobile-campaign-jammer.jpg) |
| ![3막 지원 요청 단추](docs/screenshots/pc-campaign-request.jpg) | ![모바일 3막 지원 요청 단추](docs/screenshots/mobile-campaign-request.jpg) |
| ![3막 송신 중](docs/screenshots/pc-campaign-uplink.jpg) | ![모바일 3막 송신 중](docs/screenshots/mobile-campaign-uplink.jpg) |
| ![디브리프](docs/screenshots/pc-campaign-debrief.jpg) | ![모바일 디브리프](docs/screenshots/mobile-campaign-debrief.jpg) |
| ![작전 일지](docs/screenshots/pc-campaign-journal.jpg) | ![모바일 작전 일지](docs/screenshots/mobile-campaign-journal.jpg) |
| ![최종 엔딩](docs/screenshots/pc-campaign-ending.jpg) | ![모바일 최종 엔딩](docs/screenshots/mobile-campaign-ending.jpg) |

### 해안 상륙작전

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![해안 타이틀](docs/screenshots/pc-landing-title.jpg) | ![모바일 해안 타이틀](docs/screenshots/mobile-landing-title.jpg) |
| ![상륙정 오프닝](docs/screenshots/pc-landing-opening.jpg) | ![모바일 상륙정 오프닝](docs/screenshots/mobile-landing-opening.jpg) |
| ![해변과 토치카 경고](docs/screenshots/pc-landing-beach.jpg) | ![모바일 해변과 토치카 경고](docs/screenshots/mobile-landing-beach.jpg) |
| ![해안 배치 선택](docs/screenshots/pc-landing-spawn.jpg) | ![모바일 해안 배치 선택](docs/screenshots/mobile-landing-spawn.jpg) |
| ![방벽 돌파구](docs/screenshots/pc-landing-breach.jpg) | |
| ![절벽 관측소](docs/screenshots/pc-landing-cliff.jpg) | |
| ![포격 물기둥](docs/screenshots/pc-landing-shell.jpg) | |

### 솔바크 시가전

| PC 1280×720 | 모바일 390×844 |
| --- | --- |
| ![타이틀](docs/screenshots/pc-title.jpg) | ![모바일 타이틀](docs/screenshots/mobile-title.jpg) |
| ![분대 명령](docs/screenshots/pc-squad.jpg) | ![모바일 분대 명령](docs/screenshots/mobile-squad.jpg) |
| ![연속 처치와 킬피드](docs/screenshots/pc-ingame.jpg) | ![모바일 인게임](docs/screenshots/mobile-ingame.jpg) |
| ![점수판](docs/screenshots/pc-scoreboard.jpg) | ![모바일 점수판](docs/screenshots/mobile-scoreboard.jpg) |
| ![장비 설정](docs/screenshots/pc-loadout.jpg) | ![모바일 장비 설정](docs/screenshots/mobile-loadout.jpg) |
| ![야간](docs/screenshots/pc-night.jpg) | ![모바일 야간](docs/screenshots/mobile-night.jpg) |
| ![전술 무전](docs/screenshots/pc-radio.jpg) | ![모바일 전술 무전](docs/screenshots/mobile-radio.jpg) |
| ![배치 선택](docs/screenshots/pc-spawn-select.jpg) | ![모바일 배치 선택](docs/screenshots/mobile-spawn-select.jpg) |
| ![작전 브리핑](docs/screenshots/pc-briefing.png) | ![모바일 작전 브리핑](docs/screenshots/mobile-briefing.png) |
| ![작전 기록](docs/screenshots/pc-codex.png) | ![모바일 작전 기록](docs/screenshots/mobile-codex.png) |
| ![엔딩 리포트](docs/screenshots/pc-ending.png) | ![모바일 엔딩 리포트](docs/screenshots/mobile-ending.png) |
| ![정찰 드론](docs/screenshots/pc-drone.jpg) | |
| ![주간 흐림](docs/screenshots/pc-overcast.jpg) | |
| ![황혼의 광장](docs/screenshots/pc-dusk.jpg) | |
| ![컨테이너 야적장](docs/screenshots/pc-yard.jpg) | |
| ![조준경을 단 돌격소총](docs/screenshots/pc-scope.jpg) | |
| ![드럼통 폭발](docs/screenshots/pc-barrel-chain.png) | |
| ![기관단총 조준](docs/screenshots/pc-ads.jpg) | |
| ![돌격소총 조준 사격](docs/screenshots/pc-firing-ads.jpg) | |

## 알려진 한계

- 멀티플레이, 계정, 결제, 설정 화면(감도·화질)은 없습니다.
- 캠페인은 막의 처음부터 저장됩니다. 도중의 점령, 무리, 파도, 바리케이드, 위치는 저장되지 않습니다. 제9막의 구역 체크포인트도 새로고침하거나 타이틀로 나가면 사라집니다.
- 제9·10막은 혼자 싸웁니다. 분대는 무전으로만 함께합니다.
- 적 장갑은 정해진 도로를 따라가고 플레이어를 우회하지 않습니다. 잔해는 몸과 총알을 막지만, 뒤차는 옆으로 비켜 지나갑니다.
- 연막 구름은 좁은 통로에서 벽에 막혀 잘립니다. 막힌 만큼 통로를 따라 더 길게 퍼지지는 않습니다.
- 새 막의 난이도는 사람을 흉내 낸 사격 봇으로만 맞췄습니다. 사람이 해 보며 다듬지는 못했습니다.
- 제8막의 적은 땅과 구름을 이용하지 않습니다. 아군은 보통 끝까지 살아남습니다.
- 제6막에서 다른 폭격기 두 대는 정해진 때에 떨어집니다. 적기를 더 많이 막아도 살릴 수 없고, 나머지는 편대 전체의 내구도만 있습니다.
- 방벽 위의 저항, 해안의 포격, 아군 대공포는 보이고 들릴 뿐 병사를 다치게 하지 않습니다. 대공포 진지는 몸과 총알을 막지 않습니다.
- HDRI 하늘은 해의 왼쪽 절반을 접어 쓰므로 좌우가 대칭입니다.
- v0.10.1의 화면은 헤드리스 소프트웨어 렌더러로만 확인했습니다. 실제 휴대폰의 프레임과 노치 옆 여백은 재지 못했습니다.
- 전차의 적과 아군은 정해진 길을 따라 움직입니다. 플레이어를 우회하거나 쫓아오지 않습니다.
- 멀리 떨어지는 아군 포격은 화면과 소리뿐이고 적을 부수지 않습니다.
- 다중 시점 상륙전은 시점 도중에 저장되지 않습니다. 새로고침하면 시점 1부터 다시 시작합니다.
- 대공포에 앉은 동안 해변의 보병은 멈춰 있고 그려지지 않습니다.
- 함포가 남긴 구덩이는 보이기만 합니다. 봇과 플레이어의 발이 빠지거나 몸을 숨겨 주지 않습니다.
- 해안의 해변·배치·방벽·절벽·물기둥 스크린샷은 5주차 모습입니다.
- 시가전 스크린샷은 타이틀·주간 흐림·황혼·컨테이너 야적장·야간만 새 그래픽입니다. 나머지는 이전 모습입니다.
- 후처리는 화면에서 끌 수 없습니다(`debug.setGrading(false)`만 있습니다). 실제 기기에서 프레임이 모자라면 화질 설정이 필요합니다.
- 대정전까지 남은 20분은 이야기 속 시간입니다. 승패는 티켓으로만 정해지고 제한 시간은 없습니다.
- 봇의 길찾기는 엄폐물이 부서져도 그대로여서, 봇은 빈자리를 돌아갑니다.
- 봇은 날아오는 수류탄을 피하지 않습니다.
- 비는 처마나 지붕 밑에도 내립니다.
- 해안에 처음부터 깔린 배경 연막은 화면에만 보입니다. 시야를 가리는 것은 던진 연막탄뿐입니다.
- 해안에서 플레이어가 돕지 않으면 분대만으로는 대개 전선 1~2에서 집니다.
- 상륙 보호가 끝나는 10초 뒤에도 트인 모래밭에 서 있으면 곧 쓰러집니다. 그 안에 모래주머니 뒤로 들어가야 합니다.
- 대화는 자막과 무전음뿐이고 목소리는 없습니다.
- 분대 명령은 분대 전체에 내립니다. 한 명씩 따로 지시할 수는 없습니다.
- 조준 보조 설정은 저장되지 않아 새로고침하면 기본값(터치 기기에서 켜짐)으로 돌아갑니다.
- Ctrl(슬라이딩)과 W를 함께 누르면 브라우저가 탭 닫기로 처리할 수 있어 확인창을 띄웁니다. 달리면서 미끄러질 때는 C를 권합니다.
