# Mantine → shadcn/ui + Tailwind CSS v4 + Base UI 교체 계획

> 작성 2026-10-28. 상태: **P0 완료(#684), P0.5 완료(#687), P1 완료(#689), P2a 완료(#693), P2b 완료(#695~#721), P3 완료(#692), P4 완료(#722~#746), P5 완료, P6 Mantine 제거 완료**(2026-11-27 표 정리). 사용자가 비용을 감수하고 교체하기로 했다(2026-10-28). M1~M4(§10)는 검토 3라운드(§11)를 거쳐 2026-10-30 사용자가 확정했고, 같은 날 M2·M3을 다시 정했다(§10).
> 요약: 첫 회차는 교체가 끝난 뒤로 미룬다. 교체는 지금부터 단계마다 증명이 끝나는 대로 `main`에 병합한다. 카카오페이 심사·LIVE 결제 전환·실결제 확인 전까지는 소비자 앱 화면만 묶는다.
> 화면을 어떻게 바꿀지는 `design-direction.md`(부분 확정)를 따르고, 그 문서에서 확정되지 않은 부분의 시각 계약은 `design-standard.md`다.
> 이 문서는 `*-plan.md`이므로 교체가 끝나면 역사 자료가 된다. 끝난 뒤의 규칙은 `design-standard.md`와 `packages/ui`가 소유한다.

## 1. 대상 버전

2026-10-28 npm registry와 shadcn 문서 원본(github.com/shadcn-ui/ui `apps/v4/content/docs`, 2026-10-27 커밋)에서 직접 확인했다.

| 패키지 | 버전 | 비고 |
|---|---|---|
| `shadcn` (CLI) | 4.23.0 | `init -b base`(Base UI)·`--monorepo` 지원. `-b`는 `base`·`radix`·`aria` 중 하나 |
| `tailwindcss` / `@tailwindcss/postcss` | 4.3.3 | Tailwind v4. `components.json`의 `tailwind.config`는 비워 둔다 |
| `@base-ui/react` | 1.9.0 | 옛 이름 `@base-ui-components/react`는 deprecated |
| `cn` / `class-variance-authority` / `shadcn` | P1에서 확인 / 0.7.1 / 4.23.0 | 2026-10-27 문서 원본의 수동 설치는 `shadcn class-variance-authority cn lucide-react tw-animate-css`다(`installation/manual.mdx`). `cn()`은 `tailwind-merge`가 아니라 `cn` 패키지를 쓰고, `shadcn` 패키지도 실행 의존성(`shadcn/tailwind.css`)이다. 실제 목록은 P1의 CLI 출력으로 확정한다 |
| `tw-animate-css` | 1.4.0 | shadcn 기본 애니메이션. `shadcn/tailwind.css`(열림·닫힘 변형)와 함께 import한다 |
| (알림) | — | `-b base`의 알림은 shadcn `toast`(Base UI Toast, `@base-ui/react`)다. Base UI 문서 목록에 `sonner`는 없다. radix·aria용 `sonner`는 `next-themes`를 같이 설치하므로 쓰지 않는다. 다크 모드(D5, 판매자·어드민·기사 앱)는 `next-themes` 없이 고정 인라인 스크립트와 CSP 해시로 전환한다(`design-standard.md` §2.1, `design-direction.md` §9.3). 호출은 `toast.add(...)`다(`components/base/toast.mdx`) |
| `lucide-react` | 1.63.0 | 이미 consumer·seller가 사용 중 |
| 비교: `@mantine/core` | 9.7.4 | 현행 |

이 세션에서는 `ui.shadcn.com`에 접근할 수 없어 GitHub의 문서 원본으로 확인했다. P1에서 `npx shadcn@latest init`을 실행할 때 실제 출력으로 다시 확인한다.

## 2. 현재 범위 (2026-10-28 `main` 기준 직접 집계)

- `@mantine/*`를 import하는 파일: consumer 51, seller 121(어드민 포함), driver 12, `packages/ui` 1. 합계 약 185개.
- 2026-10-30 다시 세면 seller는 테스트를 뺀 ts/tsx 119개다. 단계별 범위는 각 PR에서 다시 센다.
- 많이 쓰는 컴포넌트(import 횟수): Text 128, Stack 103, Box 84, Group 79, Button 75, Paper 55, Container 43, Title 35, TextInput 24, Badge 24, UnstyledButton 19, Textarea 11, Alert 10, SimpleGrid 8, Modal 7, Divider 6.
- 적게 쓰는 컴포넌트: Select·Radio·Checkbox·Loader·ActionIcon 각 4~5, PasswordInput 3, Card 3, Switch·Skeleton·Anchor 각 2, Stepper(consumer 주문 상세), Progress·NumberInput·List·Drawer·Autocomplete 각 1.
- `@mantine/notifications`: 17개 소스 파일(seller 15·driver 2), 그 밖에 `next.config.ts` 2곳(P6 제거 대상). seller `layout.tsx`는 `@mantine/notifications/styles.css`를 JS에서 import한다. `@mantine/hooks`: seller 어드민 2개 파일.
- 앱 설정: 세 앱의 `postcss-preset-mantine`·`postcss-simple-vars`, `globals.css`의 Mantine 선택 CSS import, `layout.tsx`의 `ColorSchemeScript`, `providers.tsx`의 `MantineProvider`.
- 공용: `packages/ui/src/theme.ts`(Mantine 테마·variant 색 보정), `style.css`(CSS 변수, Badge 한글 잘림 보정 `.m_5add502a`).
- E2E: `.mantine-*` 클래스 선택자를 쓰는 spec이 8개다. `admin-local-store-archive`, `admin-local-settlements`, `admin-local-invite`, `admin-local-orders`, `seller-orders`, `consumer-groupbuy`, `driver-design-system`, `perf-css-regression`. 나머지 spec은 `getByRole`·`getByText`·`getByLabel` 위주라 컴포넌트를 교체해도 깨지지 않는다.

## 3. 목표 구조

shadcn 모노레포 구성을 따르되, 패키지 이름은 지금처럼 `@greenhub/ui`로 둔다.

```txt
packages/ui
├── components.json          # style·iconLibrary(lucide)·baseColor를 앱과 같게
├── src/styles/tokens.css    # 토큰·@theme inline만 (§4). `@import "tailwindcss"` 없음 — Mantine과 같이 쓰는 동안 앱이 import
├── src/styles/globals.css   # CLI가 만드는 파일(`@import "tailwindcss"` 포함). Mantine을 걷어낸 뒤(P6)부터 앱이 import
├── src/components/*.tsx     # shadcn CLI가 설치한 Base UI 컴포넌트 + 우리 variant
├── src/lib/utils.ts         # cn()
├── fonts/                   # Pretendard (현행 유지)
└── brand/                   # 로고·아이콘 원본 (현행 유지)
apps/{consumer,seller,driver}
├── components.json          # aliases.ui = "@greenhub/ui/components", utils = "@greenhub/ui/lib/utils"
├── postcss.config.mjs       # { plugins: { "@tailwindcss/postcss": {} } }
└── src/app/globals.css      # layer 순서 + Tailwind theme·utilities + tokens.css + 앱 전용 규칙 (P2 참고)
```

- 컴포넌트는 앱 폴더에서 `npx shadcn@latest add <name>`을 실행해 설치한다. CLI가 `packages/ui`에 설치하고 import 경로를 맞춘다.
- Tailwind v4의 자동 클래스 탐색은 `node_modules` 아래(워크스페이스 링크 포함)를 보지 않는다. 앱 CSS에 `@source "../../../../packages/ui/src";`처럼 공용 컴포넌트 경로를 명시해야 한다. 정확한 상대 경로는 P1에서 빌드 결과로 확인한다.
- `packages/ui`의 `exports`에 `./components/*`, `./lib/*`, `./styles/tokens.css`, `./styles/globals.css`를 추가한다. 기존 `./fonts/pretendard.css`는 유지하고, `./theme`과 `./style.css`는 P6에서 제거한다.
- CLI의 `globals.css`는 `@import "tailwindcss"`(preflight 포함)로 시작한다(`theming.mdx`). 같이 쓰는 동안 앱이 이 파일을 import하면 preflight가 Mantine 화면에 걸린다. 그래서 토큰만 담은 `tokens.css`를 따로 두고, 앱이 CLI `globals.css`를 import하지 않는지 검사한다.

## 4. 토큰 대응

P1에서는 **값을 하나도 바꾸지 않고 이름만 대응**시킨다. 기존 hex 값을 그대로 쓴다(shadcn 기본은 OKLCH이지만 hex도 유효하다). 값 변경은 Mantine과 같이 쓰는 동안 `theme.ts`·`style.css`와 새 `globals.css` 양쪽을 한 PR에서 바꿔야 하므로, 소비자 동결(§8)이 끝난 뒤에 한다.

**기존 변수와 이름이 겹친다.** 현행 `style.css`와 shadcn·Tailwind가 같은 이름을 다른 뜻으로 쓴다. 기존 변수를 쓰는 앱 파일(소비자 포함)을 고치지 않도록, 새 쪽이 기존 이름·값에 맞춘다.

| 이름 | 현행 | shadcn·Tailwind | 처리 |
|---|---|---|---|
| `--border` | 색이 아니라 `1px solid var(--color-border)` 묶음 값(`style.css`:37). 앱 코드 40곳이 `border: var(--border)`로 쓴다 | 테두리 **색**, `@theme inline { --color-border: var(--border) }` | 새 `globals.css`에서 `--border`를 정의하지 않는다. `--color-border`를 기존과 같은 `#ECEFED`로 직접 둔다. CLI가 `--border`를 써 넣으면 지우고, 그런 정의를 막는 검사를 P1에 둔다 |
| `--radius-sm` | 8px(`style.css`:34) | `calc(var(--radius) * 0.6)` = 9.6px | `@theme`에서 8px로 고정한다 |
| 반경 단계 | Mantine Card·Paper 16px | `--radius` 16에서 md 12.8px·xl 22.4px 등으로 계산(`theming.mdx`) | 우리 variant에서 Mantine 값으로 고정한다. shadcn 기본 반경에서 생긴 차이는 ①의 허용 사유가 되지 못한다(§7) |
| `--color-primary` | `#00A65A`(브랜드 초록, Mantine 쪽 사용처 다수) | `bg-primary`가 읽는 이름 | 버튼 면을 `#007A43`으로 바꿀 때 같은 이름에 두 값이 생긴다. `@theme inline`으로 유틸리티가 `--primary`를 직접 읽게 하고, Tailwind 출력의 `:root`에 기존 이름이 다른 값으로 나오지 않는지 P1 빌드 결과로 확인한다(출력 방식은 추측, P1에서 확인) |
| `--color-*` (`--color-primary`, `--color-bg` 등) | Mantine 쪽 값 | Tailwind 색 이름 공간 | 같은 이름은 같은 값으로만 정의한다. 값을 바꿀 때는 양쪽을 한 PR에서 바꾼다 |
| 줄 높이 | Mantine 기본 xs 1.4·sm 1.45·md 1.55·lg 1.6·xl 1.65(`@mantine/core` default theme, `theme.ts`는 덮어쓰지 않음) | Tailwind 기본(`text-sm` 1.4286 등) | `--text-*--line-height`를 Mantine 값으로 같이 고정한다 |

| 현행 변수 | shadcn 의미 변수 | Tailwind 예 |
|---|---|---|
| `--color-bg` `#FFFFFF` | `--background` | `bg-background` |
| `--color-text` `#111111` | `--foreground` | `text-foreground` |
| `--color-primary` `#00A65A` | `--primary` (+ `--primary-foreground` `#FFFFFF`) | `bg-primary` |
| (추가) 버튼 면 `#007A43` | P1 뒤 값 변경 PR에서 `--primary`를 `#007A43`으로 바꾸고, `#00A65A`는 `--brand`(머리띠·선택 표시·진행 막대)로 옮긴다 | `bg-primary`, `bg-brand` |
| `--color-primary-dark` `#007A43` | `--brand-ink` (추가) | `text-brand-ink` |
| `--color-primary-surface` `#E9F9EF` | `--brand-surface` (추가) | `bg-brand-surface` |
| `--color-surface-muted` `#F1F3F2` | `--muted` / `--secondary` | `bg-muted` |
| `--color-text-secondary` `#696F6C` | `--muted-foreground` | `text-muted-foreground` |
| `--color-border` `#ECEFED` | `--color-border`를 같은 값으로 직접 정의(`--border`는 쓰지 않음, 위 충돌 표), `--input` | `border-border` |
| `--color-danger` / `-surface` | `--destructive` / `--destructive-surface` (추가) | `text-destructive` |
| `--color-deadline` / `-surface` / `-text` | `--deadline` / `--deadline-surface` / `--deadline-foreground` (추가) | `bg-deadline` |
| `--color-status-*` | `--status-info*`, `--status-warning*` (추가) | `bg-status-warning` |
| 초점 링 | `--ring` = `--color-primary-dark` | `ring-ring` |
| `--radius` 16px | `--radius` 16px | `rounded-lg`(= `--radius`) |
| `--radius-full` | Tailwind `rounded-full` | 버튼·칩·검색창 |
| `--font-family` | `--font-sans` | `font-sans` |
| `--font-brand` | `--font-brand` (추가) | `font-brand` |

**글자 크기 주의**: Tailwind 기본값은 `text-xs` 12px, `text-sm` 14px라 그대로 쓰면 15px 본문 기준보다 작아진다(Mantine 때도 같은 문제를 `fontSizes`로 막았다). `@theme`에서 다음처럼 덮어쓴다.

```css
@theme {
  --text-xs: 13px;   /* 굵은 태그·배지 전용 */
  --text-sm: 15px;   /* 설명·본문 */
  --text-base: 16px;
  --text-lg: 18px;
  --text-xl: 20px;
  --text-2xl: 24px;
}
```

버튼은 shadcn 기본(`rounded-md`)이 아니라 `rounded-full`로 우리 variant에서 고정한다.

## 5. 컴포넌트 대응

| Mantine | 교체 대상 | 메모 |
|---|---|---|
| Stack · Group · Box · Container · SimpleGrid | `div` + Tailwind(`flex flex-col gap-4`, `grid grid-cols-2`) | 가장 많은 수를 차지하지만 기계적으로 바꿀 수 있다 |
| Text · Title | `p`·`h1~h3` + 글자 유틸리티 | 제목 단계(22/18/16)는 `design-standard.md` §3 |
| Paper · Card | `Card` 또는 바탕색 `div` | 테두리를 걷을지는 `design-direction.md` D2 |
| Button · UnstyledButton · ActionIcon | `Button`(variant: default·outline·ghost, size: default·sm·icon) | 완전히 둥글게, 아이콘 버튼은 `aria-label` 필수 |
| TextInput · Textarea · PasswordInput | `Field` + `Input` / `Textarea` / `InputGroup` | 오류 문구는 `FieldError`로 입력칸과 연결 |
| NumberInput | `Input type="number" inputMode="numeric"` 또는 Base UI NumberField | 사용처 1곳 |
| Select | 휴대폰 폼은 `NativeSelect`, 그 외는 `Select` | 휴대폰에서 OS 기본 선택기가 쓰기 쉽다. UI UX Pro Max `shadcn.csv`:21은 native select를 피하라고 하지만 이 결정을 유지한다 |
| Autocomplete | `Combobox` | 사용처 1곳 |
| Checkbox · Radio · Switch | `Checkbox` · `RadioGroup` · `Switch` | 결제 확인 체크박스는 E2E 계약 이름을 유지 |
| Badge | `Badge` + 주문 상태 variant | Badge 한글 잘림 보정은 Mantine 전용이라 사라진다. 교체 뒤 한글 배지를 눈으로 확인한다 |
| Alert | `Alert` | |
| Modal / Drawer | `Dialog` / `Drawer`·`Sheet` | 초점 이동은 컴포넌트에 맡기고 직접 `focus()`를 호출하지 않는다 |
| Loader · Skeleton · Progress | `Spinner` · `Skeleton` · `Progress` | |
| Divider | `Separator` | |
| Anchor | `next/link` + 링크 클래스 | |
| Stepper | 직접 만든다(`ol` + 단계 상태) | shadcn에 없다. consumer 주문 상세 1곳 |
| List | `ul`·`ol` | |
| `@mantine/notifications` | shadcn `toast`(Base UI Toast) | 17개 파일. `notifications.show(...)`를 `toast.add(...)`로 파일마다 바꾼다 |
| `@mantine/hooks` | 직접 작성하거나 React 기본 API | 2개 파일 |
| MantineProvider · ColorSchemeScript | 제거 | 다크 모드(D5, 판매자·어드민·기사 앱. 소비자는 밝은 화면만)는 `dark.css` 미디어 쿼리와 `<html data-theme>`(루트 layout `<head>`의 고정 인라인 스크립트 `COLOR_SCHEME_SCRIPT`, CSP sha256 해시)로 한다. `next-themes`는 넣지 않는다(`design-standard.md` §2.1) |

## 6. 단계

각 단계는 독립적으로 병합할 수 있는 PR(또는 PR 묶음)이다. 앞 단계가 병합된 `main`에서 다음 단계를 시작한다. 2026-10-30 결정(§10 M2·M3)으로 단계마다 증명이 끝나는 대로 병합한다. P1이 병합되면 P2(판매자)와 P3(기사)는 서로 다른 앱이라 브랜치를 나눠 병렬로 진행할 수 있다. P4는 P2a(판매자 연결) 뒤, P5(소비자)는 소비자 동결이 풀린 뒤다.

| 단계 | 내용 | `main` 병합 |
|---|---|---|
| P0 | E2E 선택자 정리 | 완료(#684) |
| P0.5 | 증명 도구(축소) | 완료(#687) |
| P1 | `packages/ui` 기반 | 완료(2026-10-30, #689) |
| P2 | 판매자 앱 연결(P2a) → 판매자 비회차 화면(P2b) | 완료(2026-10-30~31, P2a #693, P2b #695·#699·#710·#712~#718·#721) |
| P3 | 기사 앱 | 완료(2026-10-30, #692) |
| P4 | 판매자 앱 틀·회차·주문·준비·재고·정산 | 완료(2026-10-31, #722·#724·#726~#733·#735~#738·#745·#746) |
| P5 | 소비자 앱 | 완료(2026-11-01~02, #756·#753·#767·#771·#751·#786·#787) |
| P6 | 정리 | Mantine 제거 완료(2026-11-02: 판매자 #747·#754·#761·#775, 소비자 #788, `packages/ui` 정리). preflight 전환은 P6에서 하지 않고 ② 방향 적용으로 넘김(2026-11-02 결정, 아래 P6 기록) |

### P0. 사전 준비 (Mantine 상태에서)
- `.mantine-*` 클래스로 요소를 찾던 E2E를 역할·이름 기반 선택자로 바꾼다. Mantine 클래스 이름은 교체와 함께 사라지기 때문이다.
  - 어드민 모바일 카드 목록(가게·초대 기록·주문)은 `role="list"`/`listitem`을 붙이고, 테스트는 `tests/_helpers/admin-local.ts`의 `rowOrListItem`(표의 행 또는 목록 항목)으로 찾는다.
  - 정산 합계 카드는 `정산 합계` group 안의 카드별 group으로 찾는다.
  - 판매자 주문 탭은 `SegmentedTabs`의 `ariaLabel`("주문 상태") group 안의 버튼 글자로 건수를 확인한다.
  - 공동구매 진행률은 `progressbar` 역할로, 성능 회귀의 Badge 확인은 홈 상품 상태 태그 글자로 찾는다.
- `driver-design-system.spec.ts`의 인증 화면 묶음(`--mantine-color-` 금지, Paper 테두리, 하단 바 `borderTop`)은 `DRIVER_SESSION_COOKIE`가 없으면 건너뛰고(:98) 쿠키 도메인이 운영으로 고정돼 있다(:106). 로컬에서는 실패가 아니라 건너뛰므로 지금은 증거가 되지 못한다. 그중 둘은 인라인 `style`을 읽어 Tailwind 클래스로 바꾸면 깨진다. P3에서 쿠키 도메인을 대상 주소에 맞추고 계산된 스타일 기준으로 바꾼다.
- 상태: 완료(2026-10-30, #684 병합).

### P0.5. 증명 도구 (Mantine 상태, 화면·동작 변화 없음)
검토에서 이 계획이 요구하는 증명을 지금 도구로는 실행할 수 없다고 확인됐다. 첫 회차 전 남은 기간에 맞춰 범위를 줄이고, 교체보다 먼저 만든다. 새 npm 의존성을 넣지 않는다(lockfile이 바뀌면 세 앱이 다시 빌드된다). 바꾸는 경로는 `scripts/`·`.github/`·문서뿐이라 프런트 빌드를 일으키지 않는다.

상태: 구현(2026-10-30). 쓰는 법은 `scripts/visual/README.md`·`apps/e2e/README.md`.

1. **화면 비교를 기계로 판정한다** (`scripts/visual`)
   - **기준 시각**(`clock.mjs`): `start.mjs`가 기준 시각을 정하고(기본 실행한 날의 한국 시간 0시, `--now`로 지정), `shots.mjs`가 브라우저 시계를 그 시각에 고정한다(`page.clock.setFixedTime`, 타이머는 돈다). 서버(next dev)는 실제 시각으로 그리므로 날짜가 같도록 기본값을 "오늘 0시"로 했다. fixture의 다가오는 회차 일정은 기준 시각 기준 상대값이다. 지난 회차·주문 날짜는 절대값 그대로다. CSS 애니메이션은 촬영에서 멈춘다(`animations: 'disabled'`).
   - **정상 촬영 판정**(`soundness.mjs`): fixture 없는 API 경로 0, 콘솔 오류 0, 누를 글자·입력칸 없음 0, 도착 주소 = 의도한 주소일 때만 정상이다. 정상이 아닌 캡처는 비교하지 않고 실패로 본다.
   - **픽셀 비교**(`diff.mjs`·`compare.mjs`·`png.mjs`): node 내장 zlib만으로 PNG를 읽어 픽셀 하나라도 다르면 차이로 본다. 의도한 차이는 허용 목록에 화면·폭·**영역(bbox)과 사유**로만 적을 수 있고, 그 영역 밖 차이는 0이어야 한다. 크기가 달라진 화면은 `"full"`로만 허용한다. 기준 시각·폭 목록이 다른 두 묶음은 비교하지 않는다.
   - **민감도 시험**: `compare.spec.mjs`가 1px 변화를 차이로 잡는지 CI에서 확인한다.
   - **폭**: 390·768·1280(`--viewports`로 고를 수 있다).
   - 하네스는 기본으로 `next dev`로 띄운다. 운영 빌드에서는 로컬 로그인이 꺼진다(`apps/driver/src/auth.ts`:124, seller도 같다). 그래서 `start.mjs --prod`(2026-10-30, P0.5b)가 `next build --webpack && next start`로 띄우고, `shots.mjs`가 실행기의 1회용 `AUTH_SECRET`으로 Auth.js 세션 쿠키를 직접 만들어 로그인한다(앱 코드 변경 없음). 운영 빌드는 API 주소로 HTTPS·비루프백 이름만 받으므로 가짜 API를 `https://127.0.0.2`(1회용 자체 서명 인증서, 브라우저는 그 공개키 지문만 신뢰)에 연다. 셀러 앱은 운영 빌드에서 Firestore 에뮬레이터를 거절하므로 Firestore 구독 화면(판매자 fixture의 `firestore: true`, 2026-12-02 기준 14개)은 `--prod`에서 정상 판정에서 빠지고 dev 촬영으로만 증명한다. 쓰는 법과 한계는 `scripts/visual/README.md` "운영 빌드로 찍기".
   - 판매자·어드민 촬영 목록을 채웠다: `admin/audit`·`hubs/[id]`(상세·수정·픽업)·`hubs/new`·`settings/option-stocks`·`settings/payout-account`·`invite/[token]`(정상·잘못된 링크)·`login/error`, 모달이 열린 상태 3개(주문 배송 보류·강제 취소, 회차 취소). `/admin`은 `/admin/stores`로 넘어가는 주소이고, 후기 관리·입점 문의·고객 반응·가게 소개는 기능 플래그가 꺼져 지금 404라 넣지 않았다(기능을 켠 모양은 `benchmarkScreens`). 기사·소비자 촬영 목록도 채웠다(2026-10-30, P0.5b). 기사는 배송 중 탭·배송 보류 모달·배송 완료 사진 촬영(카메라 권한 없음 포함)·알림(상태 변경 확인 못 함)을 더해 12화면, 소비자는 알림 설정·회원 탈퇴·상품 탭·검색(빈 칸·결과)·공동구매(회차 직배송 가게는 홈으로 이동, `expectPath`)를 더해 22화면이다. 소비자의 기능 플래그 화면(`/guarantee`·`/partner`·`/store/[id]`·`/mypage/wishlist`·`/mypage/purchase-history`)은 지금 404라 넣지 않았다.
2. **로컬 E2E가 실제로 돌았는지 판정한다** (`apps/e2e`)
   - 회차 spec은 이미 `pnpm test:e2e:local`이 루프백 운영 빌드로 돌리고 64건 무건너뜀을 판정한다(`scripts/round-direct-e2e-local.mjs`). 다만 데이터는 원격 스테이징 API이고, E2E Firebase 키(`.env.local-target`)가 있어야 돈다.
   - 회차 밖 spec은 `BASE`를 주지 않으면 운영 주소를 치고(`tests/_helpers/target-url.ts`), 자격 정보가 없거나 데이터에 따라 건너뛴다(`seller-banner.spec.ts`:29는 무조건 건너뜀). 앱 전체 "건너뜀 0"은 spec 작업이 커서 P0.5에서는 하지 않는다.
   - 판매자·어드민 묶음: `node scripts/admin-local-e2e.mjs`가 `admin-local-*`를 dev:local(루프백 고정)에서 재시도 없이 돌리고, 실행 건수 24(spec 6개 × chromium·mobile, 2026-12-06 옵션 재고 spec 추가 전에는 20)·실패 0·재시도 통과 0·건너뜀 0일 때만 통과시킨다. 대상 주소를 밖으로 바꾸면 실행하지 않는다. 다른 묶음은 그 앱 단계 전에 같은 방식으로 만든다. 기준을 맞추려고 판정을 완화하지 않는다(`AGENTS.md` §0-5).
   - 교체 PR은 `main`에서 같은 명령을 먼저 돌린 기준 결과와 비교한다.
3. **동결을 도구로 막는다** (`scripts/release/freeze-guard.mjs`)
   - 상태 파일 `docs/release/ui-migration-freeze.json`에 구간(`open`·`pre-candidate`·`candidate`)과 후보 SHA를 적는다. 구간 전환은 이 파일을 바꾸는 커밋으로 한다. 날짜로 자동 전환하지 않는다(§8은 상태 기준이다).
   - **PR 검사**(`ci.yml`의 `UI 교체 동결` job, `ci-ok`에 포함): 상태 파일을 PR 쪽이 아니라 **base SHA**에서 읽는다(PR이 파일을 같이 고쳐 동결을 풀지 못하게). `pre-candidate`·`candidate`에서는 교체 흔적을 막는다. 교체 전용 경로(`packages/ui/src/{components,styles,lib}/`, `components.json`, 앱 `postcss.config`, `.claude/skills/`)와, 프런트 소스·패키지 매니페스트에 새로 들어온 줄의 교체 흔적(`@greenhub/ui/{components,styles,lib}`, `tailwindcss`, `@base-ui/react`, `tw-animate-css`, `shadcn`)이다. `packages/ui/package.json`은 경로로 막지 않고 이 흔적 줄만 막는다. `candidate`에서는 프런트를 다시 빌드하게 하는 변경(판정은 `scripts/vercel/ignore-build.mjs` 그대로)에 수정·revert 라벨 `freeze-fix`를 요구한다. 라벨은 교체 흔적을 통과시키지 않는다. 라벨 변화에 다시 돌도록 `pull_request`에 `labeled`·`unlabeled`를 넣었다.
   - **배포 검사**(`production-deploy.yml`의 "UI 교체 동결 확인"): 10/24 사고는 병합이 아니라 동결 중 **배포**였다(`docs/archive/memory_archive_20261128.md` 5절 2026-10-24(오후) 기록). `candidate` 구간에는 상태 파일의 후보 SHA이거나 그 뒤의 SHA만, 그 사이에 교체 흔적이 없을 때만 배포한다.
   - 필수 검사에 이미 `ci-ok`가 들어 있고(다른 하나는 `deployment-safety.yml`의 `verify`) branch protection이 strict라, 상태 파일이 바뀐 뒤 열린 PR은 최신 `main`을 반영해 다시 검사받는다. GitHub 설정은 바꾸지 않았다.
- Taste 실행 래퍼는 P0.5에서 빼고 M4(② 단계 시작 때)로 옮긴다.
- 완료 기준: `main`에서 만든 기준 촬영·기준 E2E 결과가 있다. 같은 커밋을 두 번 찍어 비교하면 차이 0이고, 민감도 시험의 1px 변화는 차이로 잡힌다. 경로 검사가 막힌 경로 PR을 실제로 실패시킨다.
- 로컬 증명(2026-10-30, P0.5 브랜치 = 앱 코드는 `main`과 같음):
  - 판매자 촬영 129장(43화면 × 390·768·1280) 전부 정상 촬영 판정 통과.
  - 같은 커밋 두 번 비교: 허용치 0에서 128장 같음·1장 차이(상품 수정 태블릿, 입력칸 둥근 모서리 4px 안티앨리어싱, 채널 차이 1). 허용치 1에서 129장 같음. 그래서 ①의 기계 판정은 `diff.mjs --tolerance 1`로 한다(`scripts/visual/README.md`).
  - 민감도: 실제 캡처 한 장의 1px을 채널 값 1(허용치 0)·2(허용치 1)만큼 바꿨을 때 둘 다 그 위치 1px만 차이로 잡혔다. 그 영역을 허용 목록에 사유와 함께 넣었을 때만 통과했다.
  - 기사·소비자 촬영(P0.5b, 앱 코드는 `main`과 같음): 기사 36장(12화면 × 3폭)·소비자 66장(22화면 × 3폭) 전부 정상 촬영 판정 통과. 같은 커밋 두 번 비교는 첫 측정에서 허용치 0·1 모두 전부 같았지만, 뒤 측정에서 아래 흔들림이 나왔다. 이때 `start.mjs`가 `--now` 없이 앱 이름을 무시하고 늘 판매자로 뜨던 문제를 고쳤다.
  - 운영 빌드 촬영(`--prod`, P0.5b, 앱 코드는 `edb3008`, 같은 커밋 두 번, 아래 흔들림 수정 전): 기사 36장·소비자 66장·판매자 108장(Firestore 화면 21장 제외) 정상 판정 통과. 소비자는 허용치 0에서 65장 같음·1장 차이(장바구니 태블릿), 허용치 1에서 66장 같음. 판매자는 허용치 0에서 106장 같음·2장 차이, 허용치 1에서 108장 같음.
  - 촬영 흔들림과 수정(P0.5b): 같은 커밋인데 일부 화면이 두 가지 렌더로 갈렸다. 기사 주문 상세 배송 중의 빨간 외곽선 `배송 보류` 글자(채널 2), 운영 빌드 기사 알림 태블릿의 버튼 모서리(채널 최대 40)이고, 브라우저 컨텍스트마다 약 5~15%였다. DOM·애니메이션·hover 상태는 같았고 같은 페이지를 연달아 찍으면 늘 같았다. 원인은 Chromium의 부분 래스터(바뀐 영역만 다시 래스터)로, 그리는 이력에 따라 안티앨리어싱이 달라졌다. `shots.mjs`가 `--disable-partial-raster`로 띄우면 20번 중 20번 같고, 결과는 기본 렌더의 다수 쪽과 같다. 허용치는 올리지 않았다(판정 완화 금지, `AGENTS.md` §0-5).
    - "같은 결과가 두 번 나올 때만 채택"하는 안정 촬영도 시험했다. 부분 래스터를 끈 상태에서 기사 72장·소비자 132장·판매자 257장·기사 알림 화면 15번(폭마다 30장)이 모두 첫 두 장에서 같아, 결과를 바꾸지 않고 촬영 시간만 두 배가 됐다. 그래서 넣지 않았다.
    - 수정 뒤 같은 커밋 두 번(dev, 앱 코드 `77db119`, 허용치 0): 기사 36/36·소비자 66/66 같음(세 앱 동시 촬영). 기사 알림 화면은 따로 15번 찍어 세 폭 모두 같았다. 판매자 129장 두 번(단독 촬영)에서 127장 같음. 나머지 2장(회차 상세 진행 중·예정, 데스크톱)은 두 번째 촬영 도중 판매자 `next dev`가 메모리 재시작을 해서, 하나는 연결 오류(정상 판정 실패), 하나는 다시 컴파일하는 동안 로딩 화면으로 찍혔다. 이 두 화면을 다시 찍었더니 세 폭 모두 첫 촬영과 같았다. 그래서 재시작이 걸친 화면과 그 바로 다음 화면은 정상 판정에서 빼도록 했다.
    - `next dev`는 힙 사용량이 상한의 80%를 넘으면 스스로 재시작한다. 재시작 중·직후에 찍힌 화면은 연결 오류나 로딩 화면이 된다(판매자 상품 목록·회차 상세 데스크톱에서 확인). `start.mjs`가 재시작 횟수를 남기고 `shots.mjs`가 그 화면과 바로 다음 화면을 정상 판정에서 뺀다. 그 화면만 다시 찍는다(`scripts/visual/README.md`).
  - 운영 빌드 미증명(dev로만 판정): 판매자 Firestore 구독 화면. 목록의 정본은 판매자 fixture의 `firestore: true`이고, 2026-12-02 기준 14개다(`home`·`prep`·`products`·`sale-round-new`, 회차 상세 상태별 `sale-round-open`·`-scheduled`·`-closed`·`-draft`·`-completed`·`-cancelled`·`-cancel-stuck`·`-draft-saving`, 모달 `modal-round-cancel`·`modal-round-close`). 판매자 앱이 운영 빌드에서 로컬 Firebase 에뮬레이터를 거절하므로(`apps/seller/src/lib/firebase.ts`) `--prod`에서는 데이터 없이 찍히고 정상 판정에서 빠진다. 이 화면들의 교체 PR 판정은 dev 촬영으로만 한다. 판매자 앱 코드를 고쳐 운영 빌드에서도 증명할지는 2026-12-02 사용자 결정으로 하지 않는다. 판매자 화면 교체(P4)가 거의 끝났고, 고치려면 운영에서 에뮬레이터 연결을 막는 보호 코드를 건드려야 하기 때문이다. 이 화면들에서 운영 빌드에서만 생기는 문제가 발견되면 다시 정한다.
  - 판매자·어드민 로컬 E2E: `node scripts/admin-local-e2e.mjs`가 dev:local에서 20/20 통과·건너뜀 0. 대상 주소를 운영으로 바꾸면 실행하지 않았다. P0.5는 앱 코드를 바꾸지 않으므로 이 결과가 `main` 기준 결과다.
  - 동결 검사: 실제 커밋으로 pre-candidate 교체 흔적 차단, 일반 프런트 수정 통과, candidate에서 라벨 없는 프런트 수정 차단·`freeze-fix` 통과, 후보 이전 SHA 배포 차단을 확인했다.

### P1. 기반 (`packages/ui`)
- `packages/ui`에 Tailwind v4와 shadcn(`-b base`) 토큰·컴포넌트를 둔다. 처음 쓸 컴포넌트는 Button·Input·Field(+Label)·Card·Badge·Dialog·Sheet·Toast·Skeleton이다.
- 기존 `style.css`·`theme.ts`의 값은 바꾸지 않는다. 어느 앱에도 아직 연결하지 않는다.
- 검사: 새 CSS에 `--border` 색 정의가 없다. 같이 쓰는 동안 앱이 import할 파일에 `@import "tailwindcss"`(preflight)가 없다. Tailwind 출력의 `:root`에 기존 이름(`--color-*`, `--radius-sm`)이 다른 값으로 나오지 않는다(`scripts/ui/tokens.spec.mjs`).
- 우리 variant를 Mantine과 같은 모양(반경·글자·줄 높이·테두리 색)으로 먼저 만든다. 컴포넌트를 Mantine과 나란히 찍는 대조 화면은 컴포넌트를 실제로 그릴 앱이 연결되는 P2a에서 만든다(P1에는 그릴 앱이 없다).
- 완료 기준: 세 앱 `pnpm build` 통과, 세 앱 화면이 `main`과 같음(lockfile이 바뀌어 세 앱이 다시 빌드된다).

구현(2026-10-30):
- **shadcn CLI 대신 레지스트리 원본**: 이 실행 환경에서 `ui.shadcn.com`에 닿지 않아 `init`·`add`를 쓸 수 없다. shadcn 저장소의 Base UI 원본(`apps/v4/registry/bases/base/ui`, 2026-10-27 커밋 `96da9cc7`)을 구조·`data-slot`·export 그대로 쓰고, 자리표시 클래스(`cn-*`)를 `tokens.css`의 의미 유틸리티로 채웠다. `components.json`은 나중에 CLI를 쓸 수 있게 둔다.
- **의존성**(모두 2주 이상 된 버전): `@base-ui/react` 1.9.0, `class-variance-authority` 0.7.1, `cn` 0.4.0(shadcn 제작, clsx + tailwind-merge 대체), `tw-animate-css` 1.4.0, `lucide-react` ^1.61.0(앱과 같음). 개발용 `tailwindcss`·`@tailwindcss/postcss` 4.3.3. `shadcn` 패키지는 CLI 의존성 33개를 끌고 와 넣지 않고, 그 안의 `dist/tailwind.css`(열림·닫힘 변형, MIT)만 `src/styles/shadcn-tailwind.css`로 옮겼다.
- **기본값(① 외형 유지)**: 버튼 36/18px·완전 둥근 모서리·15px 600, 입력칸 36px·16px 모서리·gray-4 테두리, 카드 16px 모서리·16px 여백·gray-3 테두리, 배지 20px·11px 700 대문자(한글 잘림 보정 없이 `overflow-visible`). 값은 설치된 Mantine 9.7 CSS와 `theme.ts`에서 읽었다.
- **lockfile 부수 변화**: 새 패키지 외에 `jiti` 2.6.1→2.7.0(ESLint·vitest 같은 개발 도구), `workbox-build`(PWA 서비스워커 빌드)의 `@babel/runtime` 7.29.2→7.29.10(이미 있던 버전으로 합쳐짐)이 바뀐다.
- `scripts/check-css-vars.mjs`는 Base UI Toast 런타임 변수(`--toast-*`)와 Tailwind 테마 간격(`--spacing`)을 라이브러리 정의 변수로 넘긴다.
- CI 타입 검사에 `packages/ui`를 더했다.
- 로컬 증명: `packages/ui` 타입 검사 0 오류, Biome 오류 0, `tokens.spec` 5/5, CSS 변수 검사 통과. 세 앱을 CI build job과 같은 가짜 공개 설정으로 `main`과 P1에서 **같은 경로에** 빌드해 정적 산출물을 비교했다. JS·CSS 530개 파일(소비자 182·판매자 209·기사 139)의 내용 해시가 모두 같았다. 다른 것은 빌드마다 바뀌는 서비스워커(`public/sw.js`)뿐이다(같은 코드도 빌드마다 다르다). 앱이 받는 번들이 같으므로 세 앱 화면도 `main`과 같다. 촬영 비교보다 강한 증거라 P1은 이것으로 갈음한다. 다른 경로(worktree)에서 빌드하면 Next가 절대 경로로 모듈 번호를 만들어 해시가 달라지므로 같은 경로에서 비교해야 한다.

### P2. 판매자 앱 (P1 뒤)
- **P2a 연결만** (화면 교체 0)
  - 판매자 앱에 Tailwind를 연결한다. Mantine과 같이 쓰는 동안은 preflight 없이 연결한다.
    ```css
    @layer theme, base, mantine, components, utilities;
    @import "tailwindcss/theme.css" layer(theme);
    @import "tailwindcss/utilities.css" layer(utilities);
    @import "tw-animate-css";
    @import "shadcn/tailwind.css";
    @import "@greenhub/ui/styles/tokens.css";
    /* Mantine CSS는 모두 layer(mantine)으로 import */
    ```
  - 앱 CSS에는 지금 `@layer`가 하나도 없다. Mantine을 layer로 옮기면 layer 밖의 앱 규칙이 판매자 **모든** 화면(회차·주문 포함)에서 Mantine을 이기게 된다. 그래서 연결 PR의 판정 범위는 판매자 전체 화면과 모달이 열린 상태다.
  - `layout.tsx`가 JS로 import하는 `@mantine/notifications/styles.css`도 `globals.css`의 `layer(mantine)`으로 옮긴다. Mantine import가 모두 layer 안에 있는지 검사한다.
  - preflight 없이 남는 빈틈: 테두리 기본 색(`* { border-color }` 기본 규칙이 없으면 `currentColor`)과 button·input의 브라우저 기본 스타일. 초기화는 새 컴포넌트에만 걸리도록 범위를 좁힌다(예: `[data-slot]`, 추측). `postcss-preset-mantine`과 `@tailwindcss/postcss`의 순서도 이 PR에서 정한다.
  - 완료 기준: 판매자 전체 화면(로그인 화면은 운영 빌드 방법이 정해졌으면 운영 빌드로) 차이 0, 판매자·어드민 로컬 E2E 기준과 같음.
  - 구현(2026-10-31):
    - `globals.css`: 위 layer 순서. `tailwindcss/theme.css`·`utilities.css`, `tw-animate-css`, `@greenhub/ui/styles/shadcn-tailwind.css`·`tokens.css`를 import하고, Mantine CSS 전부(`layout.tsx`에서 옮긴 `@mantine/notifications/styles.css` 포함)와 `@greenhub/ui/style.css`를 예전 순서 그대로 `layer(mantine)`에 넣었다. `@source "../../../../packages/ui/src"`. 계약은 `src/app/globals-css.test.ts`가 검사한다.
    - preflight 빈틈: `@layer base`에서 `[data-slot]`(새 컴포넌트)에만 `box-sizing`·`margin`·`padding`·`border: 0 solid`, `button[data-slot]`·`input[data-slot]` 등에만 글꼴·색·배경·`appearance` 초기화. Mantine 요소에는 `data-slot`이 없다.
    - postcss 순서: `@tailwindcss/postcss`(`optimize: false`) → `postcss-preset-mantine` → `postcss-simple-vars`. Tailwind가 `@import`를 먼저 펼쳐야 Mantine 프리셋이 예전처럼 Mantine CSS 전체에 적용된다. `optimize`를 끈 것은 운영 빌드에서 Tailwind의 lightningcss가 펼친 Mantine CSS를 다시 쓰지 않게 하려는 것이다(압축은 예전처럼 Next). Tailwind 출력의 중첩 규칙은 Mantine 프리셋(postcss-nested)이 펼친다.
    - 대조 화면: 판매자 `/dev/ui-compare`(`?open=modal|dialog|drawer|sheet`). 운영 차단은 `src/lib/local-preview.ts`의 `GREENHUB_LOCAL_RUNTIME === 'true' && NODE_ENV !== 'production'`(로컬 로그인과 같은 조건)이 아니면 `notFound()`이고 `force-dynamic`이다. 운영 빌드는 `NODE_ENV`가 production으로 고정되므로 값을 넣어도 열리지 않는다(`local-preview.test.ts`). 하네스 `--set compare`와 `scripts/visual/compare-cells.mjs`로 판정한다(`scripts/visual/README.md`).
    - 대조 결과로 고친 `packages/ui` 값(① 외형 유지, Mantine 계산값): Button(줄 높이 1, 크기별 글자 xs·sm 13·md 16·lg 18, 모서리 32px·`overflow: hidden`, light·subtle brand-1·brand-9, secondary·ghost gray-1·gray-9, destructive red-6, 비활성 gray-2 면·gray-5 글자, 초점 주색 2px 외곽선, 테두리 밑까지 면), Badge(light·secondary·destructive 색, 모서리 1000px), Input(글자 검정, 자리표시 gray-5, 비활성·오류 색), Field(Mantine InputWrapper 흐름: 라벨 줄 높이 1.55·600, 설명·오류 13px·1.2·5px 간격, 세로 Field는 block), Card(글자 검정, 제목 줄 높이 1.55), Dialog·Sheet(Mantine Modal·Drawer 구조: 머리 60px·본문 `DialogBody`·`SheetBody` 추가, CloseButton 28px와 Mantine X 모양 `close-button.tsx`, 그림자 xl, Dialog 가운데 정렬은 flex, 폭 440px·90vw). 사용처가 아직 없어 앱 화면에는 영향이 없다.
    - 남은 대조 차이: 짝 30행은 390·768·1280에서 위치·계산된 스타일·픽셀(허용치 1)이 모두 같다. 열린 상태는 Modal↔Dialog가 768·1280에서 0, 390에서 닫기 버튼 초점 외곽선 66픽셀(2배율), Drawer↔Sheet가 390에서 0, 768·1280에서 모서리·초점 외곽선 59픽셀이다. 값(위치·크기·색·모서리)은 같고 안티앨리어싱만 다르다. 판매자 화면은 Sheet를 쓰지 않고, Dialog는 `ConfirmModal`을 바꿀 때 그 화면 촬영으로 다시 판정한다.
    - 같은 Mantine 요소도 가로 위치가 다른 칸에 그리면 모서리 안티앨리어싱이 달라진다(Mantine 버튼을 복제해 오른쪽 칸에 놓아도 15픽셀). 그래서 `compare-cells.mjs`는 같은 자리에서 비교한다.
  - 로컬 증명(2026-10-31, dev 하네스·기준 시각 2026-10-31T00:00+09:00):
    - 판매자 촬영 129장(43화면 × 390·768·1280, 모달 열린 상태 3개 포함) 모두 정상 촬영 판정 통과, `diff.mjs --tolerance 1` 129장 같음(허용치 0으로도 129장 같음). 로그인 화면은 dev 촬영이다(운영 빌드 로그인 촬영은 아직 없음, 운영 빌드 미증명).
    - 운영 빌드 대신 확인한 것: `main`과 P2a를 같은 경로에서 CI build 설정으로 빌드했다. consumer(91개)·driver(48개) 정적 JS·CSS는 내용 해시가 모두 같다(빌드 ID 폴더 이름만 다름). seller 운영 CSS는 `main`의 규칙 691개가 모두 그대로(`layer(mantine)` 또는 layer 밖) 들어 있고, 더해진 것은 토큰 `:root`, Drawer(대조 화면용), Tailwind·tw-animate 규칙과 keyframes뿐이다.
    - 번들: seller CSS 4개 파일 174,094B(gzip 합 32,720B) → 1개 파일 213,050B(41,228B). JS 합 2,730,051B → 2,911,180B(gzip 899,067B → 960,489B). Base UI 청크는 `/dev/ui-compare`만 참조한다(`page_client-reference-manifest`).
    - 판매자·어드민 로컬 E2E(`node scripts/admin-local-e2e.mjs`, dev:local) 20/20·건너뜀 0(`main` 기준 P0.5와 같음). 판매자 단위 테스트 871개 통과, `packages/ui`·seller 타입 검사, Biome, CSS 변수 검사, `tokens.spec` 5/5, scripts spec 통과.
- **P2b 회차 운영과 무관한 화면**: 설정 → 상품(옵션 재고 제외) → 어드민. 어드민에는 기사 승인(`admin/drivers`)·환불(`admin/orders`의 환불 모달)이 있으므로, 다음 회차가 잡혀 있으면 이 둘은 회차 운영 화면과 같이 다룬다(P4 규칙).
- 1단계(외형 유지, §7)만 한다.
- 설정 묶음 구현(2026-10-31, P2a 위에 쌓음): `settings`(첫 화면)·`settings/payout-account`·`settings/delivery`·`settings/daily-caps`의 `@mantine/core`를 걷었다. `settings/option-stocks`(옵션 재고)와 기능 플래그가 꺼진 `settings/store-profile`은 뒤로 미룬다.
  - Mantine Text·Paper·UnstyledButton·Container·Group·Stack·SimpleGrid·Title은 같은 값의 요소+Tailwind로(예: Text = `p` + `m-0 p-0 text-base`, Paper = `rounded-[16px] bg-white` + Mantine 그림자). Mantine 그림자 xs·sm은 판매자 `globals.css`의 `@theme`(`shadow-mantine-xs`·`shadow-mantine-sm`)에 두었다.
  - `packages/ui` 추가: `Switch`(Mantine Switch sm), `Autocomplete`(Base UI Autocomplete, 입력칸은 `Input`과 같은 클래스 `inputClassName`), Button `outline-gray` 변형(Mantine outline gray). 대조 화면에 Switch·ActionIcon 28px·outline gray 행을 더해 같음을 확인했다.
  - Button은 클래스 없는 svg를 16px로 줄이므로 아이콘 버튼의 svg에는 크기 클래스(`size-5`)를 준다.
  - `@mantine/notifications`(저장 알림)는 앱 전체 공급자를 바꾸는 일이라 이 묶음에서 남겼다. Mantine Button `loading`은 `disabled`·`aria-busy`로 바꿨다(저장 중 회전 표시 없음).
  - 로컬 증명: 판매자 촬영 129장 `main`과 같음(`--tolerance 1`, 바꾼 4화면 12장 포함), 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 판매자 단위 테스트 871개 통과. 배송 슬롯 편집 패널(날짜를 누른 뒤)은 촬영 목록에 없어 대조 화면의 `outline-gray` 행으로만 확인했다.
- 상품 목록 구현(2026-10-31): `products`(목록)의 `@mantine/core`를 걷었다. 공용 틀(`PageHeader`·`SegmentedTabs`·`ConfirmModal`·`StateViews`)은 여러 묶음이 쓰므로 P4(앱 틀)에서 바꾼다. 상품 등록·수정 폼은 다음 PR이다.
  - `packages/ui` 추가: `Alert`(Mantine Alert light, 빨강·노랑·기본), Button 변형 `light-destructive`·`subtle-destructive`·`light-warning`, 아이콘 여백(svg에 `data-icon="inline-start"`·`"inline-end"`면 그쪽 여백이 Mantine left·rightSection처럼 좌우 여백 ÷ 1.5), 링크로 그릴 때 밑줄 없음(`no-underline`). 링크 버튼은 `render={<Link />}`·`nativeButton={false}`.
  - 로컬 증명: 판매자 129장 `main`과 같음(`--tolerance 1`), 대조 화면 행 모두 같음(Alert·링크 버튼·왼쪽 아이콘 포함), 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 871개. Alert(조회 실패·오래된 목록)와 빈 목록은 촬영 목록에 없어 대조 화면으로만 확인했다.
- 상품 등록·수정 폼 1(2026-10-31): 폼 틀(`ProductForm`·`StepIndicator`·`FormPrimitives`)과 1~3단계(`Step1Basic`·`ImageUpload`·`VarietySelector`·`TouchSelector`·`SellerNoteInput`), 수정 화면의 "찾을 수 없음"에서 `@mantine/core`를 걷었다. 4·5단계(`AIPreviewPanel`·`Step5Pricing`·`GroupConfigSection`·`ProductExtrasSection`)는 다음 PR이다.
  - `packages/ui` 추가: `Input` 크기 `xs`·`md`와 왼쪽·오른쪽 칸(Mantine left·rightSection), `Select`(Base UI Select. 닫힌 칸은 Mantine처럼 읽기 전용 input이라 글자 위치가 입력칸과 같다. 묶음·지우기·체크), `Textarea`(autosize·minRows는 react-textarea-autosize 계산, 폭이 바뀌면 다시 잼), `Loader`(oval), Badge `outline-gray`, `ButtonLabel`(Mantine Button inner·label 구조: 긴 내용을 왼쪽부터 그리고 오른쪽을 자른다. 출하 형태 두 줄 버튼이 이렇게 잘린다).
  - 촬영 목록에 상품 수정 2~5단계(`product-edit-step2~5`, "다음"을 n-1번), 예전 방식 가게의 공동구매 설정(`product-edit-step5-group`, scenario `legacy-store`), 4단계 다시 생성 확인 모달(`modal-product-regenerate`)을 더했다(판매자 49화면 147장). 기준 촬영도 `main` 코드에 같은 fixture를 넣고 찍었다.
  - 대조 화면: 상품 폼 입력 부품 행(입력칸 md·xl, Select 자리표시·값, Textarea, autosize, Loader, Badge 버튼, 두 줄·잘리는 버튼)과 Select 열린 목록(`?open=select|uiselect`, 하네스가 입력칸을 실제로 누름). 행은 390·768·1280에서 모두 같다. 열린 목록은 768·1280에서 0, 390에서 체크 아이콘 안티앨리어싱 19픽셀(채널 차이 4 이하)이다.
- 상품 등록·수정 폼 2(2026-10-31): 4·5단계(`AIPreviewPanel`·`Step5Pricing`·`GroupConfigSection`·`ProductExtrasSection`)의 `@mantine/core`를 걷었다. 상품 폼에 Mantine이 남지 않는다.
  - `packages/ui` 추가: `NumberInput`(천 단위 구분·범위는 칸을 떠날 때 맞춤), `Checkbox`(Mantine처럼 모양을 지운 checkbox input + 체크 svg, 모서리 radius sm 4px), `Chip`(숨은 input + label, text-box-trim, 마우스 올림 색), `NativeSelect`(label을 주면 라벨 → 칸, 줄 높이 = 높이 - 2px), Button `outline-warning`·`outline-green`·`light-green`. `Textarea` autosize는 화면이 살아나기 전에도 minRows 높이다(rows). 다시 생성 확인 모달은 `Dialog`(Mantine Modal xs = 320px)다.
  - 버튼 글자가 칸의 소수점 위치에 따라 1열 어긋나는 곳(묶음 삭제·+ 선택지·+ 옵션 묶음 추가)은 `ButtonLabel`로 맞췄다. select 글자도 줄 높이를 Mantine과 같게 해야 세로 1px 어긋남이 없다.
  - 로컬 증명(#694 하네스, 판매자 단독, 기준 `main` 4e8ae8c, 기준 시각 2026-10-31T00:00+09:00): 판매자 153장 정상 촬영 153, `diff.mjs --tolerance 1` 153장 같음(다시 생성 확인 모달 포함). e93322d 기준에서는 이 모달 3장만 가장자리 안티앨리어싱이 달랐는데(390 65픽셀·768/1280 각 3픽셀), #712의 `Dialog` 본문 상자 `will-change: opacity`가 들어온 뒤 0이 됐다. 기능 플래그 켠 5단계 6장 같음, 대조 행 390·768·1280 모두 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 875개.
  - 기능 플래그 뒤 `ProductExtrasSection`은 하네스를 `NEXT_PUBLIC_GREENHUB_FEATURES=size-info,care-guide,option-sheet,quality-guarantee,plant-search`로 띄워 기준·비교 모두 `product-edit-step5`·`product-edit-step5-group` 6장을 찍어 같음을 확인했다. "다음"을 누른 마우스가 5단계의 칩 위에 남아 Mantine hover 색이 찍히므로 Chip hover도 같아야 한다.
- 어드민 기사 승인 구현(2026-10-31): `admin/drivers`(목록·탭·배지·배송 중 안내창)와 공용 `ConfirmModal`·`SuspendReasonMessage`의 `@mantine/core`를 걷었다.
  - `ConfirmModal`은 `Dialog`로 그린다. Mantine `confirmColor`(brand·red·gray·green)는 같은 색의 Button으로 옮긴다. 이 컴포넌트를 쓰는 화면(회차 취소·주문·정산·소비자·어드민 여러 곳)의 확인창이 함께 바뀐다.
  - `Dialog` 본문 상자에 `will-change: opacity`를 준다(Mantine은 열림 전환 때문에 본문을 따로 합성해 그린다. 없으면 확인창 안 버튼 둥근 모서리의 안티앨리어싱이 세 폭 모두 달랐다). 닫기 버튼을 본문보다 앞(DOM 순서)에 두어 Mantine처럼 첫 초점이 닫기 버튼에 간다(확인 버튼이 첫 초점이면 Enter 한 번에 승인·정지된다). 닫기 버튼을 머리 안으로 옮기는 처리는 #694 하네스(`--disable-partial-raster`)로 다시 재 보니 필요 없어 넣지 않았다.
  - `Button`: 글자를 Mantine 글자 칸과 같은 `span`으로 감싼다(`text-box-trim: trim-both`·`text-box-edge: cap alphabetic`, 글자를 대문자 높이 기준으로 가운데에 둔다). 없으면 글자 가장자리 픽셀이 Mantine과 달랐다.
  - 촬영 목록에 기사 승인·정지 확인창(`modal-driver-approve`·`modal-driver-suspend`)을 더했다. 기준은 같은 fixture로 `main`을 찍었다.
- 어드민 배너·감사 기록 구현(2026-10-31): `admin/banner`(이미지·텍스트·버튼 섹션)와 `admin/audit`의 `@mantine/core`를 걷었다.
  - 배너 활성화 `Switch`는 Mantine 라벨 배치(트랙 뒤 12px, 15px·줄 높이 20px)로 그린다. 버튼 섹션 `Group grow`는 칸마다 flex-grow 1·최대 폭 50% - 8px다.
  - 감사 기록 배지는 Mantine Badge처럼 `overflow: hidden`인 grid라 휴대폰 폭에서 줄어들고, 글자 칸은 `style.css` 보정(`overflow: visible`)처럼 좌우 여백으로 넘쳐 보인다(ui Badge 기본 `shrink-0`이면 휴대폰 1장이 달랐다).
- 어드민 판매자·소비자 구현(2026-10-31): `admin/stores`(목록·필터·수수료율 입력)와 `admin/users`의 `@mantine/core`를 걷었다.
  - 카드·표 전환은 Mantine `hiddenFrom`·`visibleFrom="sm"`과 같은 48em 경계(`min-[48em]:hidden!`·`max-[47.99375em]:hidden!`)다. 필터 줄의 `Field`는 기본 `w-full`이라 `w-auto`로 Mantine 입력 상자처럼 둔다(없으면 태블릿·PC에서 칸이 줄마다 떨어졌다).
  - 수수료율 입력은 `Input` xs + 오른쪽 17px 칸(Mantine NumberInput `--ni-right-section-width-xs`)이다. 소수 둘째 자리·100 초과 거부·방향키 0.5는 Mantine NumberInput과 같게 받는다. 새로고침(Mantine light gray `loading`)은 `admin/_components/RefreshButton`.
  - `packages/ui` 추가: Button `outline-destructive`(Mantine outline red). 촬영 목록에 판매자 전체·검색 결과 없음·수수료율 입력·소비자 정지 확인창을 더했다.
- 어드민 환불 확인창 구현(2026-10-31): `admin/orders`의 `RefundConfirmModal`(강제환불)·`PostDeliveryRefundModal`(배송 후 환불)의 `@mantine/core`를 걷었다. 주문 표·필터(검색 Select)·알림은 다음 PR이다.
  - `Dialog`: 안쪽 `data-autofocus` 요소가 열릴 때 첫 초점이다(Mantine Modal 약속). #712 뒤 `ConfirmModal`이 `Dialog`가 되면서 두 확인창의 사유·메모 입력칸 첫 초점이 닫기 버튼으로 바뀌었던 것을 되돌린다.
  - `Textarea` autosize: Mantine Autosize와 같이 숨긴 textarea의 정수 `scrollHeight`로 글 높이·한 줄 높이를 잰다(자리표시가 있으면 빈 칸도 자리표시로 잰다). 줄 높이 계산값(15px × 1.55 = 23.25)을 곱하면 Mantine(한 줄 23)보다 0.5px 커져 확인창 전체가 반 픽셀 움직였다.
  - 배송 후 환불 사유 라디오는 Mantine Radio(sm) 계산값으로 화면 안에 그린다(기사 앱 `RadioGroupField`와 같은 값).
  - 촬영 목록에 `modal-admin-refund`·`modal-admin-post-delivery-refund`·`modal-admin-post-delivery-refund-filled`(사유·메모 입력)를, 어드민 주문 fixture에 회차 배송 완료 주문(`R-DELIVERED`)을 더했다. 기준은 Mantine 확인창이 남은 `main` e93322d(#712 전)에 같은 fixture를 넣고 찍었다(#712는 그 커밋과 판매자 153장이 같음을 증명했다).
- 어드민 초대·숨긴 후기·입점 문의 구현(2026-10-31): `admin/invite`(발급·내역·직접 복사 창)·`admin/reviews`·`admin/partner-inquiries`의 `@mantine/core`를 걷었다. 직접 복사 창·숨김 해제 창의 `data-autofocus` 첫 초점은 #714 `Dialog` 약속을 쓴다.
  - `packages/ui` 추가(새 파일·새 변형): `LoadingButton`(Mantine Button `loading`: 변형 색 위 흰 15% 막, 글자 칸 opacity 0·translateY(100%), 가운데 Loader 높이 ÷ 1.8), Button 크기 `compact-xs`·`compact-sm`·변형 `plain`(Mantine `default`), Badge `light-orange`·`light-green`.
  - 받는 사람 이메일 필수 표시(*)는 Mantine 라벨처럼 글자 바로 뒤 공백 + red-6 별표다. 판매자 앱은 Mantine `Anchor.css`를 넣지 않아 입점 문의 연락처 링크가 브라우저 기본 링크색이고, 그대로 둔다.
  - Text 기본 클래스에 `font-normal`을 두면 Tailwind 순서상 `font-bold`를 이긴다(`font-semibold`는 이긴다). 굵은 글자를 함께 쓰는 곳에서는 넣지 않는다.
  - 촬영 목록: 초대 취소 확인창·링크 복사됨(헤드리스에서도 복사가 성공해 직접 복사 창은 열리지 않는다), 취소된 초대·받는 사람 지정 초대 fixture. 기능 플래그 화면은 benchmarkScreens에 숨긴 후기·숨김 해제 확인창·입점 문의 삭제 확인창과 연락 전·이메일 입점 문의를 더했다(`NEXT_PUBLIC_GREENHUB_FEATURES=reviews,partner-inquiry`로 띄워 찍는다).
- 어드민 주문 구현(2026-10-31): `admin/orders`의 목록(카드·표·배지·강제환불·배송 후 환불 버튼)·필터·머리 글자에서 `@mantine/core`를 걷었다. `@mantine/notifications`와 공용 `LoadMoreFooter`(기사 탭과 같이 씀)는 남았다. 환불 확인창은 #714에서 바꿨다.
  - `packages/ui` 추가: `SearchableSelect`(Base UI Combobox. Mantine Select searchable과 같은 동작: 고른 이름이면 전체 목록, 글자로 거름, 맞는 항목 없음 글자, 닫히면 고른 이름으로 되돌림, 고른 항목 다시 누르면 고름 풀기, clearable), Badge `outline-warning`·`outline-destructive`, Button `outline-destructive`, `Select`의 `itemClassName`·`inlinePopup`(기본값은 그대로).
  - 열린 목록이 Mantine과 같으려면 셋이 필요했다. 항목 줄 높이는 Mantine처럼 본문 1.55(기존 `Select`는 `text-sm`의 1.45라 항목이 1px 낮다), 목록을 body가 아니라 칸 상자 안에 top·left로 둔다(Base UI가 body 위치를 정수 픽셀로 반올림해 칸이 소수점 위치면 글자가 1px 어긋난다), Base UI가 위치 상자에 붙이는 `will-change: transform`을 끈다(따로 합성되면 2배 화면에서 글자가 1px 어긋난다).
  - 촬영 목록에 주문 필터 화면 5개(가게 목록 열림·검색·맞는 가게 없음·상태 목록 열림·고른 상태의 주문 없음)를 더하고, 어드민 주문 fixture에 배송 완료 회차·요청사항·환불 진행 중·실패 주문을 넣었다. 정산 PR과 같은 fixture로 찍었다.
  - 로컬 증명(#694 하네스, 판매자 단독, 기준 `main` 94211c2 + 같은 fixture, 기준 시각 2026-10-31T00:00+09:00): 판매자 189장 정상 촬영 189, `diff.mjs --tolerance 1` 189장 같음(허용 목록 없음), 대조 행 390·768·1280 모두 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 879개. 운영 빌드는 증명하지 않았다.
- 판매자 단위 테스트 중 Mantine 컴포넌트 자체에 묶인 것(`SegmentedTabs.test.tsx`의 `Group` 탐색, `ReviewCard.test.tsx`)은 그 화면을 바꿀 때 같이 고친다.
- 어드민 정산 구현(2026-10-31): `admin/settlements`의 목록(카드·표·상태·회수 필요·지급 보류 배지·지급처리)·가게 검색 필터·합계 카드·더 보기·머리 글자·조회 실패 상자에서 `@mantine/core`를 걷었다. 공용 `SegmentedTabs`·`ConfirmModal`과 `@mantine/notifications`는 남았다.
  - 가게 검색은 주문 PR의 `SearchableSelect`(clearable)를 쓴다. `packages/ui` 추가: Badge `destructive-filled`(filled red)·`light-orange`.
  - 더 보기 불러오는 중은 Mantine Button loading처럼 면색을 두고 글자를 숨기며, 흐린 흰 덮개(`::before` 15%·blur 12px)와 따로 합성되는 원(`will-change: transform`)이 있어야 같다.
  - 합계 카드의 role group은 로컬 E2E가 이름으로 찾으므로 그대로 두고 biome `useSemanticElements`만 사유와 함께 끈다.
  - 촬영 목록에 정산 필터 화면 4개(가게 목록 열림·맞는 가게 없음·가게 고름·더 보기 불러오는 중)를 더하고, 정산 fixture에 상태별·회수 필요·지급 보류 데이터와 다음 쪽(늦게 답함)을 넣었다. 주문 PR과 같은 fixture로 찍었다.
  - 로컬 증명(#694 하네스, 판매자 단독, 기준 `main` 94211c2 + 같은 fixture, 기준 시각 2026-10-31T00:00+09:00): 판매자 189장 정상 촬영 189, `diff.mjs --tolerance 1` 189장 같음(허용 목록 없음, 더 보기 불러오는 중 포함), 대조 행 390·768·1280 모두 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 879개. 운영 빌드는 증명하지 않았다.
- Select 열린 목록 바로잡기(2026-10-31): 어드민 주문 작업에서 찾은 기존 `Select` 열린 목록의 1px 차이를 기본값에서 고쳤다. 항목 줄 높이를 Mantine 본문 1.55로 두고(`text-sm`의 1.45라 항목이 1px 낮았다), `Select`·`SearchableSelect` 목록을 Mantine처럼 body에 두되 입력칸 아래 8px을 문서 좌표 top·left로 준다(`packages/ui/src/lib/use-document-anchor.ts`). Base UI Positioner는 위치를 transform으로 주며 정수 픽셀로 반올림하고 `will-change: transform`을 붙여, 칸이 소수점 위치면 글자가 1px 어긋났다. 칸 안에 두던 `inlinePopup`은 조상 overflow에 잘릴 수 있어 걷었다.
  - 촬영 목록에 상품 등록 품종 Select 목록 열림·고른 뒤 열림(`product-new-variety-open`·`product-new-variety-picked-open`)을 더했다. 이 두 화면과 주문 상태 목록 열림은 Mantine 시절 `main`(b697d67, #710 직전)에 지금 하네스를 얹어 찍은 기준과 같다.
  - 로컬 증명(기준 시각 2026-10-31T00:00+09:00): Mantine 시절 기준과 9장 같음(지금 `main` be10e7c는 품종 목록 6장이 달랐다). 판매자 195장 정상 촬영 195, 기준 `main` be10e7c + 같은 fixture와 `diff.mjs --tolerance 1` 189장 같음·품종 목록 6장만 다름(위의 바로잡음, 허용 목록 없음). 대조 화면의 Mantine·`@greenhub/ui` Select 열린 목록 캡처는 세 폭 모두 0픽셀 차이(전에는 390에서 19픽셀), 대조 행 세 폭 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 879개. 운영 빌드는 증명하지 않았다.

### P3. 기사 앱 (12개 파일)
- 기사 앱을 연결하고 1단계만 한다(`design-direction.md` D4 미확정). 연결 방식은 P2a와 같다.
- `driver-design-system.spec.ts`의 인증 화면 묶음을 로컬에서도 돌게 고친다(P0 참고).
- 병합 전에 실제 휴대폰에서 기사 계정으로 확인한다(도착 사진·완료 처리·서비스워커). 휴대폰은 클라우드 컨테이너의 `next start`에 붙을 수 없고, 운영 빌드에서는 로컬 로그인이 꺼진다. 확인 방법(Preview 테스트 로그인 등)은 이 단계 시작 때 정한다.

구현(2026-10-31, 브랜치 `claude/ui-p3-driver`):
- **연결 → 교체 → Mantine 제거**를 한 갈래에서 했다. 먼저 P2a와 같은 방식(layer 순서 `theme, base, mantine, components, utilities`, Mantine CSS 전부 `layer(mantine)`, `tw-animate-css`·`shadcn-tailwind.css`·`tokens.css`, `@source` packages/ui)으로 연결한 커밋을 두고, 그 뒤 12개 파일을 모두 바꿔 기사 앱의 `@mantine/*` 3개·`postcss-preset-mantine`·`postcss-simple-vars`·`MantineProvider`·`ColorSchemeScript`·`Notifications`·`next.config.ts`의 Mantine 최적화 설정을 걷어냈다(P6의 기사 앱 몫). 앱 CSS는 `@layer theme, base, components, utilities;`이고, Mantine이 깔던 기본 규칙(상자 크기, 본문 글꼴 16px·줄 높이 1.55·검정, 입력·버튼 글꼴 상속, 글꼴 다듬기)만 base layer에 옮겼다. preflight 전환은 P6에서 세 앱을 같이 한다.
- **부품**: `packages/ui`의 Button·Badge·Card·Input·Label·Dialog와 Toast(`toast.add`·`ToastProvider`)를 쓴다. ① 외형 값(Mantine 크기·색·글자 칸 자르기 `text-box-trim`, 입력칸·라디오·체크박스·금액 입력, Mantine 모양의 알림)은 `apps/driver/src/components`(`app-button`·`fields`·`look`·`spinner`·`app-toaster`)에 둔다. Badge 색은 P2(#693)가 `packages/ui` variant를 Mantine 값으로 고친 뒤 그 variant(`light`·`destructive`·`warning`·`secondary`)를 쓰고, `packages/ui`에 없는 Mantine dark 색만 기사 쪽에 남겼다. 배송 보류 모달은 `packages/ui` Dialog의 머리·닫기 버튼·본문(`DialogHeader`·`closeButtonClassName`·`DialogBody`)을 쓴다. 하단 탭 위를 덮는 z 200 때문에 `DialogContent`는 쓰지 못하고, 닫기 버튼에는 preflight 없는 앱이라 버튼 기본 테두리·여백 지우기를 더했다.
- **알림**: `@mantine/notifications` 7곳(상세 화면 상태 명령의 불확실·미반영·목록 이탈·확인 안내)을 `toast.add({ description, type })`로 바꿨다. 노랑(경고)은 `type: 'warning'`이다. 알림 모양·위치(오른쪽 아래, 폭 440px까지)·4초 닫힘·오래된 알림이 위·들어오고 나가는 전환은 Mantine과 같게 그리며, 그리는 부품은 Base UI Toast(`@base-ui/react` 1.9.0, `packages/ui`와 같은 설치본)다.
- **단위 테스트**: 소스 문자열에 Mantine 이름을 묶은 단언 4곳(`<Button` 나눔, `notifications.show`, `<Title order={1}>`, `component="a"`)을 같은 뜻의 새 이름(`<AppButton`, `toast.add`, `<h1>`, `href={...}`)으로 바꿨다. 판정 내용은 그대로다.
- **E2E**: `driver-design-system.spec.ts` 인증 묶음은 `DRIVER_SESSION_COOKIE`를 대상 주소 도메인에 넣고, 쿠키가 없고 대상이 루프백이면 로컬 파일럿 로그인으로 연다(로그인이 안 되면 실패). 인라인 `style` 단언 3개(카카오 버튼 색, 로그인 카드 테두리, 하단 탭 윗선)는 계산된 스타일로 바꿨다. 하단 탭과 겹치는 `text=내 정보`는 제목 역할로 찾는다.
- **로컬 증명**(KST 2026-10-31, 기준 시각 `2026-10-31T00:00+09:00`, 하네스 `TZ=Asia/Seoul`):
  - 촬영 36장(12화면 × 390·768·1280, #694 병합 뒤 `main` 하네스 `e9bdbf1`, `--disable-partial-raster`): `main`(e9bdbf1)과 이 브랜치(a933144)를 각각 두 번 찍어 `diff.mjs --tolerance 1`, 허용 목록 없음.
    - `main`↔이 브랜치: 두 쌍 모두 36장 같음(허용치 0에서도 같음). `main`↔`main`, 브랜치↔브랜치도 36장 같음.
    - #694 전에는 알림 화면 3장이 촬영마다 흔들렸다(`main`끼리도 3번 중 1번). 원인은 Chromium 부분 래스터였고 #694 하네스에서 사라졌다.
  - 누르기·입력·업로드·완료 처리: 하네스(가짜 API)에서 Playwright로 8개 흐름(로그인, 배송판 탭, 카드→상세, 수거 완료, 배송 보류 입력·저장, 보류 닫기, 사진 선택·등록, 로그아웃)을 `main`과 이 브랜치에서 같은 스크립트로 돌려, 화면 반응과 가짜 API가 받은 쓰기 요청 본문이 8개 모두 같았다. 실제 API 완료 처리·업로드 ACK, `getUserMedia` 촬영, 카메라 앱, 서비스워커, 카카오·Firebase 로그인은 덮지 못했고 실기기 2단계에서 확인한다.
  - 단위: 기사 vitest 34·node:test 305+4 통과. 기사 운영 빌드 통과. CI 검사 로컬 재현(타입 6곳, Biome, CSS 변수, 스크립트 spec 1394, E2E 헬퍼 38) 통과.
  - E2E `driver-design-system`(하네스 `DRIVER_BASE=http://127.0.0.1:3203`, 재시도 0): 이 브랜치 24 통과·2 실패·건너뜀 0. `main`의 원래 spec은 14 통과·2 실패·10 건너뜀, 고친 spec을 `main`에 돌리면 20 통과·6 실패다. 남은 2 실패(로그인 카드 테두리·그림자 없음 단언)는 `main`에서도 실패한다. 로그인 카드는 Mantine `shadow="sm"`·테두리 없음이라 `design-standard.md`(그림자는 담기 버튼에만)와 어긋난 실제 구현 차이다. ①에서는 고치지 않는다.
  - E2E `driver-direct-delivery`(회차 spec)는 이 컨테이너에 `apps/e2e/.env.local-target`(E2E Firebase 키)이 없어 `pnpm test:e2e:local`을 돌리지 못했다.
  - 번들(CI build job과 같은 가짜 공개 설정, `.next/static` 전체): CSS 142,141 → 101,639 B(gzip 28,327 → 24,467), JS 1,472,850 → 1,400,064 B(gzip 445,923 → 428,888).
- **실기기 확인(2026-10-30 사용자 결정: 출시 전 Preview에서 확인)**
  - ① 병합 전: 사용자가 `scripts/visual/start.mjs driver --phone`(Tailscale, 가짜 데이터)으로 화면·입력·알림을 휴대폰에서 확인한다(PR 본문 체크리스트).
  - ② 실제 기사 계정의 도착 사진 업로드·완료 처리·서비스워커는 운영 배포 직전 출시 E2E용 exact Preview에서 사용자가 휴대폰으로 확인한 뒤 배포를 승인한다. PR마다 Preview를 쓰지 않는다(`AGENTS.md` §0-9).

- **기사 ② 완료**(2026-11-03, `design-direction.md` §8 D4, 2026-11-02 사용자 확정): D4-1 배송판·하단 바(#799), D4-2 주문 상세·완료 동선(#800). 규칙은 `design-standard.md` §5 "기사 앱"으로 옮겼다. 동작(목록·상세 조회, 상태 명령, 사진 업로드, 보류, 서비스워커)은 바꾸지 않았고, 기사 API에 없는 값(끝낸 배송 수·소요 시간·회차 날짜·경로 순번·상품 사진)은 화면에서 뺐다. 로컬 증명은 PR마다 기준 `main`(D4-2는 D4-1 head)과 같은 fixture로 39장 diff·parity·focus-trap, `driver-design-system.spec` 26 통과다. 실제 휴대폰 확인(도착 사진·완료·보류·한 손 조작)은 출시 회차 Preview에서 사용자가 한다.

### P4. 판매자 앱 틀·회차·주문·준비·재고·정산
- 공용 틀 부품 구현(2026-10-31, 브랜치 `claude/ui-p4-frame`): `PageHeader`·`PageShell`·`SegmentedTabs`·`StateViews`(LoadingState·EmptyState)·어드민 `LoadMoreFooter`의 `@mantine/core`를 걷었다. Mantine Container(xs 540·sm 720·md 960·lg 1140·xl 1320, 좌우 16px)·Group·Stack·Title order 3(22px·800·1.4)·ActionIcon(28px subtle gray = `ghost` `size-7`, svg는 `size-5`)·Badge xs(16px·좌우 6·9px·줄 높이 14, filled gray-6·red-6)·Loader sm 계산값을 옮겼다. `LoadMoreFooter` 불러오는 중은 정산 `LoadMoreButton`과 같은 Mantine loading 모양(덮개·따로 합성되는 원)이다. `SegmentedTabs`의 이름 있는 group은 spread로 역할을 줘 biome 규칙을 끄지 않았다.
  - 공용 `ConfirmModal` 회귀 바로잡기: #712에서 확인 버튼 색 표에 `dark`가 빠져 회차 상세 "주문 마감" 확인창이 빨강이었다. Mantine 9 light 계산값(filled dark-6 `#2e2e2e`, 마우스 올림 dark-7)을 더하고 gray·green 마우스 올림도 Mantine 값(gray-7·green-7)으로 두었다. `confirmColor`는 `ConfirmColor`(brand·red·gray·green·dark) 유니온이라 모르는 값은 타입 검사에서 걸린다.
  - 촬영 목록 추가: 회차 목록 불러오는 중·없음(`sale-rounds-loading`·`sale-rounds-empty`, scenario `rounds-slow`·`rounds-empty`), 어드민 기사 더 보기 불러오는 중(`admin-drivers-load-more`, 기사 목록이 다음 쪽이 있다고 답함), 주문 마감 확인창(`modal-round-close`). 더 보기 실패·dark 확인 버튼은 대조 화면 행으로 본다(실패 응답은 콘솔 오류라 촬영 판정에 걸린다).
  - 로컬 증명(판매자 단독, 기준 시각 2026-10-31T00:00+09:00): `main` fc16129를 merge한 뒤 기준 `main` fc16129 + 같은 fixture 264장과 `diff.mjs --tolerance 1` 261장 같음, `modal-round-close` 3장만 `main`(빨강)과 다르고 Mantine 시절 e93322d + 같은 fixture와 같음(허용 목록 없음). 그 뒤 #726·#716을 merge하고 로그인·로그인 오류·onboarding·어드민 배너·감사 기록 15장을 `main` 69919ed + 같은 fixture와 다시 찍어 같음. 대조 행 390·768·1280 모두 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0(fc16129 merge 뒤), 단위 테스트 881개. 운영 빌드는 증명하지 않았다.
- 앱 틀(사이드바·상단바) → 회차·주문·준비 → 재고 → 정산 순서로 나눈다.
- 판매자 앱 틀 구현(2026-10-31, 브랜치 `claude/ui-p4-frame-2`): 판매자 앱에는 사이드바·모바일 메뉴가 없고 하단 탭(`BottomNav`)이 틀이다. `BottomNav`·`ConnectionStatus`(머리 오른쪽 연결 상태)의 `@mantine/core`를 걷었다(UnstyledButton 링크·Stack·Group·Text 계산값). `layout.tsx`의 `ColorSchemeScript`·`providers.tsx`의 `MantineProvider`는 Mantine 화면이 남아 있는 동안 둔다.
  - 로컬 증명(판매자 단독, 허용 목록 없음): `main` 1423448 merge 뒤 기준 `main` 1423448 + 같은 fixture와 351장 같음. 이어 `main` 4a72d7d merge 뒤 기준 `main` 4a72d7d + 같은 fixture(기준 시각 2026-11-01T00:00+09:00)와 그 사이 바뀐 화면 81장(주문 목록·홈·준비·운영 확인·초대·배송 보류·어드민 판매자)과 기능 플래그를 켠 고객 반응 4화면 12장이 같음. 대조 행 세 폭 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 887개. 운영 빌드는 증명하지 않았다.
- 다음 회차가 잡혀 있으면, 회차 운영 동선 묶음(어드민 기사 승인·환불 포함)은 끝까지 교체된 상태로만 그 회차의 마지막 출시에 넣는다. 판매자 대표가 실제 계정으로 한 번 끝까지 써 보고, 직전 seller 배포 ID를 롤백 대상으로 기록한다.
- 어드민 틀 구현(2026-10-31, 브랜치 `claude/ui-p4-frame-3`): 어드민 `layout.tsx`(머리·관리자 콘솔 글자·셀러 화면 링크·ADMIN 배지·본문 칸)·`AdminNav`·`AdminLogoutButton`·`AdminFetchError`의 `@mantine/core`를 걷었다. Mantine Container lg(1140px)·Group·Text·Badge light red(= `destructive`)·Paper(radius lg·shadow xs)·Button outline radius md 계산값이다. 조회 실패 화면은 실패 응답이 콘솔 오류라 촬영 판정에 걸리므로 대조 화면 행으로 본다.
  - 로컬 증명(판매자 단독, `main` 4a72d7d merge 뒤 기준 `main` 4a72d7d + 같은 fixture, 기준 시각 2026-11-01T00:00+09:00): 375장 정상 촬영, `diff.mjs --tolerance 1` 375장 같음(허용 목록 없음), 대조 행 세 폭 같음(조회 실패 행 포함), 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 887개. 운영 빌드는 증명하지 않았다.
- 알림 전환 구현(2026-11-01, 브랜치 `claude/ui-p4-frame-4`): 판매자 앱 전체의 `@mantine/notifications`를 `packages/ui` toast 관리자(Base UI Toast)로 바꿨다. 판매자 `components/AppToaster.tsx`가 예전 Mantine Notifications(top-right, autoClose 4000)와 같은 모양으로 그린다: 오른쪽 위 16px, 폭 440px까지, 알림 사이 16px, 흰 바탕·16px 모서리·그림자 lg, 왼쪽 색 막대(brand 주색·red-6·yellow-6·green-6), 제목 15px·500·gray-9, 제목이 있으면 설명 gray-6, 4초 뒤 닫힘, 오래된 알림이 위, 오른쪽에서 들고 나는 250ms 전환. 기사 앱 `AppToaster`(P3)와 같은 방식이다.
  - `notify({ color, title, message, autoClose })`는 `notifications.show`와 같은 인자라 호출처 13개 파일(설정 4·거점·온보딩·어드민 주문·정산·기사·판매자·소비자·초대 2)은 이름만 바꿨다. `autoClose: false`는 `timeout: 0`이다. `MantineProvider` 안의 `Notifications`, `globals.css`의 `@mantine/notifications` CSS, `next.config.ts` 최적화 목록, seller 의존성 `@mantine/notifications`를 걷었고 seller에 `@base-ui/react`(1.9.0, `packages/ui`와 같은 설치본)를 더했다.
  - 촬영 목록 추가: 옵션 재고 저장 알림(`toast-option-stock-saved`, 제목 없는 주색)·기사 승인 결과 알림(`toast-driver-approve`, 제목 있는 노랑). 기준도 같은 fixture로 찍었다.
  - 로컬 증명(판매자 단독, `main` 4a72d7d merge 뒤 기준 `main` 4a72d7d + 같은 fixture, 기준 시각 2026-11-01T00:00+09:00): 381장 정상 촬영, `diff.mjs --tolerance 1` 381장 같음(알림 화면 6장 포함, 허용 목록 없음), 대조 행 세 폭 같음, 판매자·어드민 로컬 E2E 20/20·건너뜀 0, 단위 테스트 887개. 운영 빌드는 증명하지 않았다.

### P5. 소비자 앱 (51개 파일)
- 첫 PR에서 소비자 앱을 연결한다(P2a 방식).
- 결제와 무관한 화면(홈·검색·마이페이지·법정 고지) → 결제 동선(상품 상세 → 장바구니 → 결제 → 주문 완료 → 내 주문) 순서로 나눈다.
- 결제 동선은 실제 결제·환불 1건으로 확인한다. 로컬 E2E는 PortOne을 stub으로 막아 결제창 호출 경로를 확인하지 못한다(`consumer-round-direct.spec.ts`).
- 결제·장바구니 단위 테스트(`checkout/page.test.mjs` 등)는 허용한 모듈 밖의 import에서 예외를 던진다. 새 `@greenhub/ui` import마다 허용 목록을 같이 고친다.
- 예전 판매(legacy·공동구매) 화면은 컴포넌트만 바꾸고 구성은 바꾸지 않는다(`design-standard.md` §5).

### P6. 정리
- 세 앱과 `packages/ui`에서 `@mantine/*`, `postcss-preset-mantine`, `postcss-simple-vars`, `theme.ts`, `style.css`의 Mantine 보정, 두 앱 `next.config.ts`의 `@mantine/notifications` 설정을 제거한다. §4에서 기존 이름에 맞춰 둔 값(`--border` 묶음 값 등)을 shadcn 방식으로 정리한다. 앱 CSS의 preflight 전환은 P6에서 하지 않는다(2026-11-02 결정, 아래 preflight 기록).
- `design-standard.md`의 값 정본 표기(`theme.ts`)를 새 위치로 바꾸고, 앱별 `AGENTS.md`의 글꼴 크기 예외 표를 새 컴포넌트 이름으로 갱신한다.
- `docs/specs/perf/mantine-treeshaking.md`는 역사 자료로 표시한다.
- 판매자 P6(2026-11-01): 대조 화면(`/dev/ui-compare`, `scripts/visual/compare-cells.mjs`, `shots.mjs --set compare`)은 판매자 화면 교체(P4)가 끝나 판정할 짝이 없어 지웠다. 위 P2·P4 기록의 대조 화면 판정은 그때의 증거로 남긴다. 앱 화면이 아직 쓰지 않는 `Sheet`의 창 초점 검사는 판매자 `/dev/overlays`(`focus-trap.mjs --set overlays`, 버튼으로 열어 Esc 뒤 초점 복귀까지 검사)로 옮겼다.
- 판매자 P6 Mantine 의존 제거(2026-11-01): `apps/seller`에서 `@mantine/core`·`@mantine/hooks`·`postcss-preset-mantine`·`postcss-simple-vars`, `MantineProvider`·`ColorSchemeScript`, `next.config.ts`의 Mantine `optimizePackageImports`, `globals.css`의 `mantine` layer와 Mantine CSS import를 걷었다. postcss는 기사 앱과 같게 `@tailwindcss/postcss`만 쓴다. preflight는 켜지 않았다(세 앱 공용 P6).
  - 옮긴 규칙: main 93be55b 판매자 135화면(390)에서 mantine layer·MantineProvider style 규칙 중 실제 요소에 걸린 것만 셌다. 컴포넌트 규칙(`.m_*`)과 `global.css`는 0건이었다. 걸린 것은 `baseline.css`(`:root` color-scheme, `*` box-sizing, body 글꼴 `--font-family`·16px·1.55·#000·margin 0·font-smoothing, 입력·버튼 `font: inherit`, `button,select` text-transform)와 아무도 참조하지 않는 `--mantine-*` 변수 정의다. baseline만 기사 앱과 같은 내용으로 `@layer base`에 옮겼다. `@greenhub/ui/style.css`는 mantine layer 자리(base와 components 사이, layer 밖 규칙에 짐) 대신 `layer(base)`로 넣는다.
  - 루트 layout은 `headers()` 대신 `await connection()`으로 요청마다 그린다. Next가 요청 CSP 헤더의 nonce를 자기 스크립트에 붙이려면 동적 렌더링이어야 한다.
  - 로컬 증명(기준 `main` d9c051b, 기준 시각 2026-11-01T00:00+09:00, 허용 목록 없음):
    - 판매자 405장 `diff.mjs --tolerance 1` 모두 같음. `parity.mjs`는 쓰기 요청·접근성 트리가 모두 같다. storage는 에뮬레이터가 실행마다 새로 발급하는 `firebase:authUser` 토큰과, 끊긴 촬영을 `--resume`으로 새 브라우저 문맥에서 이어 찍어 앞 화면이 남기던 `product_draft_*`가 없는 것만 다르다.
    - `focus-trap.mjs`: main과 같은 결과(창 69개 중 처리 중 창 6개 실패, P6-a에서 수정). `--set overlays` 통과.
    - 같은 경로·CI build 설정 빌드: 소비자 185개·기사 137개 정적 산출물 해시가 같고, 판매자 경로 표가 같다(모두 ƒ). 운영 빌드 `/login`의 스크립트 28개가 Report-Only CSP nonce와 일치한다(main과 같음).
    - 소비자 99장·기사 36장 촬영이 main과 같다.
    - 판매자 운영 CSS 241,582B(gzip 46,130B) → 119,473B(28,233B), JS 합 2,849,415B(844,008B) → 2,822,912B(836,528B).
- 소비자 P6 Mantine 의존 제거(2026-11-02, #788): `apps/consumer`에서 `@mantine/core`·`@mantine/hooks`·`postcss-preset-mantine`·`postcss-simple-vars`, `MantineProvider`·`mantineHtmlProps`, `next.config.ts`의 Mantine `optimizePackageImports`, `globals.css`의 `mantine` layer와 Mantine CSS import를 걷었다. 남은 Mantine 화면 부품 `KakaoChannelCta`는 같은 계산값의 `section`·`p`로 바꿨다. Mantine baseline 규칙은 판매자·기사와 같은 내용으로 base layer에 옮겼고, 루트 layout은 요청 헤더를 읽지 않는 정적 렌더링 그대로다.
  - 로컬 증명(기준 `main` 3d112a7, 기준 시각 2026-11-02T00:00+09:00, 허용 목록 없음, `--tolerance 1`): dev 기본 141장·benchmark 96장·결제 수단 6장, 운영 빌드(`--prod`) 기본 141장 중 138장의 diff·parity(writes·portoneCalls·storage·aria)가 모두 같다. 운영 빌드의 `login-error` 3장은 기준·작업본 모두 E2E 이메일 입력칸이 없어 정상 판정에서 빠지고 dev에서 같다. focus-trap 결과가 main과 같다(기본 창 33개·benchmark 창 15개, main과 같은 실패 포함). 옵션 시트 `aria-describedby`의 useId 값만 바뀌었다. 운영 빌드 `prerender-manifest.json` 경로(#703)가 같다.
  - 소비자 운영 CSS 208,897B(gzip 41,491B) → 118,935B(27,733B).
- 공용 정리(2026-11-02): `packages/ui`의 `theme.ts`·`index.ts`와 `"."`·`./theme`·`./style.css` export, `@mantine/core`·`@mantine/hooks` peer·dev 의존을 지웠다(쓰는 곳 0). 이로써 저장소에 `@mantine/*` 의존이 없다. `style.css`는 세 앱이 공용 변수(`--color-*`·`--font-*`·`--radius`·`--border` 등)와 터치 규칙 때문에 쓰고 있어, 값 그대로 `src/styles/base.css`(`./styles/base.css`)로 옮기고 Mantine Badge 보정(`.m_5add502a`)만 덜었다. 세 앱은 예전과 같은 자리로 import한다(판매자·소비자 `layer(base)`, 기사 layer 밖).
  - `scripts/check-css-vars.mjs`의 `--mantine` 예외를 뺐다. 소비자 주문 상세의 `var(--mantine-color-brand-*, 값)`은 같은 색 값으로, 판매자 `shadow-mantine-xs`·`sm` 토큰은 `shadow-paper-xs`·`sm`으로 이름만 바꿨다(값 그대로). `freeze-guard.mjs`의 소비자 공용 파일 목록, `tokens.spec.mjs`, `design-standard.md`의 값 정본 표기를 `styles/base.css`로 맞췄다. `docs/specs/perf/mantine-treeshaking.md`는 역사 자료로 표시했다. 소비자 `AGENTS.md` 글꼴 예외 표에서 지금 코드에 없는 Stepper 12px 줄을 지웠다.
  - 로컬 증명(기준 #788 head c9f6fd0 = `main` 3782886, 기준 시각 2026-11-02T00:00+09:00, 허용 목록 없음, `--tolerance 1`, next dev만, 운영 빌드 촬영은 미증명): 판매자 423장·기사 36장·소비자 기본 141장의 diff·parity가 모두 같다. 같은 경로·CI build 설정으로 빌드한 정적 산출물(소비자 168·판매자 202·기사 139개 파일)은 빌드 ID 파일을 빼면 예상한 파일만 바뀌었다. 세 앱 CSS(Badge 보정 제거, 판매자 `shadow-paper-*` 이름), 소비자 주문 상세 청크와 webpack 런타임(대체값 변수 → 색 값), 판매자 어드민 배너·제휴 문의·리뷰 페이지 청크(그림자 클래스 이름)다. 운영 CSS에 `mantine` 문자열이 0이다.
- preflight 전환(2026-11-02 결정: ① 단계에서는 켜지 않는다): Tailwind preflight를 켜면 세 앱 모두 화면이 바뀐다. 목록 글머리(`ol, ul { list-style: none }`, 소비자 약관 등 9곳), 줄 안 아이콘(`svg { display: block }`), 제목 크기·굵기(`h1~h6 inherit`, 소비자 52·판매자 21·기사 5곳), 링크 색·밑줄(`a { color: inherit }`), 전체 여백·테두리 초기화, 입력칸 안내 글자 색(`::placeholder`), 표(`border-collapse`)·`hr`이 달라진다. §7 ①에서는 이런 차이를 사유로 넘길 수 없어, 차이 0을 지키려면 세 앱 수십 개 파일에 보정 클래스를 넣어야 한다. 그래서 PR을 열지 않았다. 결정(2026-11-02, 조정 세션 판단·사용자 위임 범위): ① 외형 유지 단계에서는 preflight를 켜지 않고 지금 방식(data-slot에만 거는 초기화 + Mantine baseline을 옮긴 base layer)을 유지한다. preflight는 화면별 ② 방향 적용 PR에서 의도한 차이와 함께 다룬다. 고르지 않은 안은 앱별 preflight PR에 보정 클래스를 넣고 전체 촬영으로 차이 0을 증명하는 방법이었다.

## 7. 화면 변경을 같이 할지

| 방법 | 내용 | 장단점 |
|---|---|---|
| A. 외형 유지 먼저 | 컴포넌트만 바꿔 같은 외형을 만든 뒤, 화면 방향은 나중에 따로 적용한다 | 회귀를 잡기 쉽다. 같은 화면을 두 번 고치고, 개편이 한참 뒤로 밀린다 |
| B. 화면별로 한 번에 | 화면 하나를 교체할 때 `design-direction.md`도 같이 적용한다 | 작업이 한 번이다. 의도한 변화가 전후 비교를 덮어 회귀가 묻힌다 |
| C. 화면별 2단계 (제안) | 화면마다 ① 외형 유지 교체 ② 확정된 방향 적용을 따로 한다 | A의 회귀 검출과 B의 진행 속도를 같이 얻는다. ①은 버리는 작업이 아니다 |

C의 규칙:
- **① 외형 유지 교체**
  - 끝나는 조건: P0.5의 정상 촬영 판정을 통과한 화면에서 기계 비교(`--tolerance 1`) 차이가 0이거나, 남은 차이마다 PR에 영역과 사유가 있고 사람이 확인판에서 승인했으며 그 영역 밖 차이는 0이다. 정상 촬영 판정·시각 고정·픽셀 비교 중 하나라도 없으면 끝난 것으로 보지 않는다.
  - 다음 차이는 사유로 넘기지 못하고 맞춘다: Mantine 보정이 사라져 생긴 차이(Badge 한글 잘림 등), shadcn 기본값에서 생긴 차이(반경 단계, Input 글자 크기 등).
  - 이 단계에는 Taste Skill을 쓰지 않는다. Taste의 redesign 절차는 스택 교체가 없는 개편을 전제하고(taste `SKILL.md`:493), lint FAIL을 고치면 외형이 바뀌기 때문이다.
- **② 방향 적용**
  - `design-direction.md`에서 해당 D 결정이 확정됐고 동결(§8)에 걸리지 않을 때만 한다. 소비자 화면과 전체 값(버튼 색 등)은 소비자 동결이 풀린 뒤다.
  - Taste 절차가 말하는 방향은 `design-direction.md`다. Taste 원문은 기존 브랜드가 있어도 `draw.mjs --keep palette,type`로 구성을 받으라고 하지만(`SKILL.md`:478-481), 우리는 방향을 이미 세 차례 시안 검수로 정했으므로 `draw.mjs`를 쓰지 않는다. 의도한 이탈이다.
  - 개편 전 기록 → 적용 → 결과 증명(`SKILL.md`:485·502)을 따른다. 로그인해야 보이는 화면은 `inspect.mjs`가 열지 못하므로 개편 전후 기록을 `shots.mjs` 촬영으로 대신한다.
  - ①과 ②는 별도 PR이라 전후 비교의 원인이 하나씩이다.
- 버튼 `#007A43`처럼 전체에 걸리는 확정 값은 화면마다 넣지 않는다. 토큰·variant를 고치는 PR 하나로 적용하되, Mantine과 같이 쓰는 동안은 `theme.ts`와 새 토큰을 같이 바꾼다(§4 `--color-primary`). 소비자 앱도 바뀌므로 소비자 동결이 끝난 뒤에 한다.
- 구성을 통째로 바꾸는 화면(소비자 홈 도감 타일, 판매자 주문 화면 등)은 ①을 건너뛸 수 있다. 단 그 앱 spec 묶음이 P0.5 방식의 로컬 실행기에서 건너뜀 0으로 돌 때만이다. 판매자 주문 spec은 자격 정보가 없으면 건너뛰므로, 지금 상태로는 건너뛸 수 없다.

## 8. 일정 제약

**2026-10-30 사용자 결정**: 첫 회차를 교체가 끝난 뒤로 미룬다(회차 일정 변경은 운영 데이터라 사용자가 한다). 교체는 지금부터 단계마다 증명이 끝나는 대로 `main`에 병합한다.

카카오페이 가맹점 심사는 심사용 "11월 특별 회차"(10/28~11/11)와 심사용 계정으로 진행 중이고, 심사자는 소비자 앱의 구매 동선(상품 상세 → 장바구니 → 결제 → 주문 완료)과 사업자 정보·약관 같은 공개 화면을 본다(`docs/BACKLOG.md` PORTONE-CHANNEL-CHECK). 그래서 **소비자 동결**만 둔다.

- **소비자 동결**: 심사 결과·LIVE 채널 전환·실결제 1건 확인이 모두 끝날 때까지 소비자 앱 화면을 바꾸는 변경을 병합하지 않는다.
  - 막는 것(동결 검사 `consumer-freeze`): `apps/consumer`의 교체 흔적(Tailwind 연결·`@greenhub/ui` 새 컴포넌트 import 등), 소비자 화면 값을 바꾸는 공용 파일(`packages/ui/src/theme.ts`·`style.css`) 수정. 버튼 색 `#007A43` 같은 전체 값 변경(§7 ②)도 여기에 걸린다.
  - 막지 않는 것: 판매자·기사·어드민 교체, `packages/ui`에 새 파일 추가, 교체와 무관한 소비자 수정(결제 수정 등).
  - P1처럼 lockfile·`packages/ui`가 바뀌어 소비자 앱이 다시 빌드되는 변경은, 소비자 화면 촬영이 `main`과 차이 0일 때만 병합한다(§9).
  - 풀기: 사용자가 심사·LIVE·실결제 확인이 끝났다고 알려 주면 상태 파일을 `open`으로 바꾸는 커밋을 병합한다.
  - **2026-11-01 사용자 결정으로 풀었다**: 심사·LIVE·실결제 확인 전이지만 소비자 교체(P5) 병합을 진행한다(상태 `open`). 병합은 배포가 아니므로, 소비자 화면이 바뀐 SHA를 운영에 내보낼 때는 배포 승인 전에 소비자 변경이 들어 있음을 따로 알린다.
- **운영 배포**: 병합은 배포가 아니다. 운영 배포는 지금처럼 사용자 승인으로만 한다(`production-deploy.yml`). 배포 직전 최종 `main` SHA로 원격 회차 E2E를 1회 돌린다(`AGENTS.md` §0-9). 소비자 동결 중의 배포는 소비자 빌드가 바뀌지 않았는지(빌드 생략 또는 촬영 차이 0) 확인한다.
- **다음 회차**: 교체가 끝나고 회차 일정을 다시 잡으면, 그 회차 기준으로 `pre-candidate`(교체 코드 병합 금지)·`candidate`(후보 SHA 계열만 배포) 구간을 다시 쓴다. 이 구간 규칙은 아래 "회차 기준 동결"을 따른다.

**회차 기준 동결**(다음 회차에 다시 쓰는 규칙, 2026-10-30 처음 결정)

운영 배포는 `main`에 있는 SHA 하나로 프런트 세 앱을 차례로 내보내고, 바뀐 것이 없는 앱은 빌드를 생략한다(`production-deploy.yml`, `scripts/vercel/ignore-build.mjs`). 다음 변경은 소비자 앱을 다시 빌드하게 한다: `apps/consumer`, 의존 패키지 `packages/ui`·`packages/shared`, 루트 `package.json`·`pnpm-lock.yaml`·`pnpm-workspace.yaml`·`tsconfig.base.json`·`.vercelignore`·`scripts/vercel/`, 빌드 생략 규칙이 분류하지 않은 경로(`.md`는 문서로 분류돼 생략). 앱 하나만 골라 동결할 수 없으므로 동결은 **무엇을 `main`에 병합하는가**로 정한다.

- 마지막 출시는 LIVE 출시 하나로 보고, 후보 확정은 "출시 후보 SHA를 정할 때"와 "주문 오픈 3일 전" 중 이른 쪽이다.
- 후보 확정 전(`pre-candidate`): 교체 코드를 병합하지 않는다. 후보 확정 ~ 배송 완료 다음 날(`candidate`): 수정·revert만 병합하고(프런트 재빌드 변경은 `freeze-fix` 라벨), 배포는 후보 SHA 계열만 한다.
- LIVE 키처럼 환경 변수만 바꾼 배포는 같은 SHA면 소비자 빌드가 생략된다. #681부터 `production-deploy.mjs vercel --require-build=true`가 생략 규칙을 건너뛰는 배포를 요청한다. workflow 입력과 배포 뒤 소비자 번들의 결제 채널 확인은 별도 작업이다.
- 롤백하면 `main`에 원인 코드가 남으므로 revert PR을 병합한다(동결 중에도 허용).
- 회차가 다시 미뤄지면 구간이 함께 움직인다. 이미 정한 후보 SHA는 무효로 하고 새 후보로 원격 E2E를 다시 돌린다.

강제: P0.5-3의 상태 파일·PR 경로 검사·배포 검사(`scripts/release/freeze-guard.mjs`). 현재 상태는 `docs/memory.md`의 "현재 release residual"에도 적는다.

## 9. 단계별 검증

- 로컬: `pnpm typecheck`, `pnpm lint`(Biome), 바뀐 앱의 단위 테스트, `pnpm build`.
- 화면: P0.5의 촬영·기계 비교(390·768·1280px, 시각 고정, 정상 촬영 판정)와 `design-direction.md` §7 검수 기준. `packages/ui`나 루트 설정을 바꾸는 PR은 세 앱을 모두 찍는다.
- E2E: 교체 PR마다 바뀐 앱의 spec 묶음을 P0.5 방식의 로컬 실행기로 돌린다(대상 루프백, 기대 건수 고정, 건너뜀 0, `main` 기준 결과와 비교). 회차 spec은 `pnpm test:e2e:local`로 돌린다. 원격 회차 E2E는 `consumer-round-direct`·`seller-sale-rounds`·`driver-direct-delivery`와 세션 spec만 돌기 때문에(`.github/workflows/e2e-round-direct.yml`), 장바구니·결제·어드민·design-system spec은 로컬 실행이 유일한 증거다. 원격 Preview·E2E는 병합을 모은 최종 `main` SHA로 배포 직전에 1회만 실행한다(`AGENTS.md` §0-9).
- 디자인 검수(② 단계만): Taste `inspect.mjs`는 로그인 없이 열리는 화면만 검사할 수 있다. 앱 화면 lint는 `lint.mjs --app`을 명시한다(`.taste-skill/direction.json`이 없으면 page 모드가 되어 `h-px` 구분선 등이 FAIL로 나온다). 결과는 권고로 쓰고 병합 게이트로 쓰지 않는다. 컨테이너에서는 `inspect.mjs`가 `--no-sandbox`를 넘기지 않으므로(`inspect.mjs`:70) `CHROME_PATH`에 `--no-sandbox`를 붙여 Chromium을 띄우는 셸 래퍼를 준다.
- 성능: 앱별 JS·CSS 번들 크기를 교체 전후로 기록한다(`docs/specs/perf/bundle-optimization.md` 기준).

## 10. 결정

2026-10-30 사용자가 아래 네 가지를 확정했다.

| # | 결정 | 확정 내용 |
|---|---|---|
| M1 | 화면 변경을 같이 할지(§7) | C. 화면별 2단계. ①은 정상 촬영 판정·시각 고정·픽셀 비교·영역 사유로 판정하고, Mantine 보정이나 shadcn 기본값에서 생긴 차이는 사유로 넘기지 않으며, Taste를 쓰지 않는다. ②는 `design-direction.md`를 방향으로 삼아(`draw.mjs` 미사용은 의도한 이탈) 한다. 시작 시점은 아래 "결정 변경 (2026-11-01)"을 따른다(첫 회차 배송을 기다리지 않음) |
| M2 | 동결(§8) | **2026-10-30 다시 정함**: 첫 회차를 교체 뒤로 미루고, 카카오페이 심사·LIVE 결제 전환·실결제 확인 전까지 소비자 앱 화면만 묶는다(상태 `consumer-freeze`). 다음 회차부터는 회차 기준 동결(`pre-candidate`·`candidate`)을 다시 쓴다. 처음 확정안(첫 회차 전 P0·P0.5만, 12/2부터 P1)은 §11에 남긴다 |
| M3 | 교체 순서(§6) | **2026-10-30 다시 정함**: P1 `packages/ui` → P2a 판매자 연결 → P2b 설정·상품·어드민 → P4 판매자 틀·회차·주문·준비·재고·정산, P1 뒤 P3 기사는 P2와 병렬, P5 소비자는 소비자 동결이 풀린 뒤, P6 정리. 단계마다 증명이 끝나는 대로 병합한다 |
| M4 | 스킬을 저장소에 넣을지 | Taste Skill만, ② 단계(방향 적용)를 시작할 때 넣는다(`evals` 제외, `.taste-skill/`은 `.gitignore`, `--no-sandbox` 셸 래퍼 포함). 쓰임은 ② 단계의 권고 검수로 한정한다. UI UX Pro Max는 넣지 않는다: `ui-styling` 하위 스킬이 Radix `asChild`·Tailwind v3 설정·HSL 값을 전제하고, 핵심 `shadcn.csv`도 모든 base에 `sonner`를 권해(:32-34) `-b base`의 Toast와 어긋나며, native select 금지(:21)·다크 모드 필수(:7)가 우리 결정과 다르다. `design` 스킬은 외부 이미지 API 키를 쓰고, `--persist`는 두 번째 디자인 기준 문서를 만든다 |

## 11. 검토 기록

### 1라운드 (2026-10-30)

검토자 셋이 각자 저장소와 두 스킬 원문만 보고(위 제안은 보지 않고) M1~M4의 후보를 매겼다. 가중치는 회귀 위험 40%·비용 30%·일정·운영 20%·스킬 규칙 10%. 관점은 A 회귀·증명, B 출시·운영, C 디자인 시스템·스킬이다.

| # | 당시 제안 (A / B / C) | 검토자 선택 (A / B / C) | 결과 |
|---|---|---|---|
| M1 | B 한 번에: 4.7 / 5.4 / 5.3 | 2단계: 7.5 / 6.9 / 7.0 | 셋 다 2단계 → C로 변경 |
| M2 | 날짜 기준: 5.5 / 5.6 / 5.8 | 상태·병합 기준: 7.5 / 6.9 / 7.1 | 셋 다 상태·병합 기준 → 변경 |
| M3 | 기사→소비자→판매자: 6.3 / 5.6 / 5.8 | 기사→판매자→소비자 계열: 7.7 / 6.7 / 7.2 | 셋 다 소비자를 마지막에 → 변경 |
| M4 | Taste만: 6.8 / 6.6 / 7.5 | Taste만(A·C), 둘 다 안 넣음(B 7.2) | UI UX Pro Max 제외는 셋 다 같음. Taste는 조건을 붙여 유지 |

- 당시 제안에서 틀린 사실: 카카오페이 심사가 11/11에 끝난다고 가정했다(실제로는 아직 심사중). 앱별로 배포를 동결할 수 있다고 가정했다(실제로는 `main` SHA 하나로 세 앱이 함께 나간다). `driver-design-system.spec.ts`가 교체 뒤에도 유효하다고 했다(인라인 스타일 검사 3개는 깨진다). 화면 촬영 폭을 390·768·1440으로 적었다(실제 390·1280).
- 검토자 주장 중 틀린 것: A·C가 "이 컨테이너에 Chrome이 없어 `inspect.mjs`를 못 쓴다"고 했으나 `/opt/pw-browsers/chromium`이 있고 시안 검수 1~3라운드에서 실제로 썼다.
- 검토자 제안 중 채택하지 않은 것: 동결 중 핫픽스를 운영 SHA 태그에서 딴 브랜치로 내보내자는 안. 배포 workflow가 SHA가 `origin/main` 이력에 있는지 확인하므로 쓸 수 없다. 대신 병합 기준 동결로 `main`을 깨끗하게 둔다. (2026-12-25 보충: 수정 커밋을 merge commit으로 `main`에 합치면 그 커밋이 이력에 들어가 배포할 수 있다. 방법과 한계는 `docs/specs/ops/mvp-sales-round-runbook.md` §11.3)

### 2라운드 (2026-10-30)

새 검토자 셋(관점은 1라운드와 같음)이 1라운드 반영안을 그대로 실행한다고 보고 채점하고, 각자 가장 강한 대안과 비교했다.

| # | 반영안 (A / B / C) | 대안 (A / B / C) | 판정 |
|---|---|---|---|
| M1 | 5.3 / 6.6 / 6.1 | 7.0 / 7.15 / 7.05 | 셋 다 수정 |
| M2 | 6.8 / 5.8 / 6.8 | 7.3 / 6.9 / 7.1 | 수정 2, 보완 1 |
| M3 | 5.7 / 6.5 / 6.5 | 6.7 / 7.2 / 7.2 | 셋 다 수정 |
| M4 | 6.5 / 7.25 / 6.8 | 7.3 / 7.9 / 7.35 | 셋 다 수정 |

반영한 지적(원본에서 직접 확인함):
- ①의 "차이 0"을 잴 수단이 없다: 픽셀 비교 없음, 촬영 시각 고정 없음, fixture 회차 시각이 2026-11-01 절대 시각, 카운트다운, `next dev` 촬영 → P0.5 신설.
- 이름 충돌: `--border`가 묶음 값이고 40곳에서 쓴다, `--radius-sm` 8px 대 9.6px, 줄 높이, layer 순서 미지정 → §4 표, P2 layer 순서.
- 소비자 동결의 구멍: `packages/ui`·lockfile·분류되지 않은 경로가 소비자를 다시 빌드한다. 11/19 이후 병합 금지와 E2E 실패 수정이 모순된다. LIVE 출시 자리가 없다. revert 규칙이 없다. 환경 변수만 바꾼 배포의 빌드 생략 → §8.
- 기사 앱 실기기 확인은 운영 빌드에서 로컬 로그인이 꺼지고 Preview 규칙과도 맞지 않아 첫 회차 전에 증명할 수 없다 → 기사·판매자 회차 동선·소비자를 12/2 이후로.
- 로컬 E2E가 기본으로 운영 주소를 치고 자격 정보가 없으면 건너뛴다. `driver-design-system` 인증 묶음은 운영 도메인 쿠키가 없으면 건너뛴다 → P0.5 로컬 실행기, P0·P3 정정.
- `inspect.mjs`는 로그인 화면을 열지 못하고 `--no-sandbox`를 넘기지 못한다. `lint`는 `--app`이 필요하다 → §9, M4.
- 틀린 사실 정정: `sonner`(Base UI에는 Toast), `init --dry-run` 없음, "세 앱을 함께 내보낸다"(바뀌지 않은 앱은 빌드 생략), 핫픽스 확인 경로 목록 누락, `design-direction.md` "(제안)" 표기, P0 `main` 미병합, seller 119·notifications 17개, Mantine에 묶인 판매자 단위 테스트, `memory.md` 절 이름, UI UX Pro Max 제외 근거(핵심 `shadcn.csv`는 Base UI 기준).
- 채택하지 않은 것: P1에서 기사 앱도 연결하는 안(1라운드 반영안). 판매자 앱 하나로 연결 방식을 먼저 검증한다.

### 3라운드 (2026-10-30)

새 검토자 셋(관점은 앞 라운드와 같음)이 2라운드 반영안을 채점하고 가장 강한 대안과 비교했다.

| # | 반영안 (A / B / C) | 대안 (A / B / C) | 판정 |
|---|---|---|---|
| M1 | 6.4 / 6.4 / 6.0 | 7.05 / 6.8 / 6.9 | 셋 다 수정 |
| M2 | 6.4 / 5.9 / 6.3 | 7.25 / 7.45 / 6.6 | 셋 다 수정 |
| M3 | 5.3 / 5.3 / 5.8 | 7.6 / 7.55 / 6.9 | 수정 2, 교체 1 |
| M4 | 6.9 / 6.85 / 7.05 | 8.0 / 7.45 / 7.7 | 셋 다 수정(12/2 이후에만) |

반영한 지적(원본에서 직접 확인함):
- 첫 회차 전 범위: 11/19까지 약 14영업일에 P0.5·P1·P2를 끝내기 어렵다. 판매자 앱 연결이 회차·주문 화면의 CSS 우선순위까지 바꾼다(앱 CSS에 `@layer` 없음). P1·P2는 첫 회차에 주는 이득이 없다 → 첫 회차 전에는 P0·P0.5만.
- `--require-build=true`는 빌드를 강제하지 않는다(생략을 실패로 바꿀 뿐) → §8 정정, LIVE 키 반영을 별도 선행 작업으로 분리. 같은 날 #681이 도구 쪽 강제를 고쳤고, §8에는 남은 workflow 입력·번들 확인만 적었다.
- 정상 촬영 판정 없음(`shots.mjs`:252는 오류·누락에도 계속), 민감도 시험 없음, CSS 애니메이션 → P0.5-1.
- CI 경로 검사의 구멍: 상태 파일을 PR 쪽에서 읽음, `labeled` 트리거 없음, 날짜 기준 전환, 10/24 사고는 배포였음, `packages/ui/package.json`의 불가피한 수정 → P0.5-3.
- CLI `globals.css`의 `@import "tailwindcss"`가 preflight를 끌고 옴, `shadcn/tailwind.css`·`tw-animate-css` 누락, `@mantine/notifications/styles.css`의 JS import가 layer 밖에 남음 → §3 `tokens.css`, P2a.
- 로컬 E2E 실행기는 이미 있다(`pnpm test:e2e:local`, 원격 스테이징 데이터). 앱 전체 건너뜀 0은 spec 작업이 큼(`seller-banner.spec.ts`:29 무조건 건너뜀 등) → P0.5는 판매자·어드민 묶음만.
- 틀린 사실 정정: `cn()`은 `cn` 패키지, `shadcn`은 실행 의존성, `shadcn.csv`는 모든 base에 sonner 권장, §4 안의 `--border` 대응 모순, `@mantine/notifications` 17개와 `next.config.ts` 2곳, preflight 없을 때의 빈틈(선 모양이 아니라 테두리 기본 색과 브라우저 기본 스타일), `inspect.mjs` 인자 설명, 반경 단계 차이.
- 채택하지 않은 것: 없음. 다만 "로그인 화면의 운영 빌드 촬영 방법"과 "기사 실기기 확인 방법"은 해당 단계 시작 전에 정하는 것으로 남겼다.

### 검토 종료

세 라운드 동안 방향(2단계 교체, 상태·병합 기준 동결, 소비자 마지막, UI UX Pro Max 제외)은 바뀌지 않았고, 지적은 점점 각 단계 PR의 실행 세부로 옮겨갔다. 사용자 지시(2026-10-30)로 3라운드에서 검토를 마쳤고, 같은 날 사용자가 §10의 M1~M4를 확정했다. 남은 세부는 각 단계 PR의 증명으로 다룬다.

### 결정 변경 (2026-10-30)

3라운드 뒤 확정한 M2·M3은 "첫 회차(11/22 주문, 12/1 배송)를 지킨다"를 전제로 했다. 사용자가 같은 날 "회차를 생각하지 않고, 심사에 지장이 없다면 교체를 먼저 끝낸 뒤 회차를 진행한다"로 전제를 바꿨다. 심사자가 보는 화면은 소비자 앱이므로 소비자 앱만 심사·LIVE·실결제 확인 전까지 묶고, 나머지는 단계마다 증명이 끝나는 대로 병합하기로 했다. P2·P3은 브랜치를 나눠 병렬로 진행한다. 회차 일정 변경 자체는 운영 데이터라 사용자가 한다.

### 결정 변경 (2026-11-01)

M1의 "② 방향 적용은 첫 회차 배송 뒤에만 한다"를 사용자가 바꿨다. ①의 진행 속도를 보고 첫 회차 배송을 기다리지 않고 ②를 시작한다.

- 관리자·판매자: ②를 지금 시작해 증명이 끝나는 대로 `main`에 병합한다. 확정된 D7(관리자)·D2·D3(`design-direction.md` §8)만 적용한다. D4(기사)·D5는 아직 결정 전이라 하지 않는다.
- 소비자: ①과 ②(D1 도감 타일 등)를 브랜치에서 미리 준비만 한다. §8 소비자 동결은 그대로라, 병합·배포는 사용자가 심사·LIVE 전환·실결제 확인이 끝났다고 알린 뒤에 한다. 버튼 색 `#007A43` 같은 전체 값도 동결이 풀린 뒤다.
- 같은 화면에서는 ①(외형 유지)과 ②를 계속 별도 PR로 낸다(§7). 각 PR은 자기 기준 `main`과 비교해 증명한다.

### 결정 변경 (2026-11-02)

사용자가 `design-direction.md` §8의 D4·D5를 확정했다.

- D4(기사 앱 무채색 틀 + 초록 행동 버튼): 제안대로 바꾼다. 기사 앱 ②를 시작한다. 실제 휴대폰 확인 조건(P3)은 그대로다.
- D5(다크 모드): 지원한다. 이 문서의 "다크 모드 없음"을 전제로 한 줄(§3 알림의 `sonner`·`next-themes` 제외 이유, §5 `MantineProvider · ColorSchemeScript` 행)은 다크 모드를 적용하는 PR이 함께 고친다. 순서는 어두운 색 값·전환 방식 시안 → 사용자 확인 → 공용 토큰(`packages/ui`) → 앱별 적용이며, 진행 중인 ② PR과 같은 파일을 동시에 고치지 않도록 공용 토큰 변경은 ② 병합 뒤에 한다.

### 소비자 ② 완료 (2026-11-02)

소비자 동결이 풀린 뒤 ② 방향 적용을 화면 묶음별 PR 여섯 개로 마쳤다. 병합은 배포가 아니고, 운영 배포는 사용자가 SHA를 붙여 따로 승인한다.

- (a) 전역 버튼 색 `--primary` #007A43 #790
- (b) 흰 머리띠·하단 메뉴 #791
- (c) D1 도감 타일 #792
- (d) 구매 동선(상품 상세·결제) #793
- (e1) 마이페이지 #794
- (e2) 장바구니·로그인·공개 화면 #795

이 묶음에서 하지 않은 것: preflight 켜기, 사진 배경 제거. D4(기사)·D5(다크 모드)는 위 "결정 변경 (2026-11-02)"을 따른다. 판매자 화면에 남아 있던 `var(--color-primary)` 버튼 면도 같은 날 `--primary`로 맞췄다(`design-standard.md` §2).

### D5 다크 모드 완료 (2026-11-03)

`design-direction.md` §9(D5-a·D5-b·D5-c, 2026-11-02 확정)를 판매자·어드민·기사 앱에 적용했다. 소비자 앱은 2026-11-03 사용자 결정("다크모드는 소비자앱에서는 필요없다")으로 밝은 화면만 쓴다. 규칙은 `design-standard.md` §2.1로 옮겼다. 병합은 배포가 아니고, 운영 배포는 사용자가 SHA를 붙여 따로 승인한다.

- 밝은 모드 색 정리 #803
- 공용 어둠 토큰 `packages/ui/src/styles/dark.css`, `shots.mjs --color-scheme dark` #804
- 공용 부품 `--ui-*` 토큰 #805
- 소비자 #806(2026-11-03 사용자 결정으로 소비자는 다크 모드를 끄고 밝은 화면만 쓴다, #810) · 기사(무채색) #807 · 판매자·어드민 #808
- 직접 전환 "화면 모드: 시스템 / 밝게 / 어둡게"(판매자 설정·기사 내 정보, `localStorage` + `<head>` 인라인 스크립트 + CSP 해시) #809

남은 일(사용자 결정 전에는 하지 않는다): 어둠 전용 상품 사진 둘레 흰 6% 안쪽 선(`design-direction.md` §9.1), 판매자·기사 `global-error.tsx` 다크 모드. viewport `themeColor`가 직접 고른 모드를 따르게 하는 것은 하지 않기로 했다(#809).
