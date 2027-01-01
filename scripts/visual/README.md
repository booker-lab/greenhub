# 화면 확인 하네스 (visual)

배포·Vercel 미리보기·카카오 로그인 없이, 작업 직후 화면을 가짜 데이터로 띄워 PC나 휴대폰에서 보는 도구다.
실제 API·Firebase emulator를 쓰는 통합 실행은 `scripts/dev/local`(`pnpm dev:local`)이 맡고, 여기서는 화면만 본다.

## 실행

```bash
node scripts/visual/start.mjs                    # 셀러(어드민 포함) → http://127.0.0.1:3202/login
node scripts/visual/start.mjs consumer           # 소비자 → http://127.0.0.1:3201/
node scripts/visual/start.mjs driver             # 기사 → http://127.0.0.1:3203/login
node scripts/visual/start.mjs consumer --phone   # Tailscale 주소에 바인딩 → 휴대폰에서 http://<Tailscale IP>:3301/ (아래 "휴대폰 미리보기")
node scripts/visual/start.mjs seller --now 2026-10-30T00:00:00+09:00  # 기준 시각을 정해 띄운다(아래 "기준 시각")
node scripts/visual/start.mjs driver --prod      # 운영 빌드(next build && next start)로 띄운다(아래 "운영 빌드로 찍기")
```

포트는 `apps.mjs`가 정한다. `dev:local`(3000~3003)과 로컬 E2E(127.0.0.x:3101~3103)를 피해 3200번대를 쓰고,
가짜 API도 앱마다 따로 둬서(4201·4202·4203) 여러 앱을 동시에 띄울 수 있다.

### 휴대폰 미리보기(`--phone`)

- 포트와 기록 폴더를 자동 촬영과 따로 쓴다: 앱마다 포트에 100을 더하고(소비자 3301·4301, 셀러 3302·4302, 기사 3303·4303), 기록은 `%TEMP%\greenhub-visual\<app>-phone\`에 남는다. 휴대폰 미리보기를 켜 둔 채 자동 촬영 서버를 띄워도 된다.
- 로그인: 시작 안내에 찍히는 로그인 주소(소비자 `http://<Tailscale IP>:4301/__login`)를 휴대폰에서 열면 가짜 계정의 세션 쿠키를 심고 앱 첫 화면으로 돌려보낸다. `/__login?next=/mypage`처럼 돌아갈 앱 안 주소를 줄 수 있다. 로그아웃은 `/__logout`이다.
  - 쿠키는 그 실행의 `AUTH_SECRET`으로 만든다(`session-cookie.mjs`, 앱 인증 코드는 그대로). 서버를 다시 띄우면 로그인 주소를 다시 연다.
  - 쿠키는 포트를 가리지 않아 같은 주소의 앱끼리 하나를 나눠 쓴다. 앱 여러 개를 켜 두었으면 볼 앱의 로그인 주소를 다시 연다.
  - 이 주소는 `--phone`에만 있고 127.0.0.1과 Tailscale 주소에서만 열린다.
- **화면 고르기:** `http://<Tailscale IP>:<4301·4302·4303>/__start`는 앱과 상황을 골라 여는 목록이다. 자동 촬영의 fixture `screens`에서 주소만으로 열 수 있는 것을 싣는다. 누르면 그 상황(scenario)으로 바꾸고 로그인까지 해서 연다. 상황은 앱마다 하나라 여러 명이 함께 보면 서로 바뀐다. `/__login`은 처음 상황(셀러는 `packing`)으로 되돌린다.
- **자료의 날짜:** 로그인하거나 화면을 고를 때마다 fixture를 지금 시각으로 다시 만든다(며칠 켜 두어도 된다). 셀러 fixture에 박힌 날짜는 `phone-dates.mjs`가 주 단위로 오늘 무렵에 맞춰 보인다. `--now`를 주면 기준 시각은 고정된다.
- **셀러 상품·준비 화면:** 휴대폰이 닿는 Tailscale 주소의 다른 포트(Firestore 8380, Auth 9399)에 에뮬레이터를 띄운다. dev:local·자동 촬영의 에뮬레이터와 함께 뜬다. 앱에 박힌 `127.0.0.1` 주소는 `phone-source-loader.cjs`가 이 미리보기에서만 바꿔 읽는다.
- **셀러 사진 올리기:** 휴대폰에서 고른 사진이나 상세페이지 파일의 사진은 Tailscale 주소의 8499 포트(`phone-storage.mjs`)가 받아 그대로 돌려준다. 올린 사진이 화면에 보인다. 메모리에만 두고(한 장 20MB, 모두 100MB, 넘으면 오래된 것부터 버림) 끄면 사라진다. `next/image`가 줄인 사진도 디스크에 남기지 않는다.
  - 저장을 누르면 요청까지 간다. 가짜 API라 저장한 내용은 남지 않아, 화면을 다시 열면 처음 자료다.
  - 자동 촬영은 이 서버를 쓰지 않고 `storage-stub.mjs`가 예시 사진으로 답한다.
- **하나 더 띄우기:** 켜 둔 미리보기를 두고 다른 worktree에서 확인하려면 환경 변수 `GREENHUB_VISUAL_PHONE_PORT_OFFSET=400`을 준다. 위 포트의 100 대신 400을 더하고(셀러 3602·4602, 에뮬레이터 8680·9699, 사진 8799) 기록 폴더도 나뉜다. 400 이상, 100 단위로 준다(4400·4500번대는 firebase 에뮬레이터가 안에서 쓴다).
- **휴대폰 완성본(`--phone --prod`):** `next dev` 대신 운영 빌드로 띄운다. 화면이 바로 열리고 메모리를 훨씬 적게 쓴다(앱마다 첫 빌드 2분쯤). 다시 띄울 때는 `--skip-build`를 더하면 빌드하지 않는다. 화면을 오래 열어 두고 볼 때 쓴다.
  - 켜 둔 채 새로 빌드하려면 `--build-only`를 준다. 옆 폴더에 빌드만 해 두고, 끈 뒤 `--skip-build`로 띄울 때 바꿔 끼운다(끊기는 시간이 몇 초다). 셀러는 운영과 같은 칸이 보이도록 `NEXT_PUBLIC_GREENHUB_FEATURES`도 준다.
  - 산출물은 `.next/phone-prod`에 둔다. 운영 빌드가 막는 http 가짜 API와 에뮬레이터는 `phone-next.cjs`가 검사 값(`NODE_ENV`)만 바꿔 읽어 연다. 운영 배포 빌드에는 영향이 없다.
  - 서버 캐시를 끈다(`phone-cache-handler.cjs`). 상황을 바꾸면 손님 홈처럼 서버가 그리는 화면도 바로 바뀐다. 타입 검사는 건너뛴다.
  - 빌드가 `apps/seller/public/sw.js`를 고치면 되돌린다(커밋하지 않는다).
- 앱 코드·설정을 바꾸지 않고 `phone-next.cjs`가 Next 설정만 덧입힌다: 산출물 폴더 `.next/phone`(같은 앱의 next dev 두 개를 동시에 띄우려면 필요하다), 개발 표시("N") 숨김, 위의 완성본 값.
- 같은 앱을 `next build`(`--prod` 포함)하면 `.next/phone`도 지워진다. 빌드한 뒤에는 휴대폰 미리보기를 다시 띄운다.

### 앱마다 다른 점

- 셀러: 로그인 화면에서 아무 이메일·비밀번호나 넣으면 겸직(어드민+셀러) 가짜 계정으로 들어간다.
- 기사: 셀러와 같은 로컬 로그인이다. 승인된 가짜 기사 계정으로 들어가고, 배송판(준비·배송 중 탭, 수거 대기 탭의 내 수거·맡을 수 있는 주문 묶음과 여러 주문 한 번에 배송 시작 고르기·확인 창)·주문 상세(준비 중·수거 장소·배송 중·배송 보류)·배송 시작 확인 창·배송 보류 모달·배송 완료 사진 촬영(카메라 권한 없음 포함)·알림(toast)·오늘 완료 내역·지도·내 정보를 본다.
  - 헤드리스 브라우저에는 카메라가 없어 촬영 화면을 열거나 `카메라 촬영`을 누르면 권한 안내 화면이 된다. 실제 카메라 미리보기는 찍지 못한다.
  - 알림은 배송 시작 확인 창의 「배송 시작」까지 누른 뒤, 가짜 API가 상태 변경에 `200 {}`을 돌려줘 앱이 "확인 못 함" 수렴 알림을 띄우는 상태다.
  - 응답 모양은 API `DriverService.projectOrder`를 따르고, 전화번호는 실제 노출 규칙대로 단계별로만 넣었다.
  - 지도 화면의 카카오맵은 외부 스크립트라 그려지지 않는다.
- 소비자: 기능 플래그가 꺼져 404인 화면(`/guarantee`·`/partner`·`/store/[id]`·`/mypage/wishlist`·`/mypage/purchase-history`)은 `screens`에 넣지 않는다(켠 모양은 `--set benchmark`).
  - 소비자 앱은 E2E 헤더 게이트(`x-e2e-test-token`)가 있어 브라우저에서는 공개 화면만 볼 수 있다(`--phone`은 로그인 주소로 들어간다).
  - 자동 캡처(`shots.mjs`)는 실행기가 만든 1회용 값(`runtime.json`)으로 로그인한다.
  - 하네스는 `E2E_TEST=true`로 띄우므로 로그인 화면에 운영에 없는 이메일 입력칸이 함께 보인다.
- 종료는 Ctrl+C.
- 기록은 `%TEMP%\greenhub-visual\<app>\`에 남는다.
  - `mock-api.log`: 요청 기록. `kind: "missing"`이면 fixture에 없는 경로다.
  - `next-dev.log`: next dev 출력.
  - `node-guard.log`: 차단된 외부 요청.

## 셀러 상품·준비 화면(Firestore 에뮬레이터)

셀러 상품·준비 화면은 브라우저가 Firestore `products`를 직접 구독한다. 셀러 fixture에 `firestoreSeed`가 있으므로 `start.mjs seller`는 다음을 함께 한다.

1. Firebase Auth·Firestore 에뮬레이터를 띄운다(`firebase emulators:start --only auth,firestore --project greenhub-local`, 저장소 `firestore.rules` 적용). `firebase` 명령은 `dev:local`처럼 `scripts/node_modules/.bin`을 먼저 보고, 없으면 PATH에서 찾는다.
2. `firestoreSeed`(users·stores·products)를 넣는다.
3. 앱을 로컬 Firebase 계약(project `greenhub-local`, 127.0.0.1:8080·9099)으로 띄운다.
4. 가짜 API `/auth/firebase-token`이 Auth 에뮬레이터용 커스텀 토큰(서명 없음, 클레임은 fixture `firebaseClaims`)을 돌려준다. 그러면 앱이 실제처럼 Firebase에 로그인해 구독한다.

- 필요: Java 11 이상(`dev:local`과 같다). Firebase CLI는 `pnpm install`이 받는 `scripts`의 `firebase-tools`를 쓰므로 따로 설치하지 않는다.
- 에뮬레이터 포트(8080·9099)가 `dev:local`과 같아서 둘을 동시에 띄울 수 없다. 포트가 쓰이고 있으면 시작하지 않는다.
- `--phone`은 Tailscale 주소의 다른 포트에 따로 띄운다("휴대폰 미리보기").
- 기록: `%TEMP%\greenhub-visual\seller\firebase-emulator.log`

## 운영 빌드로 찍기(`--prod`)

`next dev`로 찍은 화면은 운영 빌드와 다를 수 있다(개발 표시, 하네스 전용 로그인 입력칸 등). `--prod`는 앱 `build`와 같은 `next build --webpack` 뒤 `next start`로 띄운다. 앱 코드는 바꾸지 않는다.

- **로그인**: 운영 빌드에서는 로컬 로그인이 꺼진다(`NODE_ENV=production`, 기사·셀러 `isLocalCredentialRuntime`). 그래서 `start.mjs`가 실행마다 만든 `AUTH_SECRET`을 `runtime.json`에 남기고, `shots.mjs`가 그 값으로 Auth.js 세션 쿠키(`authjs.session-token`, 앱 `next-auth/jwt`의 `encode`)를 직접 만들어 넣는다. 토큰 모양은 세 앱 jwt 콜백이 로그인 직후 만드는 값과 같고, 앱은 이후 요청마다 가짜 API `/auth/session`으로 다시 검증한다. 로그인 화면은 운영과 같은 모양(카카오 버튼만)으로 찍힌다.
- **가짜 API 주소**: 운영 빌드는 API 주소로 HTTPS이면서 `localhost`·`127.0.0.1`이 아닌 주소만 받는다(`packages/shared/src/api-base-url.ts`). 그래서 가짜 API를 `https://127.0.0.2:<apiPort>`에도 연다(하네스 내부 조회는 그대로 `http://127.0.0.1`).
  - 인증서는 실행마다 새로 만드는 자체 서명 인증서다(`tls-cert.mjs`, node:crypto만 사용). next 서버는 `NODE_EXTRA_CA_CERTS`로, 브라우저는 그 공개키 지문만 믿는다(`--ignore-certificate-errors-spki-list`).
  - Playwright `ignoreHTTPSErrors`는 쓰지 않는다. 서비스워커(PWA)가 대신 보내는 요청에는 걸리지 않아, 서비스워커가 붙은 화면에서 주문 조회가 TLS 오류로 실패한 채 찍혔다.
  - `127.0.0.2`는 Linux·Windows에서는 바로 쓰인다. macOS는 `sudo ifconfig lo0 alias 127.0.0.2`가 필요하다.
- **서비스워커**: 운영과 같게 막지 않는다(막으면 앱의 등록 스크립트가 `navigator.serviceWorker`가 없어 오류를 낸다).
- **셀러 Firestore 화면**: 셀러 앱은 `NODE_ENV=production`에서 로컬 Firebase 런타임(에뮬레이터)을 거절한다(`apps/seller/src/lib/firebase.ts`). 그래서 `--prod`에서는 에뮬레이터를 띄우지 않고, `firestore: true` 화면(홈·준비·상품 목록·새 회차, 회차 상세 상태별, 회차 취소·마감 모달)은 정상 판정에서 빠진다(문제: "Firestore 에뮬레이터 없음"). 이 화면들은 dev 촬영으로 비교한다.
- 빌드 기록은 `next-build.log`, 서버 기록은 `next-start.log`. 빌드 산출물(`.next`)과 빌드가 고치는 파일(`next-env.d.ts`·앱 `AGENTS.md`, 셀러는 저장소에 들어 있는 `public/sw.js`도 다시 만든다)은 커밋하지 않는다. 끝나면 `git checkout apps/seller/public/sw.js`로 되돌린다.
- **하네스 전용 로그인 화면**: 이메일 로그인 칸은 `E2E_TEST=true`일 때만 있어 운영 빌드에는 없다. 그 칸을 쓰는 `devLogin: true` 화면(소비자 `login-error`)은 `--prod`에서 steps를 건너뛰고 정상 판정에서 빠진다(문제: "하네스 전용 이메일 로그인 칸 없음"). 이 화면은 dev 촬영으로 비교한다.
- 실측(2026-10-30, 같은 커밋 두 번): 기사 36장·소비자 66장·셀러 108장(Firestore 21장 제외) 정상 판정 통과. 비교 결과는 `docs/specs/frontend/ui-stack-migration-plan.md` P0.5에 적었다.

## 상품 사진

상품 사진 자리에는 `fixtures/photos/`의 예시 사진(CC0·퍼블릭 도메인, 출처는 그 폴더 README)이 나온다. 실제 사진으로 보려면 저장소 밖 폴더를 준다.

```powershell
$env:GREENHUB_VISUAL_PHOTO_DIR = 'C:\path\to\photos'   # bash: GREENHUB_VISUAL_PHOTO_DIR=/path/to/photos node ...
node scripts/visual/start.mjs consumer                  # shots.mjs는 서버가 쓴 폴더를 따라간다
```

- 폴더의 jpg를 이름순으로 쓴다: 첫째 = 빅립 대표, 둘째 = 만천홍, 셋째 = 빅립 상세 둘째 장(판매자는 오렌지 글로우에도). 모자라면 앞에서부터 다시 쓴다.
- 저장소가 공개라 실제 상품 사진은 커밋하지 않는다.
- 마지막 회차 상품(v3)은 사진 없는 모양을 보려고 비워 둔다. 이번 회차 한마디(`roundNote`)는 빅립에만 있다.
- 동작: fixture는 앱이 허용하는 `firebasestorage.googleapis.com` 주소를 쓰고, 가짜 API가 로컬 파일로 답한다(`photos.mjs`). 밖으로 나가는 요청은 없다. 앱 코드·설정은 그대로이고 `--prod`도 같다.
- 사진을 바꾸면 찍힌 화면도 달라진다. 작업 전·후 비교는 같은 사진으로 찍는다.
- `--phone`에서는 next가 최적화하는 사진만 나온다. 휴대폰 브라우저가 직접 받는 사진(상품 상세 본문)은 하네스가 가로챌 수 없어 보이지 않는다.

## 기준 시각

같은 시각으로 찍어야 작업 전·후 캡처를 픽셀로 비교할 수 있다(`clock.mjs`).

- `start.mjs`가 기준 시각을 정한다. 기본값은 실행한 날의 한국 시간 0시이고, `--now <ISO>`로 바꾼다.
- 서버(next dev·`--prod`의 build·start)도 화면을 그리는 동안에는 같은 시각을 쓴다(`server-clock.cjs`, `NODE_OPTIONS=--require`). Next 작업 단위(요청·prerender 렌더) 안에서만 인자 없는 `new Date()`·`Date.now()`를 고정하고, 컴파일·타이머 등 나머지는 실제 시각이다. 프로세스 전체를 고정하면 next dev가 첫 컴파일에서 멈췄다.
  - 고정 전에는 서버가 실제 시각으로 그려, `--now`가 다른 날이거나 한국 시간 자정을 넘겨 찍으면 오늘 날짜를 쓰는 화면(정산 날짜 입력 `max`, 배송 한도 달력의 지난 날 비활성)이 hydration 오류로 정상 판정에서 빠졌다(2026-11-07 실측, 앱 문제 아님).
  - `--phone`은 휴대폰 브라우저가 실제 시각으로 돌므로 서버 시계를 고정하지 않는다. PC 브라우저로 직접 볼 때도 브라우저는 실제 시각이라, 기준 시각과 날짜가 다르면 같은 hydration 경고가 날 수 있다.
  - 기준 시각이 실제보다 30일 넘게 앞이면 서버가 만든 세션 쿠키가 브라우저에서 이미 만료돼 로그인이 안 된다.
- fixture의 다가오는 회차 일정은 이 시각 기준 상대값이다(`hoursFromNow`). 날짜가 지나도 "예정" 화면이 그대로 찍힌다.
- 소비자 fixture(`fixtures/consumer.mjs`)는 판매 중·마감 회차와 주문·알림·후기 날짜, 회차 이름·주문번호·알림 문구 안 날짜도 모두 이 시각에서 만든다. 고정 날짜가 없어 언제 찍어도 홈 마감 띠가 시간을 세고 상품을 살 수 있는 화면이 찍힌다.
  - 요일 관계는 그대로다(한국 시간): 목요일 오전 10시 주문 시작 → 일요일 밤 12시 주문 마감 → 월요일 오전 8시 경매 → 화요일 오전 9시 도착.
  - 판매 중 회차의 주문 마감은 기준 시각 뒤 첫 일요일 밤 12시이고, 주문 시작은 기준 시각 10시간 전보다 앞선 마지막 목요일 오전 10시다. 마감된 회차는 주문 시작이 그보다 한 주 앞선 회차다. 주문·알림·후기 시각은 모두 기준 시각보다 앞이다.
  - 기준 시각이 월요일~목요일 오후 8시 전이면 판매 중 회차의 주문 시작이 지난주 목요일이 된다(주문 기간만 한 주 더 길다).
  - 판매자·기사 fixture의 지난 회차·주문 날짜는 고정 날짜 그대로다.
- `shots.mjs`는 브라우저 시계를 이 시각에 고정하고(`page.clock.setFixedTime`, 타이머는 돈다), CSS 애니메이션을 멈춘 채 찍는다.
- 다른 날 찍은 캡처와 비교하려면 두 번 모두 같은 `--now`로 서버를 띄운다. 기준 시각이 다르면 `diff.mjs`가 비교하지 않는다.

## 자동 캡처와 확인판

서버를 띄운 채로 다른 터미널에서 실행한다.

```bash
node scripts/visual/shots.mjs seller --label after                  # fixtures의 screens를 폰(390)·태블릿(768)·PC(1280)로 촬영
node scripts/visual/shots.mjs seller --label after --viewports mobile,desktop  # 폭 고르기. narrow(360)·pc(1024)·wide(1440)도 있다
node scripts/visual/report.mjs seller --after after --out <폴더>     # 폰에서 볼 확인판 HTML 생성
node scripts/visual/report.mjs seller --after after --before before --out <폴더>  # 작업 전·후 비교
node scripts/visual/report.mjs consumer@after,seller@baseline --after after --before baseline --out <폴더>  # 앱마다 다른 캡처
```

- 주소로 열 수 없는 화면 안 상태(탭 등)는 fixture 화면 목록에 `click: '<누를 글자>'`를 주면 찍기 전에 그 글자를 누른다(예: 셀러 정산 `기간별 조회`).
- 모달처럼 지금 보이는 화면이 중요한 상태는 `steps: [{ click: '<글자>' }]`와 `viewport: true`로 찍는다(예: 셀러 `modal-order-hold`).
- 불러오는 중 버튼처럼 누른 뒤 응답을 기다리는 상태는 `steps`에 `{ scenario: '<이름>' }`을 넣어 화면을 연 뒤에 가짜 API 상황을 바꾸고(예: 셀러 `slow-writes` = 쓰기 요청 60초 지연) 버튼을 누른다. 찍고 나면 페이지를 닫으므로 기다리던 요청은 취소된다(`ERR_ABORTED`, 정상 판정 제외).
- 글자가 없는 대상(값이 든 입력칸 등)은 `steps: [{ clickSelector: '<CSS 선택자>' }]`로 실제 마우스 클릭을 한다(예: 상품 폼의 Select 입력칸).
- 버튼은 `{ press: '<접근성 이름>', nth }`(글자가 기호뿐이거나 같은 이름이 여러 곳인 버튼), 체크박스는 `{ check: '<접근성 이름>' }`, 앱이 스스로 주소를 바꾸는 동작(결제 완료 뒤 이동 등)은 `{ waitPath: '/order/success' }`로 기다린다.
- 파일을 고르는 동작은 `steps: [{ file: { label: '<파일 칸 이름>', name, text } }]`다(예: 셀러 `product-detail-package`). 오래 걸리는 일은 `{ see: '<글자>' }`로 그 글자가 보일 때까지 기다린다. 셀러의 사진 올리기는 `storage-stub.mjs`가 예시 사진으로 답한다.
- **결제창 stub**(`portone: 'success' | 'cancel'`): 소비자 결제 화면은 PortOne SDK가 `window.PortOne`이 이미 있으면 CDN 스크립트를 불러오지 않는 점을 이용해 stub을 넣는다(로컬 E2E `installPortOneBrowserStub`과 같은 방식). `success`는 결제 완료, `cancel`은 결제창 취소 응답을 돌려주고, 넘긴 인자를 `manifest.json`의 `portoneCalls`에 남긴다. `start.mjs consumer`는 가짜 PortOne 공개 설정(상점 ID·카카오페이 채널 키)을 넣는다. 외부 요청은 그대로 막혀 있어 실제 결제창·결제는 일어나지 않는다.
- 화면이 일부러 만든 오류 응답(주문 거절 409 등)에 브라우저가 남기는 리소스 오류 줄은 `expectedErrors: ['<정규식>']`로만 뺀다.
- 화면마다 `manifest.json`에 쓰기 요청(`writes`, 본문 포함)·브라우저 저장소(`storage`)를, `<id>-<viewport>.aria.yml`에 접근성 트리(Playwright `ariaSnapshot`)를 남긴다. 비교는 아래 "작업 전·후 동작·접근성 비교".
- **색 구성**(`--color-scheme dark`, 기본 `light`): 브라우저 `colorScheme`만 바꿔 `prefers-color-scheme: dark`로 찍는다(다크 모드 D5, `design-direction.md` §9). 값은 `manifest.json`의 `colorScheme`에 남고, 색 구성이 다른 묶음끼리는 이어 찍기·`diff.mjs`·`parity.mjs`를 하지 않는다(옵션 전 묶음은 밝음으로 본다). label은 따로 둔다(예: `--label after-dark`).
- **정상 촬영 판정**(`soundness.mjs`): fixture 없는 API 경로 0, 콘솔 오류 0, 가짜 API에 닿지 못한 요청 0(취소된 요청 제외), 하네스가 지원하지 않는 화면 0(`--prod`의 셀러 Firestore 화면·소비자 하네스 전용 로그인 화면), 누를 글자·입력칸 없음 0, 도착 주소 = 의도한 주소(`path`의 pathname, 의도한 이동은 fixture `expectPath`)일 때만 정상이다. 정상이 아닌 캡처가 하나라도 있으면 `shots.mjs`는 종료 코드 1이고, `diff.mjs`는 그 화면을 비교하지 않고 실패로 본다. 작업 전·후가 같은 오류 화면이면 차이 0이어도 아무것도 증명하지 못하기 때문이다.
- **렌더 결정성**: 브라우저는 `--disable-partial-raster`로 띄운다. Chromium이 바뀐 영역만 다시 래스터하면 그리는 이력에 따라 글자·둥근 모서리의 안티앨리어싱이 채널 2~40만큼 달라져, 같은 커밋 두 번 촬영이 브라우저 컨텍스트마다 약 5~15% 어긋났다(2026-10-30 기사 화면 실측). 끄면 20번 중 20번 같았다.
- `next dev`는 힙 사용량이 상한(시스템 메모리의 50%)의 80%를 넘으면 스스로 재시작한다("Server is approaching the used memory threshold, restarting..."). 한 서버로 여러 번 연달아 찍다가 재시작하면, 그 사이 찍힌 화면은 연결 오류나 덜 그려진 상태(로딩)가 된다. `start.mjs`가 재시작 횟수를 `dev-restarts.txt`에 적고 `shots.mjs`가 재시작이 걸친 화면과 그 바로 다음 화면을 정상 판정에서 뺀다("next dev 메모리 재시작 중·직후 촬영"). 그 화면만 `--only`로 다시 찍는다. 세 앱 서버와 에뮬레이터를 한 컨테이너에서 같이 띄우면 더 자주 일어난다. 그래서 `start.mjs seller`는 다른 앱 하네스가 떠 있으면 시작하지 않는다(`--allow-concurrent`로 무시). 판매자가 떠 있을 때 다른 앱을 띄우면 경고만 한다.
- 캡처는 `%TEMP%\greenhub-visual\<app>\shots\<label>\`에 PNG와 `manifest.json`으로 남는다.
  - `manifest.json`은 화면마다 원자적으로(임시 파일 → 이름 바꾸기) 저장한다. 촬영이 끊기면 그때까지의 기록이 `complete: false`로 남고, `diff.mjs`·`parity.mjs`는 끝나지 않은 묶음을 비교하지 않는다(일부만 같다고 통과시키지 않는다).
  - 끊긴 촬영은 서버를 같은 `--now`로 띄운 뒤 `shots.mjs <app> --label <같은 label> --resume`으로 이어 찍는다. 기록이 있는 화면은 건너뛴다. `--resume --only <id,...>`는 고른 화면만 같은 묶음 안에서 다시 찍는다(next dev 재시작이 걸친 화면 등). 기준 시각·화면 폭·`--set`이 다르면 이어 찍지 않는다.
  - `manifest.json`에는 화면별 최종 주소, 콘솔 오류, fixture가 없는 API 경로가 함께 기록된다.
- 작업 전 화면은 main worktree에서 같은 명령을 `--label before`로 찍는다.
- Claude가 `<폴더>`를 claude.ai 아티팩트로 게시한다(`db` 기능 사용).
  - 사람이 화면마다 괜찮음/고칠 것과 메모를 남긴다.
  - 판정은 `verdicts` 컬렉션(문서 id `<label>__<screen id>`)에 저장되고, Claude가 읽어 다음 수정을 정한다.

## 작업 전·후 동작·접근성 비교

```bash
node scripts/visual/parity.mjs consumer --before before --after after                     # 쓰기 요청·결제창 인자·저장소·접근성 트리
node scripts/visual/parity.mjs consumer --before before --after after --allow parity-allow.json
```

- 픽셀이 같아도 동작이 바뀔 수 있다(주문 요청 본문, 결제창 인자, 링크가 버튼이 되는 역할 변화). UI 교체 PR은 `diff.mjs`와 함께 이 비교도 통과해야 한다.
- 화면·폭마다 `writes`·`portoneCalls`·`storage`·`aria`를 비교한다. 결제마다 새로 만드는 UUID와 실제 시각(ISO)은 자리표시로 바꿔 비교한다.
- `aria`에서 Next.js 경로 안내(`next-route-announcer`의 alert)는 찍을 때 뺀다. 이동 시점에 따라 글자가 채워지거나 비는 Next 요소라 가짜 차이만 만든다(`aria-snapshot.mjs`). 앱이 그린 alert는 그대로 비교하고, 경로 안내 글자는 `manifest.json`의 `routeAnnouncer`에 따로 남는다. 빼기 전 `shots.mjs`로 찍은 묶음과는 aria를 비교하지 않고 실패로 본다(같은 `shots.mjs`로 다시 찍는다).
- 통과 조건: 모두 같거나, 다른 항목이 허용 목록(`{ "screen", "viewport"?, "kind", "reason" }`, kind는 위 넷 중 하나)에 사유와 함께 있다. 한쪽에만 있는 화면·기록·정상 촬영 판정 실패는 실패다. 판정은 `parity.spec.mjs`(`node --test scripts/visual/parity.spec.mjs`).

## 창 초점 순회 검사

```bash
node scripts/visual/focus-trap.mjs seller                          # steps로 여는 창 전부, 세 폭
node scripts/visual/focus-trap.mjs driver --only modal-hold --viewports desktop
node scripts/visual/focus-trap.mjs seller --set overlays          # 앱 화면이 아직 쓰지 않는 @greenhub/ui 창(Sheet) 검사 화면
```

- 서버를 띄운 채로 실행한다(next dev만, `--prod`는 지원하지 않는다). steps가 있는 화면 중 steps 뒤에 창(`role=dialog`·`alertdialog`)이 열린 화면을 검사한다. id가 `modal-`로 시작하는데 창이 열리지 않으면 실패다.
- 판정(하나라도 어기면 종료 코드 1):
  - 창이 열린 뒤 초점을 받은 요소(`focusin`)가 모두 창 안이다. 다음 프레임에 창 안으로 돌아가는 Base UI 초점 가드(`span[data-base-ui-focus-guard]`)가 잠깐 받은 초점도 실패로 센다.
  - Tab만, Shift+Tab만 눌러 각각 출발 요소로 돌아온다(한 바퀴). 누를 때마다 두 프레임 뒤 초점이 창 안이다.
  - 창이 열린 직후 첫 초점은 창 안 `data-autofocus` 요소, 없으면 창 안 첫 Tab 대상이다.
  - 창에 `aria-modal="true"`가 있고, 본문(`data-slot=dialog-body`·`sheet-body`)이 있으면 `aria-describedby`가 창 안 요소를 가리킨다.
  - Esc로 창이 닫히고 초점이 창을 연 요소로 돌아온다. 화면을 열 때 이미 열려 있던 창은 여는 요소가 없어 이 항목만 빼고 결과에 기록한다.
    - fixture 화면에 `closeBlocked: '<사유>'`가 있으면(처리 중 창: 해결로 닫기·회차 복사 처리 중) 반대로 Esc로 닫히지 않고 초점이 창 안에 남아야 한다. 앱이 처리 중 닫기를 막는 약속(Mantine `closeOnEscape={!처리 중}`과 같음)을 검사한다.
    - ⋮ 메뉴 항목처럼 창이 열리면 사라지는 요소로 연 창은 fixture 화면에 `returnFocus: '<선택자>'`를 두어, 닫은 뒤 초점이 그 요소(메뉴 버튼)로 돌아오는지 본다.
- `--set overlays`는 판매자 `/dev/overlays`(fixture `overlayScreens`)다. 앱 화면이 아직 쓰지 않는 `Sheet`를 버튼으로 열어 같은 판정을 한다. 이 주소는 `GREENHUB_LOCAL_RUNTIME=true`이고 운영 빌드가 아닐 때(하네스·`dev:local`)만 열리고 그 밖에는 404다(`apps/seller/src/lib/local-preview.ts`, 테스트 `local-preview.test.ts`). 실제 화면이 Sheet를 쓰면 그 화면 fixture의 steps로 옮기고 지운다.
- 결과: `%TEMP%\greenhub-visual\<app>\focus\<label>.json`(화면·폭마다 Tab·Shift+Tab으로 거친 요소 목록 포함).
- 실측(2026-11-01): Base UI 교체 직후 `main`(b9c2f5a)은 판매자 창 21개 모두 실패했다(창마다 초점 가드 2번, `aria-modal`·`aria-describedby` 없음). 원인과 수정은 `packages/ui/src/components/dialog.tsx` `DialogPopup` 주석.

## 작업 전·후 픽셀 비교

```bash
node scripts/visual/diff.mjs seller --before before --after after                     # 차이 난 화면 목록
node scripts/visual/diff.mjs seller --before before --after after --allow allow.json  # 의도한 차이를 영역으로 허용
```

- 통과 조건: 모든 화면이 같거나(same), 차이가 허용 목록의 영역 안에만 있다(allowed). 정상 촬영 판정 실패·한쪽에만 있는 화면·기준 시각이나 폭 목록이 다른 묶음은 실패다. 실패하면 종료 코드 1이다.
- 허용 목록(JSON 배열): `{ "screen": "orders", "viewport": "mobile", "box": { "x": 0, "y": 120, "width": 390, "height": 48 }, "reason": "..." }`. `viewport`를 빼면 모든 폭, 크기가 달라진 화면은 `"box": "full"`로만 허용한다. 사유가 없는 항목은 받지 않는다. 쓰이지 않은 항목은 경고로 알려 준다.
- 결과: `%TEMP%\greenhub-visual\<app>\diff\<before>..<after>\`에 `report.json`과 차이 표시 이미지(`<id>-<viewport>.diff.png`, 빨강 = 설명 안 된 차이, 노랑 = 허용한 차이).
- 픽셀은 하나라도 다르면 차이다. `--tolerance <0~255>`는 채널 차이 허용치이고 결과에 기록된다. 기본 0이다.
  - 실측(2026-10-30, 판매자 129장을 같은 커밋에서 두 번): 128장은 완전히 같았고, 1장(상품 수정 태블릿)에서 입력칸 둥근 모서리 4px의 안티앨리어싱이 채널 값 1만큼 흔들렸다. 그래서 UI 교체 PR 판정은 `--tolerance 1`로 한다. 이때도 채널 값 2를 바꾼 1px은 차이로 잡힌다.
  - 그 밖의 값으로 바꾸려면 같은 커밋 두 번 비교로 근거를 만들고 PR에 적는다.
- 기준 시각이 같아도 서버는 실제 시각으로 그린다. 작업 전·후를 한국 날짜가 같은 날 찍는다(자정을 넘기면 서버가 그린 날짜 글자가 달라질 수 있다).
- UI 교체 PR의 판정 규칙(허용하지 않는 차이 등)은 `docs/specs/frontend/ui-stack-migration-plan.md` §7을 따른다.

## 구성

| 파일 | 역할 |
|---|---|
| `start.mjs` | 가짜 API와 next dev(`--prod`면 운영 빌드)를 함께 띄우는 실행기 |
| `mock-api.mjs` | 가짜 API 서버. 쓰기 요청은 기록만 하고 `200 {}`을 돌려준다 |
| `fixtures/<app>.mjs` | 앱별 가짜 사용자, 조회 경로 표, 캡처 화면 목록 |
| `photos.mjs` · `fixtures/photos/` | 상품 사진 주소와 로컬 파일 연결(`photos.spec.mjs`), 예시 사진 |
| `node-guard.cjs` | next dev 프로세스의 외부 연결 차단. 상품 사진 요청은 가짜 API로 돌린다 |
| `storage-stub.mjs` | 셀러 사진 올리기에 예시 사진으로 답한다(`shots.mjs`만) |
| `tls-cert.mjs` | `--prod` 가짜 API용 1회용 자체 서명 인증서(의존성 없음) |
| `firebase-emulator.mjs` | Auth·Firestore 에뮬레이터 기동·시드·커스텀 토큰(fixture에 `firestoreSeed`가 있을 때) |
| `apps.mjs` | 앱별 포트 등 공통 설정 |
| `session-cookie.mjs` | 가짜 로그인 세션 쿠키(`shots.mjs --prod`·`--phone` 로그인 주소 공용) |
| `phone-next.cjs` | `--phone`의 next 산출물 폴더 분리·개발 표시 숨김, 완성본 설정(`phone.spec.mjs`) |
| `phone-source-loader.cjs` | `--phone`에서만 에뮬레이터 주소와 완성본의 검사 값을 바꿔 읽는 webpack 로더 |
| `phone-cache-handler.cjs` | 휴대폰 완성본의 서버 캐시 끄기 |
| `phone-start-page.mjs`, `phone-dates.mjs` | 화면 고르기 목록(`/__start`), 박힌 날짜를 오늘 무렵으로 옮기기 |
| `clock.mjs` | 기준 시각(캡처 시계·fixture 일정) |
| `shots.mjs` | 화면 자동 캡처(Playwright, `apps/e2e`의 설치본 사용) |
| `steps.mjs` | 화면 안 동작(steps) 실행기(`shots.mjs`·`focus-trap.mjs` 공용) |
| `focus-trap.mjs` | 창 초점 순회·aria-modal·초점 복귀 검사 |
| `soundness.mjs` | 정상 촬영 판정 |
| `diff.mjs` · `compare.mjs` · `png.mjs` | 작업 전·후 픽셀 비교(의존성 없음, `compare.spec.mjs`) |
| `parity.mjs` | 작업 전·후 쓰기 요청·결제창 인자·저장소·접근성 트리 비교(`parity.spec.mjs`) |
| `aria-snapshot.mjs` | 경로 안내를 뺀 접근성 트리 촬영. 감추기·되돌리기 로직은 `aria-snapshot.spec.mjs`(가짜 document, CI), 실제 Chromium 확인은 `aria-snapshot.browser-check.mjs`(로컬 전용, CI는 브라우저가 없어 `.spec`이 아닌 이름) |
| `report.mjs` · `report-template.html` | 캡처 결과로 확인판 HTML 생성 |

## 안전장치

- 앱 `.env*` 파일의 키를 전부 빈 값으로 덮는다. 운영 API·Firebase·비밀값이 next dev에 들어가지 않는다.
- next dev의 외부 연결을 막는다. 허용하는 곳은 루프백, 바인딩 주소, Google Fonts뿐이다.
- `--phone`은 Tailscale 주소에만 바인딩한다. 같은 tailnet 기기만 접속할 수 있다.

## 한계

- 에뮬레이터를 쓰지 않는 앱(소비자·기사)은 Firebase 로그인을 시작하지 않는다(`/auth/firebase-token` → 503). 그래서 개발 표시에 `Issue 1`이 뜨지만 화면에는 영향이 없다. 자동 캡처에서는 개발 표시를 숨긴다.
- 소비자 장바구니·결제는 브라우저 저장소 값이 필요하다. 화면 목록에 `storage: true`를 주면 fixture의 `browserStorage`를 넣고 연다.
  - 결제하기 버튼(카카오페이)과 우편번호 검색은 외부 스크립트라 동작하지 않는다.
- fixture에 없는 조회 경로는 404를 돌려준다. 새 화면을 볼 때는 `fixtures/<app>.mjs`에 경로를 더한다.
- 실제 카카오 로그인과 운영 데이터 확인은 대신하지 못한다.
