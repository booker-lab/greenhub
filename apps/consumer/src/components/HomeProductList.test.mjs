import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./HomeProductList.tsx', import.meta.url), 'utf8');
const tileSource = await readFile(new URL('./RoundTile.tsx', import.meta.url), 'utf8');
const heroSource = await readFile(new URL('./HomeRoundHero.tsx', import.meta.url), 'utf8');
const stripSource = await readFile(new URL('./DeadlineStrip.tsx', import.meta.url), 'utf8');
const skeletonSource = await readFile(new URL('./HomeSkeleton.tsx', import.meta.url), 'utf8');
const bannerSource = await readFile(new URL('./HeroBanner.tsx', import.meta.url), 'utf8');
const sliceRoundDirect = () =>
  source.slice(
    source.indexOf('function RoundDirectHome'),
    source.indexOf('function LegacyHomeProductList'),
  );
const inOrder = (text, labels) => {
  const positions = labels.map((label) => text.indexOf(label));
  assert.ok(
    positions.every((position) => position >= 0),
    `찾지 못한 글자: ${labels.filter((_, index) => positions[index] < 0).join(', ')}`,
  );
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
  );
};

test('홈 진입의 당근 유입 캡처는 client effect 안에서만 실행한다', () => {
  assert.match(source, /useEffect\(\(\) => \{\s*captureAcquisition\(\);\s*\}, \[\]\);/s);
  assert.doesNotMatch(source, /window\.|sessionStorage/);
});

test('round_direct 홈은 useSaleRounds 정본과 요구된 안내 순서를 사용한다', () => {
  assert.match(source, /useSaleRounds\(/);
  assert.match(source, /currentRound/);
  assert.match(source, /pastRounds/);

  // 회차 홈: 첫 구역(사진·제목·마감 띠) → 이번 주 판매(타일) → 운영 배너 → 지난 회차.
  const roundDirectSource = sliceRoundDirect();
  inOrder(roundDirectSource.slice(roundDirectSource.indexOf('<HomeRoundHero')), [
    '<HomeRoundHero',
    '이번 주 판매',
    // 배너는 타일·품절 목록 다음 자리(after)로 넘긴다. PC에서 타일이 적으면 오른쪽 빈 칸에 놓인다(RoundTileGrid).
    '<RoundItems\n              round={currentRound}\n              onQuickAdd={quickAdd}',
    'after={bannerSlot}',
    '지난 회차',
  ]);
  // 첫 구역: 큰 사진 → 손글씨 카드 → 제목 → 배송 날짜 → 배송 지역 → 마감 띠 → 단계별 날짜.
  inOrder(heroSource.slice(heroSource.indexOf('<section')), [
    '<ResilientImage',
    '<HandwrittenNote',
    '{hero.title[0]}',
    '{hero.delivery}',
    '경기도 이천시 직접 배송',
    '<DeadlineStrip',
    '<details',
  ]);
  // 회차 이름 뒤의 상태는 홈이 따로 정하지 않는다(자리 참과 마감을 나누는 함수 하나를 쓴다).
  assert.match(source, /\{roundNameSuffix\(roundPhase\(currentRound, Date\.now\(\)\)\)\}/);
  // 요일만 적은 고정 문구를 화면에 직접 쓰지 않는다.
  assert.doesNotMatch(roundDirectSource, /화요일/);
  assert.doesNotMatch(heroSource, /화요일/);
});

test('홈 첫 구역의 문구는 상태 함수가 정하고 지금 단계를 접근성 트리에 남긴다', () => {
  assert.match(heroSource, /const hero = homeRoundHeroState\(round, now\);/);
  assert.match(heroSource, /const feature = pickHomeFeature\(round\);/);
  assert.match(heroSource, /<h2\s+id=\{TITLE_ID\}/);
  assert.match(heroSource, /aria-current=\{step\.current \? 'step' : undefined\}/);
  assert.match(heroSource, /<summary/);
  // E2E가 기다리는 "주문 마감" 글자는 마감 띠에 한 번만 있어야 한다. 이 파일에 직접 쓰지 않는다.
  assert.doesNotMatch(heroSource, /주문 마감/);
});

test('손글씨 카드는 대표 상품의 한마디가 있을 때만 그리고, 가게 이름은 이미 받은 매장 정보에서 쓴다', () => {
  assert.match(heroSource, /\{feature\?\.note && \(\s*<HandwrittenNote\s+note=\{feature\.note\}/);
  assert.match(source, /storeName: profile\.name \?\? null/);
  assert.match(source, /storeName=\{storeMode\.storeName\}/);
});

test('불러오는 중 자리는 두 단계(판매 방식·회차) 모두 회차 홈과 같은 틀을 쓴다', () => {
  assert.match(source, /<HomeSkeleton label="판매 정보 불러오는 중" photo=\{heroPhoto\} \/>/);
  assert.match(source, /<HomeSkeleton label="판매 회차 불러오는 중" photo=\{heroPhoto\} \/>/);
  // 서버가 고른 사진은 storeId 없이 연 홈의 것이라, 다른 매장을 고른 주소에서는 쓰지 않는다.
  assert.match(source, /heroPhoto=\{requestedStoreId \? null : heroPhoto\}/);
});

test('예전 판매 홈으로 확인됐을 때만 PC 배치를 끈다', () => {
  assert.match(source, /const legacy = storeMode\.status === 'ready' && !isRoundDirect;/);
  assert.match(source, /data-pc-layout=\{legacy \? 'narrow' : 'wide'\}/);
});

test('마감 띠는 마감 색 토큰을 쓰고 시간은 마운트 뒤에만 센다', () => {
  assert.match(stripSource, /'var\(--color-deadline\)'/);
  assert.match(stripSource, /'var\(--color-deadline-on\)'/);
  assert.match(stripSource, /fontVariantNumeric: 'tabular-nums'/);
  // 서버 렌더와 첫 화면이 어긋나지 않게.
  assert.match(stripSource, /useState<number \| null>\(null\)/);
  assert.match(stripSource, /formatTimeLeft\(/);
});

test('운영 배너는 회차 홈에서 타일 아래 흰 종이 면이고, 예전 판매 홈에서는 위쪽 그대로다', () => {
  assert.match(source, /'--home-banner-surface': 'var\(--color-surface-muted\)'/);
  assert.match(
    bannerSource,
    /backgroundColor: 'var\(--home-banner-surface, var\(--color-primary-surface\)\)'/,
  );
  // 배너가 꺼져 있으면(HeroBanner가 null) 빈 자리를 숨긴다.
  assert.match(source, /className=\{`empty:hidden pc:@container \[&>\*\]:mb-0 \$\{className\}`\}/);
  // 판매 방식을 알기 전과 회차 홈에서는 위쪽에 그리지 않는다.
  assert.match(
    source,
    /const bannerOnTop = storeMode\.status !== 'loading' && !isRoundDirect;/,
  );
  assert.match(source, /\{bannerOnTop && banner\}\s*\{content\}/);
  // 매장 확인 실패 안내도 본문 좌우 여백 안에 놓는다.
  assert.match(source, /else if \(bannerOnTop\) padding = `\$\{GUTTER\} pt-4`;/);
});

test('회차 상품 링크는 productId와 roundId를 함께 보존한다', () => {
  assert.match(source, /<RoundTileGrid/);
  assert.match(
    tileSource,
    /products\/\$\{encodeURIComponent\(item\.productId\)\}\?round=\$\{encodeURIComponent\(round\.id\)\}/,
  );
});

test('legacy 스토어는 기존 홈 상품 흐름으로 분기한다', () => {
  assert.match(source, /salesMode === 'round_direct'/);
  assert.match(source, /<LegacyHomeProductList/);
  assert.match(source, /진행 중 공동구매/);
  assert.match(source, /전체 상품/);
});

test('매장을 알게 되는 즉시 판매 방식·회차 조회를 함께 시작하고 화면 판정 순서는 그대로 둔다', () => {
  const prefetchPosition = source.indexOf(
    'useHomeStorePrefetch(homePrefetchStoreId(storeId, requestedStoreId));',
  );
  const storeModePosition = source.indexOf('const storeMode = useStoreMode(storeId, loading || groupLoading);');
  assert.ok(prefetchPosition >= 0);
  assert.ok(storeModePosition > prefetchPosition);
  // 화면에 보일 매장·판매 방식 판정과 회차 조회 대상은 바뀌지 않는다.
  assert.match(source, /resolveHomeStoreId\(\[\.\.\.products, \.\.\.groupProducts\], requestedStoreId\)/);
  assert.match(
    source,
    /useSaleRounds\(\s*storeMode\.salesMode === 'round_direct' \? storeMode\.storeId : null,\s*\)/,
  );
});

test('마감 띠의 문구는 지금 시각으로 판정한다(마감이 지나면 마감됐다고 쓴다)', () => {
  assert.match(heroSource, /const now = Date\.now\(\);/);
  assert.match(heroSource, /deadline=\{roundDeadline\(round, now, /);
  assert.doesNotMatch(source, /formatOrderCloseLabel\(/);
});

test('회차 조회 오류·이전 결과 안내는 useSaleRounds의 고객 문구 한 줄로 보이고 같은 뜻을 두 번 쓰지 않는다', () => {
  const roundDirectSource = source.slice(
    source.indexOf('function RoundDirectHome'),
    source.indexOf('function LegacyHomeProductList'),
  );
  // error는 useSaleRounds가 고객 문구로 바꿔 준다(원문은 그 훅의 테스트가 막는다).
  assert.equal(roundDirectSource.match(/\{error \?\? saleRoundsErrorMessage\(null\)\}/g)?.length, 2);
  assert.match(roundDirectSource, /지금은 이전에 불러온 회차 정보를 보여 드려요\./);
  assert.doesNotMatch(roundDirectSource, /판매 회차를 불러오지 못했습니다|이전 결과를 표시합니다/);
});

test('주문이 끝난 회차 아래에 받아 둔 회차 목록의 다음 회차 주문 시작을 한 줄로 안내한다', () => {
  const roundDirectSource = source.slice(
    source.indexOf('function RoundDirectHome'),
    source.indexOf('function LegacyHomeProductList'),
  );
  // 판정은 순수 함수(lib/round-next-notice)가 하고, 홈은 useSaleRounds가 이미 받은 rounds만 넘긴다.
  assert.match(roundDirectSource, /findNextRoundAfterClose\(rounds, currentRound, Date\.now\(\)\)/);
  assert.match(roundDirectSource, /formatNextRoundNotice\(nextRound\)/);
  // 안내는 마감 띠 바로 다음에 둔다.
  inOrder(heroSource.slice(heroSource.indexOf('<section')), [
    '<DeadlineStrip',
    '{nextRoundNotice}',
    '<details',
  ]);
  // 카카오 채널 추가는 기존 컴포넌트를 open-alert 토글 아래에서만 다시 쓴다. 주문을 받는 중이 아니면 늘 보인다
  // (시작 전·자리가 참·마감·회차 없음). 자리가 차서 못 산 손님이 다음 소식을 볼 곳이 없던 것을 막는다.
  assert.match(
    roundDirectSource,
    /const canOrderNow = currentRound !== null && roundPhase\(currentRound, Date\.now\(\)\) === 'open';/,
  );
  assert.match(
    roundDirectSource,
    /isFeatureOn\('open-alert'\) && !canOrderNow && \(\s*<div className="mb-4">\s*<KakaoChannelCta \/>/,
  );
});

test('PC 홈 첫 구역은 본문 안에 머물고 불러오는 중 자리도 같은 틀을 쓴다', () => {
  // 화면 끝까지 닿는 사진을 만들던 음수 여백·화면 폭 계산을 쓰지 않는다.
  assert.doesNotMatch(heroSource, /100vw\)\/2|pc:mr-\[/);
  assert.match(heroSource, /max-w-\[1280px\] pc:grid [^']*pc:items-center pc:px-14/);
  assert.match(heroSource, /pc:min-\[1200px\]:grid-cols-\[minmax\(0,1fr\)_620px\]/);
  assert.match(heroSource, /pc:aspect-\[3\/2\]/);
  for (const name of ['HERO_FRAME', 'HERO_MEDIA', 'HERO_PHOTO', 'HERO_NOTE', 'HERO_TEXT']) {
    assert.match(skeletonSource, new RegExp(`\\$?\\{${name}\\}`), name);
  }
});
