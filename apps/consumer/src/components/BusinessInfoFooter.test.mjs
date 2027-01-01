import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const componentPath = join(testDirectory, 'BusinessInfoFooter.tsx');
const businessInfoPath = join(testDirectory, '..', 'lib', 'publicBusinessInfo.ts');

function loadComponentSource() {
  return readFileSync(componentPath, 'utf8');
}

function loadBusinessInfoSource() {
  return readFileSync(businessInfoPath, 'utf8');
}

test('공개 사업자 정본을 빠짐없이 렌더링한다', () => {
  const source = `${loadComponentSource()}\n${loadBusinessInfoSource()}`;
  const requiredValues = [
    '그린러브',
    '디어 오키드',
    '조정연',
    '505-28-01702',
    '010-4452-2104',
    '경기도 이천시 백사면 도지리 543-2',
    'support@greenlove.co.kr',
    'Vercel Inc.',
    '09:00~18:00 (점심시간 12:00~13:00)',
  ];

  for (const value of requiredValues) {
    assert.match(source, new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('운영 관계 문장은 상단 정본에만 유지하고 footer에서 반복하지 않는다', () => {
  const componentSource = loadComponentSource();
  const businessInfoSource = loadBusinessInfoSource();

  assert.match(
    businessInfoSource,
    /그린러브는 디어 오키드가 운영하는 화훼 쇼핑몰입니다\./,
  );
  assert.doesNotMatch(
    componentSource,
    /PUBLIC_BUSINESS_INFO\.relationship/,
  );
});

test('접근 가능한 footer와 공개 사업자 정보 및 고객센터 링크를 제공한다', () => {
  const componentSource = loadComponentSource();
  const businessInfoSource = loadBusinessInfoSource();

  assert.match(componentSource, /<footer/);
  assert.match(componentSource, /사업자 정보/);
  assert.match(componentSource, /PUBLIC_BUSINESS_INFO\.address/);
  assert.match(componentSource, /PUBLIC_BUSINESS_INFO\.hostingProvider/);
  assert.match(componentSource, /PUBLIC_BUSINESS_INFO\.supportHours/);
  assert.match(businessInfoSource, /phoneHref: 'tel:01044522104'/);
  assert.match(businessInfoSource, /emailHref: 'mailto:support@greenlove\.co\.kr'/);
  assert.match(componentSource, /href=\{PUBLIC_BUSINESS_INFO\.phoneHref\}/);
  assert.match(componentSource, /href=\{PUBLIC_BUSINESS_INFO\.emailHref\}/);
});

test('좁은 화면에서 긴 사업자 정보가 안전하게 줄바꿈된다', () => {
  const componentSource = loadComponentSource();

  assert.match(componentSource, /flexWrap: 'wrap'/);
  assert.match(componentSource, /overflowWrap: 'anywhere'/);
  assert.match(componentSource, /aria-labelledby="business-info-title"/);
  assert.doesNotMatch(componentSource, /['"]use client['"]/);
});

test('홈 밖의 상품·결제 화면에도 사업자 정보 footer를 붙인다(PG·카드사 입점 심사 요건)', () => {
  for (const layout of ['../app/products/[id]/layout.tsx', '../app/checkout/layout.tsx']) {
    const source = readFileSync(join(testDirectory, layout), 'utf8');
    assert.match(source, /import BusinessInfoFooter from '@\/components\/BusinessInfoFooter';/, layout);
    assert.ok(source.indexOf('{children}') < source.indexOf('<BusinessInfoFooter />'), layout);
  }
});

test('확정되지 않은 외부 증거는 노출하지 않는다', () => {
  const source = `${loadComponentSource()}\n${loadBusinessInfoSource()}`;

  assert.doesNotMatch(source, /naver\.(?:me|com)/i);
});

test('사업자등록번호 옆에서 공정거래위원회 사업자정보를 확인할 수 있다', () => {
  const componentSource = loadComponentSource();
  const businessInfoSource = loadBusinessInfoSource();

  const number = /registrationNumber: '([\d-]+)'/.exec(businessInfoSource)[1].replaceAll('-', '');
  assert.ok(
    businessInfoSource.includes(
      `ftcVerifyUrl: 'https://www.ftc.go.kr/bizCommPop.do?wrkr_no=${number}'`,
    ),
  );
  assert.match(
    componentSource,
    /<a\s+href=\{PUBLIC_BUSINESS_INFO\.ftcVerifyUrl\}\s+target="_blank"\s+rel="noopener noreferrer"[\s\S]*?사업자정보 확인\s*<\/a>/,
  );
});

test('통신판매업 신고번호는 번호가 있을 때만 그린다', () => {
  const componentSource = loadComponentSource();
  const businessInfoSource = loadBusinessInfoSource();

  // 신고 전에는 빈 값이고, 신고 뒤에는 정본 한 줄만 바꾸면 footer에 나온다.
  assert.match(businessInfoSource, /mailOrderRegistrationNumber: '[^']*' as string/);
  assert.match(
    componentSource,
    /\{PUBLIC_BUSINESS_INFO\.mailOrderRegistrationNumber \? \([\s\S]*통신판매업 신고번호[\s\S]*\) : null\}/,
  );
});

test('사업자 정보 다음에 공개 법적 고지 링크를 충분한 터치 영역으로 제공한다', () => {
  const source = loadComponentSource();

  assert.match(source, /href="\/privacy"/);
  assert.match(source, />\s*개인정보처리방침\s*</);
  assert.match(source, /href="\/terms"/);
  assert.match(source, />\s*이용약관\s*</);
  assert.match(source, /aria-label="법적 고지"/);
  assert.match(source, /minHeight: 'var\(--touch-target\)'/);
});

const escrowMarkPath = join(testDirectory, '..', '..', 'public', 'images', 'kb-escrow-mark.gif');

test('KB에스크로이체 구매안전서비스 확인 링크 정본을 둔다', () => {
  const businessInfoSource = loadBusinessInfoSource();

  assert.match(businessInfoSource, /escrow: \{/);
  assert.match(businessInfoSource, /okbfex\.kbstar\.com\/quics\?page=C021590/);
  assert.match(businessInfoSource, /mHValue=da53475d2a0b3ac6d609b85c86745b67/);
});

test('구매안전서비스 마크는 새 탭 일반 링크로 열고 안내 문구를 함께 보인다', () => {
  const componentSource = loadComponentSource();

  assert.match(componentSource, /href=\{PUBLIC_BUSINESS_INFO\.escrow\.verifyUrl\}/);
  assert.match(componentSource, /src=\{PUBLIC_BUSINESS_INFO\.escrow\.markImage\}/);
  assert.match(componentSource, /target="_blank"/);
  assert.match(componentSource, /rel="noopener noreferrer"/);
  assert.match(componentSource, /alt="KB에스크로이체 인증마크"/);
  assert.match(
    componentSource,
    /고객님은 안전거래를 위해 현금 등으로 결제 시 저희 쇼핑몰에서 가입한 KB국민은행의 구매안전서비스를 이용하실 수 있습니다\./,
  );
});

test('구매안전서비스 마크는 서버 컴포넌트에서 로컬 이미지로만 그린다', () => {
  const source = `${loadComponentSource()}\n${loadBusinessInfoSource()}`;

  assert.doesNotMatch(source, /['"]use client['"]/);
  assert.doesNotMatch(source, /window\.open/);
  assert.doesNotMatch(source, /img\d*\.kbstar\.com/);
  assert.match(loadBusinessInfoSource(), /markImage: '\/images\/kb-escrow-mark\.gif'/);
  assert.ok(existsSync(escrowMarkPath), 'public/images/kb-escrow-mark.gif가 있어야 한다');
});

const termsPagePath = join(testDirectory, '..', 'app', 'terms', 'page.tsx');

test('취소·환불 안내 링크는 이용약관의 취소·환급 조로 바로 이동한다(UX 감사 C-25)', () => {
  const footerSource = loadComponentSource();
  const termsSource = readFileSync(termsPagePath, 'utf8');

  // 법적 고지 줄 안에 링크를 둔다.
  const navStart = footerSource.indexOf('aria-label="법적 고지"');
  const navEnd = footerSource.indexOf('</nav>', navStart);
  assert.ok(navStart >= 0 && navEnd > navStart, '법적 고지 nav가 있어야 한다');
  const navSource = footerSource.slice(navStart, navEnd);
  const linkMatch = navSource.match(/<Link href="\/terms#([a-z-]+)"[^>]*>\s*취소·환불 안내\s*</);
  assert.ok(linkMatch, '법적 고지 줄에 /terms#<앵커>로 가는 "취소·환불 안내" 링크가 있어야 한다');
  const anchor = linkMatch[1];
  assert.equal(anchor, 'refund');

  // 앵커는 약관에서 한 조에만 달리고, 그 조는 청약철회·환급을 다루는 조다.
  const anchorUses = termsSource.match(new RegExp(`id="${anchor}"`, 'g')) ?? [];
  assert.equal(anchorUses.length, 1, `약관에 id="${anchor}"가 정확히 한 번 있어야 한다`);
  const sectionMatch = termsSource.match(
    new RegExp(`<Section id="${anchor}" title="(제\\d+조 [^"]+)">([\\s\\S]*?)</Section>`),
  );
  assert.ok(sectionMatch, `id="${anchor}"는 약관 조(Section)에 달려야 한다`);
  assert.equal(sectionMatch[1], '제8조 소비자 취소와 환급');
  assert.match(sectionMatch[2], /청약철회/);
  assert.match(sectionMatch[2], /환불/);

  // Section은 받은 id를 조 제목(h2)에 달고, 도착한 제목이 화면 위에 붙지 않게 여백을 둔다.
  assert.match(termsSource, /<h2 id=\{id\} style=\{id \? anchoredHeadingStyle : headingStyle\}>/);
  assert.match(termsSource, /scrollMarginTop: 'calc\(24px \+ env\(safe-area-inset-top\)\)'/);
});

test('PC에서는 왼쪽 고객센터, 오른쪽 약관·사업자 정보로 나누고 문의 버튼을 내용 폭으로 둔다', () => {
  const source = loadComponentSource();
  assert.match(source, /pc:grid pc:grid-cols-\[344px_minmax\(0,1fr\)\]/);
  assert.match(source, /'flex-1 pc:w-\[168px\] pc:flex-none'/);
  // 폭과 상관없이 읽는 순서는 같다.
  const order = [
    '>고객센터<',
    '전화 문의',
    '이메일 문의',
    '이용약관',
    ' id="business-info-title"',
    '{ESCROW_NOTICE}',
    '© Green Love',
  ];
  const positions = order.map((label) => source.indexOf(label));
  assert.ok(positions.every((position) => position >= 0), `빠진 항목: ${order[positions.indexOf(-1)]}`);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
});
