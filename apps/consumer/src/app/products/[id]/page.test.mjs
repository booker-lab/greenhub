import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./ProductDetailClient.tsx', import.meta.url), 'utf8');
const detailSource = await readFile(
  new URL('./_components/RoundProductDetail.tsx', import.meta.url),
  'utf8',
);
const serverPageSource = await readFile(new URL('./page.tsx', import.meta.url), 'utf8');
const serverDataSource = await readFile(new URL('./product-server.ts', import.meta.url), 'utf8');
const layoutSource = await readFile(new URL('./layout.tsx', import.meta.url), 'utf8');

test('round 쿼리는 단일 문자열만 허용하고 임의 기본 회차를 만들지 않는다', () => {
  // 상품 화면은 정적(ISR)이라 회차 쿼리는 서버가 아니라 브라우저 주소에서 읽는다.
  assert.match(source, /function readRoundId\(values: string\[\]\)/);
  assert.match(source, /if \(values\.length !== 1\) return null;/);
  assert.match(source, /const roundId = readRoundId\(searchParams\.getAll\('round'\)\);/);
  assert.doesNotMatch(serverPageSource, /searchParams/);
  assert.match(source, /value\.trim\(\)/);
  assert.match(source, /value\.length/);
  assert.doesNotMatch(source, /round-(?:open|current|default)/);
});

test('공개 상품 storeId와 공개 스토어 salesMode로 상세 경로를 분기한다', () => {
  assert.match(source, /fetch\(`\$\{API_URL\}\/products\/\$\{encodeURIComponent\(id\)\}`/);
  assert.match(source, /product\.storeId/);
  assert.match(source, /fetchPublicStoreProfile\(storeId\)/);
  assert.match(source, /normalizeSalesMode/);
  assert.match(source, /salesMode !== 'round_direct'/);
});

test('공개 회차 정본으로 상품과 스토어 관계를 모두 검증한다', () => {
  assert.match(source, /useSaleRounds\(/);
  assert.match(source, /currentRound/);
  assert.match(source, /pastRounds/);
  // 목록은 최근 지난 회차만 담으므로, 주소의 회차가 목록에 없으면 그 회차만 따로 읽는다.
  assert.match(source, /usePublicSaleRound\(product\.storeId, unlistedRoundId\)/);
  // 그 회차를 읽지 못한 것은 없는 상품이 아니므로 다시 시도하게 한다.
  assert.match(
    source,
    /if \(unlistedRound\.status === 'error'\) \{[\s\S]*?<LoadFailureBody\s+message=\{unlistedRound\.error\}\s+onRetry=\{unlistedRound\.refetch\}/,
  );
  assert.match(source, /round\.storeId !== product\.storeId/);
  assert.match(source, /item\.roundId === round\.id/);
  assert.match(source, /item\.storeId === product\.storeId/);
  assert.match(source, /item\.productId === product\.id/);
  assert.match(source, /item\.status !== 'HIDDEN'/);
});

test('유효한 회차 상품을 현재와 마감 상태로 구분해 상세 경계에 전달한다', () => {
  assert.match(source, /state: RoundProductState;/);
  // 현재(판매 중·판매 예정)·마감 구분은 공용 판정(lib/round-product-state)이 현재 시각으로 한다.
  assert.match(
    source,
    /import \{ type RoundProductState, resolveRoundProductAvailability \} from '@\/lib\/round-product-state';/,
  );
  assert.match(source, /resolveRoundProductAvailability\(round, item, Date\.now\(\)\)/);
  assert.match(source, /roundProduct=\{roundProduct\}/);
  assert.match(detailSource, /data-round-state=\{state\}/);
});

test('판매 모드와 회차 확인 전에는 상세 본문을 노출하지 않고 legacy 구성을 보존한다', () => {
  const loadingGuardPosition = source.indexOf("detail.status !== 'ready'");
  const storeGuardPosition = source.indexOf("storeMode.status !== 'ready'");
  const roundGuardPosition = source.indexOf("saleRounds.status === 'loading'");
  const legacyContentPosition = source.indexOf('<LegacyProductDetail product={product}');
  const roundDetailContentPosition = source.indexOf('<RoundProductDetail\n');

  assert.ok(loadingGuardPosition >= 0);
  assert.ok(storeGuardPosition >= 0);
  assert.ok(roundGuardPosition >= 0);
  assert.ok(legacyContentPosition >= 0);
  assert.ok(roundDetailContentPosition >= 0);
  assert.ok(loadingGuardPosition < legacyContentPosition);
  assert.ok(storeGuardPosition < legacyContentPosition);
  assert.ok(roundGuardPosition < roundDetailContentPosition);

  assert.match(
    source,
    /<ProductImages images=\{product\.images \?\? \[\]\} name=\{product\.name\} \/>/,
  );
  assert.match(source, /<ProductInfo product=\{product\} variety=\{variety\} \/>/);
  assert.match(source, /<ProductActions product=\{product\} \/>/);

  // 상세 진입·판매 모드 분기·legacy 본문은 다른 경로로 이동하지 않는다.
  // 유일한 이동은 round_direct 상세가 같은 경로에 연결 회차 쿼리를 남기는 replace다.
  const pageStart = source.indexOf('export default function ProductDetailClient');
  const contentStart = source.indexOf('function LegacyProductDetail(');
  const contentEnd = source.indexOf('function RoundDirectProductDetail(', contentStart);
  assert.ok(pageStart >= 0 && contentStart >= 0 && contentEnd > contentStart);
  assert.doesNotMatch(source.slice(pageStart), /router\.(?:push|replace)/);
  assert.doesNotMatch(source.slice(contentStart, contentEnd), /router\.(?:push|replace)/);
  const navigations = source.match(/router\.(?:push|replace)\(/g) ?? [];
  assert.equal(navigations.length, 1);
  assert.match(
    source,
    /router\.replace\(`\$\{pathname\}\?\$\{query\.toString\(\)\}\$\{window\.location\.hash\}`, \{ scroll: false \}\)/,
  );
});

test('상품 상세 mount는 기존 당근 유입 캡처 함수를 호출한다', () => {
  const start = source.indexOf('export default function ProductDetailClient');
  const pageSource = source.slice(start);

  assert.notEqual(start, -1);
  assert.match(source, /import \{ captureAcquisition \} from '@\/lib\/acquisition'/);
  assert.match(pageSource, /useEffect\(\(\) => \{\s*captureAcquisition\(\);\s*\}, \[\]\);/s);
});

test('round 없이 들어온 상품 주소는 공개 현재 회차에 그 상품이 있을 때만 그 회차로 잇는다', () => {
  assert.match(
    source,
    /function findCurrentRoundIdForProduct\(product: Product, currentRound: PublicSaleRound \| null\)/,
  );
  assert.match(source, /resolveRoundProduct\(product, currentRound\.id, currentRound, \[\]\)/);
  assert.match(source, /!roundId && roundsSettled/);
  assert.match(source, /const effectiveRoundId = roundId \?\? linkedRoundId;/);
  assert.match(source, /query\.set\('round', linkedRoundId\)/);
  assert.match(source, /이번 회차에서 판매하지 않는 상품이에요\./);
  assert.match(source, /이번 주 상품 보기/);
  assert.doesNotMatch(source, /유효한 판매 회차가 지정되지 않았습니다/);
});

test('회차에 없는 상품은 사진·이름·품종 설명을 보이되 원래 가격·구매 버튼 없이 이번 주 상품 안내를 둔다', () => {
  const start = source.indexOf('function RoundUnavailableProductDetail(');
  const end = source.indexOf('function LegacyProductDetail(');
  assert.ok(start !== -1 && end > start);
  const block = source.slice(start, end);
  assert.match(block, /<RoundProductPhotos /);
  assert.match(block, /\{product\.name\}/);
  assert.match(block, /<FlowerIntro flower=\{sections\.flower\}/);
  assert.doesNotMatch(block, /product\.content/);
  assert.match(block, /href="\/"/);
  assert.doesNotMatch(block, /ProductActions/);
  assert.doesNotMatch(block, /product\.price/);
});

test('서버 단서로 상품·매장·품종 조회를 함께 시작하되, 화면은 최신 상품으로만 그린다', () => {
  // 서버 화면은 메타데이터와 같은 요청 안의 상품 조회를 재사용해 매장·품종 ID만 넘긴다.
  assert.doesNotMatch(serverPageSource, /'use client'/);
  assert.match(serverPageSource, /loadProductHint\(id\)/);
  assert.match(serverPageSource, /<ProductDetailClient id=\{id\} hint=\{hint\} \/>/);
  // 빌드 때 미리 만드는 상품 없이, 처음 열릴 때 만들어 재검증 주기마다 다시 만든다(ISR).
  assert.match(
    serverPageSource,
    /export async function generateStaticParams\(\)[\s\S]*?\{\s*return \[\];\s*\}/,
  );
  assert.match(serverDataSource, /export const fetchCachedProduct = cache\(/);
  assert.match(layoutSource, /fetchCachedProduct\(id\)/);
  assert.match(
    serverDataSource,
    /storeId: optionalId\(product\.storeId\),\s*varietyId: optionalId\(product\.varietyId\)/,
  );

  // 다른 상품의 단서는 쓰지 않는다.
  assert.match(source, /const validHint = hint\?\.id === id \? hint : null;/);
  // 매장 판매 방식은 단서로 먼저 읽고, 최신 상품이 오면 그 매장으로 다시 맞춘다.
  assert.match(
    source,
    /useStoreMode\(readyProduct\?\.storeId \?\? validHint\?\.storeId \?\? null\)/,
  );
  assert.match(source, /storeMode\.storeId !== product\.storeId/);
  // 품종도 함께 읽고, 최신 상품의 품종이 다르면 다시 읽는다.
  assert.match(source, /product\.varietyId === hintVarietyId && hintedVariety/);
  assert.match(source, /await fetchVariety\(product\.varietyId, controller\.signal\)/);
  // 상품 본문은 여전히 브라우저가 새로 읽은 상품으로만 그린다.
  assert.match(source, /fetchProduct\(id, controller\.signal\)/);
});

test('서버 단서의 매장으로 회차 조회를 상품·판매 방식 조회와 함께 시작한다', () => {
  const start = source.indexOf('export default function ProductDetailClient');
  const pageSource = source.slice(start);
  assert.match(pageSource, /if \(hintStoreId\) void loadPublicSaleRoundsState\(hintStoreId\);/);
  // 회차 화면은 같은 공유 요청(loadPublicSaleRoundsState)을 쓰는 useSaleRounds로 읽는다.
  assert.match(source, /const saleRounds = useSaleRounds\(product\.storeId\);/);
});

test('회차 조회 오류·이전 결과 안내는 useSaleRounds의 고객 문구 한 줄로 보이고 같은 뜻을 두 번 쓰지 않는다', () => {
  const start = source.indexOf('function RoundDirectProductDetail(');
  const end = source.indexOf('export default function ProductDetailClient');
  assert.ok(start !== -1 && end > start);
  const block = source.slice(start, end);
  // error는 useSaleRounds가 고객 문구로 바꿔 준다(원문은 그 훅의 테스트가 막는다).
  // 오류 화면·이전 결과로 회차를 못 찾은 안내·이전 결과 띠, 세 곳 모두 이 한 줄만 쓴다.
  assert.equal(
    block.match(/\{saleRounds\.error \?\? saleRoundsErrorMessage\(null\)\}/g)?.length,
    3,
  );
  assert.doesNotMatch(block, /\{saleRounds\.error && \(/);
  assert.match(block, /지금은 이전에 불러온 회차 정보를 보여 드려요\./);
  assert.doesNotMatch(block, /판매 회차를 불러오지 못했습니다|이전 결과를 표시합니다/);
});

// 화면에 보이는 글자(문자열·템플릿 리터럴, JSX 글자)를 모은다. 주석은 AST에 없으므로 빠지고,
// API 응답 원문은 리터럴이 아니므로 검사 대상이 아니다(주문 상세 _client.test.mjs와 같은 방식).
function collectScreenStrings(text, fileName) {
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const strings = [];
  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      strings.push(node.text);
    } else if (ts.isJsxText(node)) {
      const value = node.getText().trim();
      if (value) strings.push(value);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return strings;
}

test('상품 상세 화면 문구는 해요체로 통일하고 합니다체·내부 용어가 다시 들어오지 않는다', () => {
  const strings = collectScreenStrings(source, 'ProductDetailClient.tsx');
  // 수집이 실제로 동작하는지 확인한다(해요체 안내가 잡혀야 한다).
  assert.ok(strings.includes('이 상품을 파는 회차를 찾지 못했어요.'));
  assert.ok(strings.includes('상품 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'));
  assert.ok(strings.includes('판매 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'));
  assert.deepEqual(
    strings.filter((value) => /니다|니까|십시오|서버/.test(value)),
    [],
  );
  // '공개 판매 회차'처럼 판매 설정 용어를 손님에게 보이지 않는다.
  assert.deepEqual(
    strings.filter((value) => /[가-힣]/.test(value) && /공개/.test(value)),
    [],
  );
});
