import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PRIVACY_EFFECTIVE_AT_MS,
  PRIVACY_EFFECTIVE_DATE,
  PRIVACY_EFFECTIVE_MONTH_DAY,
  PRIVACY_PREVIOUS_END_DATE,
  TERMS_EFFECTIVE_DATE,
  TERMS_PREVIOUS_END_DATE,
} from '../lib/privacyPolicyRevision.ts';
import {
  MINOR_CANCEL_NOTICE,
  REDELIVERY_FEE_NOTICE,
  REFUND_DEADLINE_NOTICE,
  WEATHER_DELAY_NOTICE,
} from '../lib/purchase-notices.ts';

const appDirectory = dirname(fileURLToPath(import.meta.url));
const consumerSourceDirectory = join(appDirectory, '..');

function loadSource(...segments) {
  return readFileSync(join(consumerSourceDirectory, ...segments), 'utf8');
}

function normalizeWhitespace(source) {
  return source.replace(/\s+/g, ' ');
}

test('법적 문서 공통 셸은 공개 Server Component와 접근 가능한 이동 링크를 제공한다', () => {
  const source = loadSource('components', 'LegalDocumentPage.tsx');

  assert.doesNotMatch(source, /['"]use client['"]/);
  assert.match(source, /href="\/"/);
  assert.match(source, /aria-label="법적 문서"/);
  assert.match(source, /paddingBottom/);
  assert.match(source, /PUBLIC_BUSINESS_INFO/);
});

test('개인정보처리방침은 파일럿의 실제 처리 흐름과 권리 행사 정보를 고지한다', () => {
  const source = normalizeWhitespace(
    `${loadSource('app', 'privacy', 'page.tsx')}\n${loadSource('lib', 'publicBusinessInfo.ts')}`,
  );
  const requiredPhrases = [
    '개인정보처리방침',
    '디어 오키드',
    'effectiveDate={PRIVACY_EFFECTIVE_DATE}',
    '이 방침은 {PRIVACY_EFFECTIVE_DATE}부터 시행합니다',
    '이번 개정 전 공개본의 시행일은 2026년 11월 28일',
    '그 전은 2026년 11월 8일',
    // 배송 요청사항(2026-12-24 사용자 결정 Q71·Q72)
    '배송 요청사항(받는 분 성함·연락처, 선물 문구, 공동현관 출입 방법 등 이용자가 직접 적은 내용), 포장 라벨 문구, 택 문구',
    '결제 화면에 적은 배송지·연락처·배송 요청사항·포장 라벨 문구·택 문구',
    '배송 요청사항은 선택 항목이며 적지 않아도 주문할 수 있습니다. 공동현관 출입 방법은 배송에만 씁니다.',
    '배송 요청사항: 배송 완료 또는 주문 취소 후 90일. 분쟁이 있으면 끝날 때까지',
    '이번 개정은 결제 화면의 배송 요청사항을 처리 항목에 더하고, 보관 기간과 볼 수 있는 사람을 밝힙니다.',
    '그린러브 웹사이트와 연결된 그린러브 서버에 적용됩니다',
    // 코드와 맞춘 사실 세 가지(2026-12-24 사용자 결정 Q80)
    '배송 담당자는 배정된 회차 주문의 이름·주소·상품·상태와 단계별 연락정보, 배송 요청사항을 처리합니다. 배정되기 전에는 상품·상태와 동 단위의 대략적인 위치만 봅니다.',
    '알림 발송 기록(받는 번호와 내용): 생성 후 90일',
    '배송 요청사항, 배송 완료 사진과 알림 발송 기록을 뺀 나머지 주문 관련 정보는',
    // 후기·배송 사진·다음 회차 알림 신청의 항목과 보관 기간
    '배송 완료 사진(문 앞 등 배송한 곳이 찍힐 수 있음)',
    '후기 본문·별점·사진·가린 이름·작성 시각은 상품 화면에서 누구나 볼 수 있습니다.',
    '신청한 상품·매장, 이용자 식별자와 신청 시각을 처리합니다. 현재 이 신청으로 알림을 보내지는 않습니다.',
    '배송 완료 사진: 저장한 날부터 90일. 분쟁이 있으면 끝날 때까지',
    '후기(본문·별점·사진·가린 이름): 이용자가 지울 때까지.',
    '다음 회차 알림 신청: 신청을 취소하거나 회원에서 탈퇴할 때까지',
    '후기, 배송 완료 사진, 다음 회차 알림 신청의 항목과 보관 기간, 브라우저 저장소에 남는 항목도 더합니다.',
    '알림 발송 기록의 보유 기간과 배송 담당자가 배정되기 전에 보는 범위도 함께 밝힙니다',
    // 홍보 확인·채널 소식(2026-12-26 사용자 결정 Q139)과 기사 휴대폰의 배송표(2026-12-30 사용자 결정 Q149)
    '유입 경로 스냅샷도 주문 운영과 문의 대응, 어떤 홍보가 도움이 됐는지 확인하기 위해 처리할 수 있습니다',
    '카카오톡 채널을 추가하신 분께는 카카오톡으로 판매 회차 소식을 보낼 수 있습니다. 채널을 차단하거나 삭제하면 받지 않습니다.',
    '배송 담당자의 휴대폰에는 배송하는 날의 배송지 정보(이름, 주소, 전화번호, 상품, 요청사항, 담당자가 적은 메모)를 암호화해 배송이 끝날 때까지, 길어도 12시간 보관합니다. 앱이 꺼져 있으면 다음에 열 때 지웁니다.',
    '유입 경로를 쓰는 목적, 카카오톡 채널로 보내는 판매 회차 소식, 배송 담당자의 휴대폰에 두는 배송지 정보도 더합니다',
    '로그인 갱신 토큰 기본 30일',
    '디어 오키드 내부 판매 담당자 1명과 디어 오키드 배송 담당자 1명이',
    '개인정보 보호책임자: {PUBLIC_BUSINESS_INFO.representative}',
    '회원 탈퇴는 마이페이지의',
    '진행 중인 주문이 있으면 그 주문이 끝난 뒤 탈퇴할 수 있습니다',
    '카카오 로그인 연결 해제도 함께 요청하며',
    '주문·결제 기록(주문 당시 받는 분 이름·연락처·주소 포함)은 위 법정 보존기간 동안 보관',
    '카카오맵',
    '카카오 로그인',
    '처리 목적',
    '보유 및 이용기간',
    '처리위탁',
    '국외 처리',
    'Railway Corporation',
    'Vercel Inc.',
    'PortOne',
    'ALIGO',
    '내부 판매 담당자',
    '배송 담당자',
    '그 밖의 선택 마케팅 동의를 새로 받거나 홍보 문자를 보내지 않습니다',
    '브라우저 저장소',
    '이용자의 권리',
    'support@greenlove.co.kr',
    '010-4452-2104',
  ];

  for (const phrase of requiredPhrases) {
    assert.match(source, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(source, /href="\/terms"/);
  assert.doesNotMatch(source, /마케팅 목적 쿠키를 사용합니다/);
  assert.doesNotMatch(source, /현재 상용 주문·결제·배송 서비스는 운영하지 않습니다/);
  assert.doesNotMatch(source, /자동으로 즉시 삭제/);
  assert.doesNotMatch(source, /회원 탈퇴 기능은 아직 제공하지 않으며/);
  assert.doesNotMatch(source, /consumer 웹|GreenLove API|consumer 갱신 토큰|MVP 사용자/);
  assert.doesNotMatch(source, /배송을 위해 공개된/);
});

test('이용약관은 파일럿의 주문·취소·배송 계약을 설명한다', () => {
  const source = normalizeWhitespace(
    `${loadSource('app', 'terms', 'page.tsx')}\n${loadSource('lib', 'publicBusinessInfo.ts')}`,
  );
  const requiredPhrases = [
    '이용약관',
    '디어 오키드',
    '이 약관은 {TERMS_EFFECTIVE_DATE}부터 시행합니다',
    '이번 개정 전 공개본의 시행일은 2026년 11월 1일',
    // 환불 기한·지연배상금, 미성년자 취소, 재배송비 금액
    '날)부터 3영업일 이내에 결제 금액을 환불합니다',
    '늦어진 기간에 대해 전자상거래법에서 정한 지연배상금을 지급합니다',
    '미성년자가 법정대리인의 동의 없이 상품을 산 경우에는 미성년자 본인이나 법정대리인이 구매를 취소할 수 있습니다',
    '고객 책임으로 다시 배송할 때의 재배송비는 10,000원이며, 이 금액을 넘겨 청구하지 않습니다',
    '주문을 접수하지 않고 결제 금액을 결제사업자를 통해 환불',
    '통제된 공개 파일럿',
    '경기도 이천시',
    'PortOne',
    '주문 접수',
    '주문 마감 전',
    '배송 보류',
    '재배송비',
    '결제사업자',
    '청약철회',
    '관할법원',
    'support@greenlove.co.kr',
  ];

  for (const phrase of requiredPhrases) {
    assert.match(source, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }

  assert.match(source, /href="\/privacy"/);
  assert.doesNotMatch(source, /교환[·ㆍ\s]*반품 불가/);
  assert.doesNotMatch(source, /공정거래위원회 표준약관/);
  assert.doesNotMatch(source, /consumer 웹|GreenLove API/);
  assert.doesNotMatch(source, /현재 상용 주문·결제·배송 서비스를 운영하지 않습니다/);
});

test('파일럿 거래성 주문 알림 8종은 선택 마케팅과 분리되어 공개된다', () => {
  const source = normalizeWhitespace(
    `${loadSource('app', 'terms', 'page.tsx')}\n${loadSource('app', 'privacy', 'page.tsx')}`,
  );
  // 공개 방침은 알림 8종을 알림 내역 화면과 같은 이름으로 적는다(2026-11-28 시행 개정부터). 내부 코드는 보이지 않는다.
  const transactionalNames = [
    '결제 완료',
    '상품 준비 중',
    '배송 시작',
    '배송 보류',
    '재배송비 결제 요청',
    '재배송 예정',
    '배송 완료',
    '주문 취소',
  ];

  for (const name of transactionalNames) {
    assert.match(source, new RegExp(`<li>${name}</li>`));
  }
  assert.doesNotMatch(loadSource('app', 'privacy', 'page.tsx'), /<li>ORDER_[A-Z_]+<\/li>/);
  assert.match(source, /현재 회차 직배송의 거래성 주문 알림은 다음 8종입니다/);

  assert.match(source, /거래성 알림/);
  assert.match(source, /선택 마케팅과 별개/);
});

test('개정 전 개인정보처리방침(2026-11-28 시행판)을 글자 그대로 보관하고 현재 방침에서 연결한다', () => {
  const archive = normalizeWhitespace(loadSource('app', 'privacy', '2026-11-28', 'page.tsx'));
  // 보관본은 당시 공개본 그대로라 시행일·용어·개정 설명이 당시 값이고, 이번에 더한 요청사항은 없다.
  assert.match(archive, /const EFFECTIVE_DATE = '2026년 11월 28일'/);
  assert.match(archive, /그린러브 consumer 웹과 연결된 GreenLove API에 적용됩니다/);
  assert.match(archive, /이번 개정은 거래성 주문 알림 8종을 내부 코드 대신/);
  assert.doesNotMatch(archive, /배송 요청사항/);
  assert.match(archive, /canonical: '\/privacy\/2026-11-28'/);
  assert.match(archive, /robots: \{ index: false, follow: true \}/);
  // 새 판은 시행 전에 게시하므로 직전 판은 시행일 전날까지 적용 중으로 안내한다. 날짜는 시행일 한 곳에서 나온다.
  assert.match(archive, /period=\{`2026년 11월 28일부터 \$\{PRIVACY_PREVIOUS_END_DATE\}까지`\}/);
  assert.match(archive, /nextEffectiveDate=\{PRIVACY_EFFECTIVE_DATE\} nextIsCurrent/);

  const current = normalizeWhitespace(loadSource('app', 'privacy', 'page.tsx'));
  assert.match(current, /<Section id="changes" title="10\. 방침의 변경">/);
  assert.match(
    current,
    /<a href="\/privacy\/2026-11-28">2026년 11월 28일 시행 개인정보처리방침<\/a>/,
  );
});

test('개정 전 이용약관(2026-11-01 시행판)을 보관하고 현재 약관에서 연결한다', () => {
  const archive = normalizeWhitespace(loadSource('app', 'terms', '2026-11-01', 'page.tsx'));
  assert.match(archive, /const EFFECTIVE_DATE = '2026년 11월 1일'/);
  assert.match(archive, /canonical: '\/terms\/2026-11-01'/);
  assert.match(archive, /robots: \{ index: false, follow: true \}/);
  assert.match(archive, /period=\{`2026년 11월 1일부터 \$\{TERMS_PREVIOUS_END_DATE\}까지`\}/);
  assert.match(archive, /nextEffectiveDate=\{TERMS_EFFECTIVE_DATE\} nextIsCurrent/);
  // 이번에 더한 내용은 보관본에 없다.
  assert.doesNotMatch(archive, /3영업일|미성년자|10,000원/);

  const current = normalizeWhitespace(loadSource('app', 'terms', 'page.tsx'));
  assert.match(current, /<Section id="changes" title="제4조 약관의 효력과 변경">/);
  assert.match(current, /<a href="\/terms\/2026-11-01">2026년 11월 1일 시행<\/a>/);
  assert.equal(TERMS_EFFECTIVE_DATE, PRIVACY_EFFECTIVE_DATE);
  assert.equal(TERMS_PREVIOUS_END_DATE, PRIVACY_PREVIOUS_END_DATE);
});

test('결제 전 고지는 상품·결제 화면이 같은 글을 쓰고 약관과 내용이 같다', () => {
  assert.match(REDELIVERY_FEE_NOTICE, /부재·주소 오류·수령 거부로 다시 배송하면 재배송비 10,000원/);
  assert.match(REFUND_DEADLINE_NOTICE, /3영업일 이내/);
  assert.match(REFUND_DEADLINE_NOTICE, /지연배상금/);
  assert.match(MINOR_CANCEL_NOTICE, /미성년자가 법정대리인 동의 없이 산 것은 본인이나 법정대리인이 취소할 수 있어요/);

  const checkout = loadSource('app', 'checkout', '_components', 'CheckoutForm.tsx');
  for (const name of [
    'WEATHER_DELAY_NOTICE',
    'REDELIVERY_FEE_NOTICE',
    'REFUND_DEADLINE_NOTICE',
    'MINOR_CANCEL_NOTICE',
  ]) {
    assert.match(checkout, new RegExp(`\\{${name}\\}`), name);
  }
  const product = loadSource('app', 'products', '[id]', '_components', 'RoundPurchasePanel.tsx');
  for (const name of ['WEATHER_DELAY_NOTICE', 'REDELIVERY_FEE_NOTICE']) {
    assert.match(product, new RegExp(`\\{${name}\\}`), name);
  }
});

// 겨울 새벽 배송은 꽃이 상할 수 있어 미룰 수 있다(DISCUSS_mvp_sales_focus.md §11). 받은 손님은 바로 안으로 들인다.
test('추위나 더위로 배송을 미룰 수 있다고 사기 전에 알리고, 받으면 바로 들이라고 알린다', () => {
  assert.match(WEATHER_DELAY_NOTICE, /추위나 더위로 호접란이 상할 수 있거나/);
  assert.match(WEATHER_DELAY_NOTICE, /배송이 연기될 수 있습니다/);
  assert.match(WEATHER_DELAY_NOTICE, /재배송비 없이 새 배송 일정을 안내합니다/);
  assert.match(
    loadSource('components', 'benchmark', 'OrderSuccessGuide.tsx'),
    /배송 완료 알림을 받으시면 바로 안으로 들여 주세요/,
  );
});

test('방침 시행일은 한 곳에서 정하고 표시 날짜를 모두 그 값에서 만든다', () => {
  assert.equal(PRIVACY_EFFECTIVE_AT_MS, Date.parse('2027-01-17T00:00:00+09:00'));
  assert.equal(PRIVACY_EFFECTIVE_DATE, '2027년 1월 17일');
  assert.equal(PRIVACY_EFFECTIVE_MONTH_DAY, '1월 17일');
  assert.equal(PRIVACY_PREVIOUS_END_DATE, '2027년 1월 16일');
  for (const segments of [
    ['app', 'privacy', 'page.tsx'],
    ['app', 'privacy', '2026-11-28', 'page.tsx'],
    ['app', 'terms', 'page.tsx'],
    ['app', 'terms', '2026-11-01', 'page.tsx'],
    ['components', 'PolicyChangeNotice.tsx'],
  ]) {
    assert.doesNotMatch(loadSource(...segments), /2027|1월 1[67]일/, segments.join('/'));
  }
});

test('방침 개정 안내는 시행 전에만 브라우저에서 보인다', () => {
  const source = loadSource('components', 'PolicyChangeNotice.tsx');

  // 홈은 정적으로 만들어지므로 날짜 판단은 브라우저에서 한다. 첫 HTML에는 없다.
  assert.match(source, /^'use client';/);
  assert.match(source, /useState\(false\)/);
  assert.match(source, /setVisible\(Date\.now\(\) < PRIVACY_EFFECTIVE_AT_MS\)/);
  assert.match(source, /href="\/privacy#changes"/);
  assert.match(source, /개인정보처리방침 개정\(\{PRIVACY_EFFECTIVE_MONTH_DAY\} 시행\)/);
  assert.match(source, /href="\/terms#changes"/);
  assert.match(source, /이용약관 개정\(\{PRIVACY_EFFECTIVE_MONTH_DAY\} 시행\)/);
  assert.match(source, /minHeight: 'var\(--touch-target\)'/);

  const footer = loadSource('components', 'BusinessInfoFooter.tsx');
  assert.match(footer, /import PolicyChangeNotice from '@\/components\/PolicyChangeNotice';/);
  assert.match(footer, /<PolicyChangeNotice \/>/);
});

test('더 이전 방침·약관 공개본도 글자 그대로 보관하고 현재 문서에서 연결한다', () => {
  const archives = [
    [
      'privacy',
      '2026-11-08',
      '2026년 11월 8일',
      '2026년 11월 8일부터 11월 27일까지',
      '2026년 11월 28일',
    ],
    [
      'privacy',
      '2026-11-01',
      '2026년 11월 1일',
      '2026년 11월 1일부터 11월 7일까지',
      '2026년 11월 8일',
    ],
    [
      'privacy',
      '2026-08-30',
      '2026년 8월 30일',
      '2026년 8월 30일부터 10월 31일까지',
      '2026년 11월 1일',
    ],
    [
      'privacy',
      '2026-08-19',
      '2026년 8월 19일',
      '2026년 8월 19일부터 8월 29일까지',
      '2026년 8월 30일',
    ],
    [
      'terms',
      '2026-08-30',
      '2026년 8월 30일',
      '2026년 8월 30일부터 10월 31일까지',
      '2026년 11월 1일',
    ],
    [
      'terms',
      '2026-08-19',
      '2026년 8월 19일',
      '2026년 8월 19일부터 8월 29일까지',
      '2026년 8월 30일',
    ],
  ];
  const current = {
    privacy: normalizeWhitespace(loadSource('app', 'privacy', 'page.tsx')),
    terms: normalizeWhitespace(loadSource('app', 'terms', 'page.tsx')),
  };
  for (const [doc, slug, effectiveDate, period, next] of archives) {
    const source = normalizeWhitespace(loadSource('app', doc, slug, 'page.tsx'));
    assert.match(source, new RegExp(`const EFFECTIVE_DATE = '${effectiveDate}'`), slug);
    assert.match(source, new RegExp(`canonical: '/${doc}/${slug}'`), slug);
    assert.match(source, /robots: \{ index: false, follow: true \}/, slug);
    assert.match(source, /<LegalArchiveNotice /, slug);
    assert.match(source, new RegExp(`currentHref="/${doc}"`), slug);
    assert.match(source, new RegExp(`period="${period}"`), slug);
    assert.match(source, new RegExp(`nextEffectiveDate="${next}"`), slug);
    assert.match(current[doc], new RegExp(`<a href="/${doc}/${slug}">`), `${doc} → ${slug}`);
  }
  // 보관본은 sitemap에 넣지 않는다(검색에는 현재 문서만).
  assert.doesNotMatch(loadSource('app', 'sitemap.ts'), /\/(privacy|terms)\/20/);
});

test('법적 문서 제목은 다른 손님 화면과 같은 명조 제목이다', () => {
  const source = loadSource('components', 'LegalDocumentPage.tsx');
  assert.match(source, /<h1 className="[^"]*text-\[34px\][^"]*" style=\{TITLE_STYLE\}>/);
  assert.doesNotMatch(source, /clamp\(1\.75rem/);
});

test('방침·약관(이전 판 포함)의 절 제목은 구역 제목 기준 명조 21px이다', () => {
  const pages = [
    ['privacy'],
    ['privacy', '2026-08-19'],
    ['privacy', '2026-08-30'],
    ['privacy', '2026-11-01'],
    ['privacy', '2026-11-08'],
    ['privacy', '2026-11-28'],
    ['terms'],
    ['terms', '2026-11-01'],
    ['terms', '2026-08-19'],
    ['terms', '2026-08-30'],
  ];
  for (const segments of pages) {
    assert.match(
      loadSource('app', ...segments, 'page.tsx'),
      /const headingStyle = \{[^}]*fontFamily: 'var\(--font-title\)',\s*fontSize: 21,/,
      segments.join('/'),
    );
  }
});
