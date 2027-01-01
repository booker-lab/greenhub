import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import * as purchaseNotices from '../../../lib/purchase-notices.ts';
import { createRenderer } from '../../../test-support/render.mjs';

const formSource = await readFile(new URL('./CheckoutForm.tsx', import.meta.url), 'utf8');
const pageSource = await readFile(new URL('../page.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(formSource, {
  compilerOptions: {
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'CheckoutForm.tsx',
}).outputText;

const optionsSource = await readFile(
  new URL('../../../lib/payment-method-options.ts', import.meta.url),
  'utf8',
);
const compiledOptions = ts.transpileModule(optionsSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'payment-method-options.ts',
}).outputText;

/** 채널 키 환경변수를 바꿔 가며 결제수단 선택지 모듈을 새로 평가한다. */
function loadPaymentMethodOptions(environment) {
  const keys = [
    'NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY',
    'NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY',
    'NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY',
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) {
      if (environment[key] === undefined) delete process.env[key];
      else process.env[key] = environment[key];
    }
    const optionsModule = { exports: {} };
    new Function('module', 'exports', compiledOptions)(optionsModule, optionsModule.exports);
    return optionsModule.exports;
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

const readinessSource = await readFile(
  new URL('../../../lib/payment-readiness.ts', import.meta.url),
  'utf8',
);
const readinessModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(readinessSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(readinessModule, readinessModule.exports);

const checkoutAddressSource = await readFile(
  new URL('../../../lib/checkout-address.ts', import.meta.url),
  'utf8',
);
const checkoutAddressModule = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(checkoutAddressSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(checkoutAddressModule, checkoutAddressModule.exports);

const formModule = { exports: {} };
const requireForTest = (specifier) => {
  if (specifier === 'react') {
    return {
      useEffect: () => {},
      useRef: (initial) => ({ current: initial }),
      useState: (initial) => [initial, () => {}],
    };
  }
  if (specifier === 'react/jsx-runtime') {
    return { Fragment: Symbol('Fragment'), jsx: () => null, jsxs: () => null };
  }
  if (specifier === '@/lib/fixed-bar-height') return {};
  if (specifier === '@/hooks/useCart') {
    return {
      isRoundCartItem: (item) =>
        typeof item?.roundId === 'string' &&
        typeof item?.roundItemId === 'string' &&
        item.roundPrice === item.price,
    };
  }
  if (
    specifier === '@greenhub/ui/components/alert' ||
    specifier === 'lucide-react' ||
    specifier === '@/components/ProductPhoto' ||
    specifier === '@/components/Button' ||
    specifier === '@/components/PageFrame' ||
    specifier === '@/components/PaymentMethodPicker' ||
    specifier === '@greenhub/ui/components/checkbox' ||
    specifier === '@greenhub/ui/components/field' ||
    specifier === '@greenhub/ui/components/input' ||
    specifier === '@/components/LoadingButton' ||
    specifier === '@greenhub/ui/components/textarea' ||
    specifier === '@greenhub/ui/lib/utils' ||
    specifier === '@/lib/touch-target'
  ) {
    return {};
  }
  if (specifier === '@greenhub/shared') return { ORDER_REQUEST_NOTE_MAX_LENGTH: 200 };
  // 벤치마킹 비교 기능(선물하기) 칸은 이 테스트에서 그리지 않는다.
  if (specifier === '@/components/benchmark/GiftFields') return { default: () => null };
  if (specifier === '@/components/benchmark/PackageLabelFields') return { default: () => null };
  if (specifier === '@/components/benchmark/TagTextFields') return { default: () => null };
  if (specifier === '@/lib/tag-text-fields') return {};
  if (specifier === '@/lib/payment-method-options') return loadPaymentMethodOptions({});
  if (specifier === '@/lib/payment-readiness') return readinessModule.exports;
  if (specifier === '@/lib/checkout-address') return checkoutAddressModule.exports;
  if (specifier === '@/lib/checkout-round-closed') return { checkoutErrorText: (text) => text };
  if (specifier === '@/lib/purchase-notices') return purchaseNotices;
  // 필수 고지의 배송 약속(회차 도착 시각). 값이 없으면 실제 모듈처럼 고정 문구를 돌려준다.
  if (specifier === '@/lib/round-schedule-label') {
    return {
      formatRoundDeliveryPromise: (value) =>
        typeof value === 'string'
          ? `${value} 도착까지 문 앞 배송`
          : '화요일 오전 문 앞 배송',
    };
  }
  throw new Error(`예상하지 못한 결제 폼 모듈 요청: ${specifier}`);
};
new Function('require', 'module', 'exports', compiled)(
  requireForTest,
  formModule,
  formModule.exports,
);

test('회차 배송 주소는 주소 선두의 이천시 행정구역 경계로 판정한다', () => {
  const { isIcheonDeliveryAddress } = formModule.exports;

  assert.equal(isIcheonDeliveryAddress('경기도 이천시 중리천로 1'), true);
  assert.equal(isIcheonDeliveryAddress('경기 이천시 창전동 1'), true);
  assert.equal(isIcheonDeliveryAddress('이천시 부발읍 1'), true);
  assert.equal(isIcheonDeliveryAddress('서울특별시 강남구 이천시로 1'), false);
  assert.equal(isIcheonDeliveryAddress('경기도 이천시청로 1'), false);
});

test('회차 폼은 배송 연락처와 이천시 배송 가능 주소를 명확히 구분한다', () => {
  assert.match(formSource, /배송 연락처/);
  assert.match(formSource, /이천시 배송 가능 주소/);
  assert.match(formSource, /주문·결제·배송 안내를 위한 정보성 연락/);
  assert.match(formSource, /isIcheonDeliveryAddress\(address\.address\)/);
});

test('회차 폼은 기상 연기와 청약철회 제한 및 계약 불이행 예외를 필수 고지한다', () => {
  assert.match(formSource, /필수 고지/);
  assert.match(formSource, /경기도 이천시 직접배송/);
  // 기상 연기 글은 상품 화면과 함께 쓴다(lib/purchase-notices).
  assert.match(formSource, /\{WEATHER_DELAY_NOTICE\}/);
  assert.match(purchaseNotices.WEATHER_DELAY_NOTICE, /재배송비 없이 새 배송 일정/);
  assert.match(formSource, /상품\s+가치가\s+현저히\s+감소/);
  assert.match(formSource, /표시·광고 또는 계약\s+내용과 다르게 이행된 경우/);
});

test('파일럿 회차 결제는 선택 마케팅 동의 UI와 주문 값을 사용하지 않는다', () => {
  assert.doesNotMatch(formSource, /마케팅 정보 수신 동의/);
  assert.doesNotMatch(formSource, /marketingConsent|onMarketingConsentChange/);
  assert.doesNotMatch(pageSource, /marketingConsent|marketingAgreedAt/);
  assert.match(formSource, /배송 연락처/);
  assert.match(formSource, /주문·결제·배송 안내를 위한 정보성 연락/);
});

test('회차 결제는 상품·가격·회차 변경 확인 전 차단하고 요약 변경 시 확인을 초기화한다', () => {
  // 확인 체크는 늘 필수라 조건문 대신 필수임이 드러나는 문구를 쓴다(C-03).
  assert.match(formSource, /주문 상품·수량·회차 가격을 확인했어요\(필수\)/);
  assert.match(formSource, /체크해야 결제할 수 있어요/);
  assert.match(formSource, /상품\s+정보가 바뀌면 체크가 풀려요/);
  assert.doesNotMatch(formSource, /상품 정보가 변경되면/);
  assert.match(formSource, /setRoundDetailsConfirmed\(false\)/);
  assert.match(formSource, /confirmationKey/);
  assert.match(pageSource, /상품·가격·회차 정보가 바뀌어 결제할 수 없어요/);
  assert.match(formSource, /conditionsMet\s*=\s*canPay\s*&&\s*!detailError\s*&&\s*\(!isRoundCheckout\s*\|\|/);
  assert.match(formSource, /disabled=\{!effectiveCanPay && !blockedByForm\}/);
});

test('Task 4.14 단일 회차 주문·결제와 완료 후 checkout_cart 삭제 계약을 보존한다', () => {
  const start = pageSource.indexOf('function RoundCartCheckoutContent');
  const end = pageSource.indexOf('function CartCheckoutContent', start);
  const roundCheckoutSource = pageSource.slice(start, end);

  assert.match(roundCheckoutSource, /usePayment\(\{/);
  assert.match(roundCheckoutSource, /roundItems: cartItems/);
  assert.doesNotMatch(roundCheckoutSource, /for \(const item of cartItems\)/);
  assert.match(roundCheckoutSource, /state !== 'done' \|\| !orderId/);
  // 삭제는 화면이 아니라 usePayment가 결제 성공 직후 한다(lib/paid-checkout-cleanup, usePayment.test.mjs가 실행해 본다).
  assert.doesNotMatch(roundCheckoutSource, /removeItem\('checkout_cart'\)/);
});

test('연락처 형식 오류는 칸을 벗어난 뒤에만 보여 준다', () => {
  assert.match(formSource, /onBlur=\{\(\) => setDeliveryPhoneTouched\(true\)\}/);
  assert.match(
    formSource,
    /error=\{deliveryPhoneTouched && deliveryPhoneError \? deliveryPhoneError : undefined\}/,
  );
});

test('채널 키가 있는 결제수단만 보이고, 첫 번째 선택지를 기본 결제수단으로 고른다', () => {
  const methodsOf = (loaded) => loaded.PAYMENT_METHOD_OPTIONS.map((option) => option.method);

  const kakaoOnly = loadPaymentMethodOptions({
    NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY: 'kakao-channel',
  });
  assert.deepEqual(methodsOf(kakaoOnly), ['kakaopay']);
  assert.equal(kakaoOnly.DEFAULT_PAYMENT_METHOD, 'kakaopay');

  // 카드 LIVE 채널이 먼저 열리면 카카오페이 키 없이 카드만으로 판다.
  const cardOnly = loadPaymentMethodOptions({
    NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY: 'card-channel',
  });
  assert.deepEqual(methodsOf(cardOnly), ['card']);
  assert.equal(cardOnly.DEFAULT_PAYMENT_METHOD, 'card');

  const kakaoAndCard = loadPaymentMethodOptions({
    NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY: 'kakao-channel',
    NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY: 'card-channel',
  });
  assert.deepEqual(methodsOf(kakaoAndCard), ['kakaopay', 'card']);
  assert.equal(kakaoAndCard.DEFAULT_PAYMENT_METHOD, 'kakaopay');

  const withAll = loadPaymentMethodOptions({
    NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY: 'kakao-channel',
    NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY: 'naver-channel',
    NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY: 'card-channel',
  });
  assert.deepEqual(methodsOf(withAll), ['kakaopay', 'naverpay', 'card']);
});

test('채널 키가 하나도 없으면(설정 누락) 예전처럼 카카오페이만 보여 결제 시점에 멈추게 둔다', () => {
  const none = loadPaymentMethodOptions({});
  assert.deepEqual(
    none.PAYMENT_METHOD_OPTIONS.map((option) => option.method),
    ['kakaopay'],
  );
  assert.equal(none.DEFAULT_PAYMENT_METHOD, 'kakaopay');
});

test('결제 화면 세 곳은 기본 결제수단을 고정하지 않고 선택지의 첫 번째를 쓴다', () => {
  assert.doesNotMatch(pageSource, /useState<PaymentMethod>\('kakaopay'\)/);
  assert.equal(pageSource.match(/useState<PaymentMethod>\(DEFAULT_PAYMENT_METHOD\)/g)?.length, 3);
});

test('결제 버튼 문구는 고른 결제수단을 따른다', async () => {
  const { paymentButtonLabel } = loadPaymentMethodOptions({});
  assert.equal(paymentButtonLabel('kakaopay'), '카카오페이로 결제하기');
  assert.equal(paymentButtonLabel('naverpay'), '네이버페이로 결제하기');
  assert.equal(paymentButtonLabel('card'), '카드로 결제하기');
  // 고르는 칸은 주문 상세와 함께 쓰는 부품이 그린다.
  const pickerSource = await readFile(
    new URL('../../../components/PaymentMethodPicker.tsx', import.meta.url),
    'utf8',
  );
  assert.match(pickerSource, /PAYMENT_METHOD_OPTIONS\.map/);
  assert.match(
    formSource,
    /<PaymentMethodPicker[^>]*value=\{paymentMethod\}\s+onChange=\{onPaymentMethodChange\}/,
  );
  assert.match(formSource, /paymentButtonLabel\(paymentMethod\)/);
});

test('결제 폼은 이탈 확인창을 직접 걸지 않는다(결제 단계별 경고는 결제 훅이 맡는다)', () => {
  assert.doesNotMatch(formSource, /beforeunload/);
});

test('회차 결제 버튼이 꺼져 있으면 버튼 바로 위에 빠진 조건을 보인다', () => {
  assert.match(formSource, /roundPayBlockers\(\{/);
  assert.match(formSource, /detailsConfirmed: roundDetailsConfirmed/);
  assert.match(
    formSource,
    /isRoundCheckout &&\s+roundPayReadiness &&\s+!conditionsMet &&\s+!isLoading/,
  );
  assert.match(formSource, /결제하려면 아래 내용을 확인해 주세요\./);
  // 안내는 결제 버튼 바로 앞에 그리고 버튼이 안내를 가리킨다.
  const blockers = formSource.indexOf('{!paidNotice && payBlockerList}');
  const button = formSource.indexOf('<LoadingButton');
  assert.ok(blockers >= 0 && blockers < button);
  assert.match(formSource, /blockersId = payBlockers\.length > 0 \? payBlockersId : undefined/);
  assert.match(formSource, /aria-describedby=\{blockersId\}/);
  assert.match(
    pageSource,
    /roundPayReadiness=\{\{ phoneValid: deliveryPhoneValid, giftReady, packageLabelReady \}\}/,
  );
});

test('회차 마감 안내는 결제 버튼 바로 위에 두고 빠진 조건 목록을 대신한다(C-13)', () => {
  assert.match(formSource, /closedNotice\?: ReactNode;/);
  assert.match(
    formSource,
    /!closedNotice &&\s+!relogin &&\s+isRoundCheckout &&\s+roundPayReadiness &&\s+!conditionsMet &&\s+!isLoading/,
  );
  const blockers = formSource.indexOf('{!paidNotice && payBlockerList}');
  const notice = formSource.indexOf('{closedNotice}');
  const button = formSource.indexOf('<LoadingButton');
  assert.ok(blockers >= 0 && blockers < notice && notice < button);
});

test('상세 주소 칸은 서버와 같은 길이까지만 받고, 넘친 값은 칸 아래에서 알린다', () => {
  assert.match(
    formSource,
    /aria-label="상세 주소"\s+placeholder="상세 주소"\s+value=\{address\.addressDetail\}\s+maxLength=\{ADDRESS_DETAIL_MAX_LENGTH\}\s+error=\{detailError\}/,
  );
});

test('이천시 밖 주소 오류는 해요체로 보인다', () => {
  assert.match(formSource, /'경기도 이천시 주소만 주문할 수 있어요\.'/);
  assert.doesNotMatch(formSource, /주소만 주문할 수 있습니다/);
});

test('오류 안내 아래 다음 행동은 오류 상자 안에서 문구 뒤에만 보인다(C-02)', () => {
  assert.match(formSource, /errorAction\?: ReactNode;/);
  assert.match(
    formSource,
    /\{error && \([\s\S]*?<Alert\s+variant=\{error\.kind === 'canceled' \? 'secondary' : 'destructive'\}\s+role="alert"[\s\S]*?\{checkoutErrorText\(error\.message\)\}\s*<\/p>\s*\{errorAction\}\s*<\/AlertDescription>/,
  );
});

test('주소 검색을 쓸 수 없거나 고객이 고르면 주소·우편번호를 직접 적게 연다(빠진 기능 1순위)', () => {
  // 스크립트가 없으면 window.daum을 바로 부르지 않고 직접 입력으로 넘어간다.
  assert.ok(formSource.includes('const Postcode = readPostcodeConstructor(window);'));
  assert.ok(formSource.includes('startManualAddress(ADDRESS_SEARCH_UNAVAILABLE_MESSAGE);'));
  assert.ok(!formSource.includes('new window.daum.Postcode'));
  // 검색이 되더라도 고객이 직접 입력을 고를 수 있다.
  assert.ok(formSource.includes('주소 검색이 안 되나요? 직접 입력하기'));
  assert.ok(formSource.includes('readOnly={!manualAddress}'));
  // 결제 가능·빠진 조건은 우편번호 없이 주소로 판단한다.
  assert.ok(formSource.includes('hasAddress: hasDeliveryAddress(address),'));
  assert.equal((pageSource.match(/hasDeliveryAddress\(address\) &&/g) ?? []).length, 3);
  assert.ok(!pageSource.includes('!!address.zipCode'));
});

// 2026-11-26 사용자 결정: 필수 고지의 배송 약속은 회차의 실제 도착 시각으로 쓴다("화요일"은 읽지 못할 때만).
test('회차 결제 필수 고지는 회차 도착 시각으로 배송 약속을 쓴다', () => {
  assert.match(
    formSource,
    /직접배송만 제공하며\s*(?:\{' '\}\s*)?\{formatRoundDeliveryPromise\(roundDeliveryEndAt\)\}\s*합니다\./,
  );
  assert.doesNotMatch(formSource, /제공하며 화요일 오전 9시까지/);
  assert.match(
    pageSource,
    /roundDeliveryEndAt=\{schedule\?\.round\.schedule\.deliveryEndAt \?\? null\}/,
  );
});

test('주문·결제를 처리하는 동안에는 뒤로 버튼을 누를 수 없다', async () => {
  const frameSource = await readFile(
    new URL('../../../components/PageFrame.tsx', import.meta.url),
    'utf8',
  );
  assert.match(formSource, /<PageFrame [^>]*backDisabled=\{isLoading\}/);
  assert.match(frameSource, /onClick=\{goBack\} disabled=\{backDisabled\}/);
  assert.match(frameSource, /onClick=\{onClick\}\s+disabled=\{disabled\}/);
});

/** 회차 결제 폼을 실제 코드로 그린다. 확인 체크 같은 폼의 상태도 그대로 움직인다. */
function mountRoundForm(props = {}) {
  const host = (name) => ({ [name]: name });
  const { load, mount } = createRenderer({
    '@greenhub/ui/components/alert': { Alert: 'alert', AlertDescription: 'div' },
    '@greenhub/ui/components/checkbox': host('Checkbox'),
    '@greenhub/ui/components/field': { Field: 'div', FieldDescription: 'p', FieldLabel: 'label' },
    '@greenhub/ui/components/input': host('Input'),
    '@greenhub/ui/components/textarea': host('Textarea'),
    '@greenhub/ui/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
    '@/components/Button': host('Button'),
    '@/components/LoadingButton': host('LoadingButton'),
    '@/components/PageFrame': { default: 'main' },
    '@/components/PaymentMethodPicker': { default: 'picker' },
    '@/components/ProductPhoto': { default: 'photo' },
    '@/components/benchmark/GiftFields': { default: 'gift' },
    '@/components/benchmark/PackageLabelFields': { default: 'label-fields' },
    '@/components/benchmark/TagTextFields': { default: 'tag-fields' },
  });
  const pays = [];
  const form = mount(load('@/app/checkout/_components/CheckoutForm').default, {
    items: [
      {
        productId: 'p1',
        name: '난초',
        price: 10_000,
        image: '',
        quantity: 1,
        saleType: 'normal',
        deliveryMethod: 'direct',
        storeId: 's1',
        roundId: 'r1',
        roundItemId: 'i1',
        roundPrice: 10_000,
      },
    ],
    totalAmount: 10_000,
    address: { address: '경기도 이천시 창전동 1', addressDetail: '', zipCode: '' },
    onAddressChange: () => {},
    deliveryPhone: '010-1234-5678',
    onDeliveryPhoneChange: () => {},
    paymentMethod: 'kakaopay',
    onPaymentMethodChange: () => {},
    isLoading: false,
    canPay: true,
    error: null,
    onPay: () => pays.push('pay'),
    roundPayReadiness: { phoneValid: true, giftReady: true, packageLabelReady: true },
    ...props,
  });
  form.start();
  const find = (type) => form.nodes().find((node) => node.type === type);
  return {
    ...form,
    find,
    check: (checked) => find('Checkbox').props.onCheckedChange(checked),
    payButton: () => find('LoadingButton').props,
    texts: () => form.nodes().map((node) => node.text),
    pays,
  };
}

test('하나 더 결제하기는 결제 버튼과 똑같은 조건일 때만 눌리고, 빠진 조건을 안내 아래에 보인다', () => {
  const paidNotice = ({ canPay, blockersId }) => ({
    type: 'again',
    props: { disabled: !canPay, 'aria-describedby': blockersId },
  });
  const blockedBy = (form) => {
    const nodes = form.nodes();
    const again = form.find('again').props;
    const listAt = nodes.findIndex(
      (node) => node.props.id && node.props.id === again['aria-describedby'],
    );
    if (listAt >= 0) {
      assert.ok(listAt > nodes.findIndex((node) => node.type === 'again'), '안내 아래에 보인다');
      assert.ok(listAt < nodes.findIndex((node) => node.type === 'LoadingButton'));
    }
    return again.disabled ? (nodes[listAt]?.text ?? '이유 없음') : null;
  };

  // 안내가 있든 없든 같은 조건으로 켜지고 꺼진다.
  const plain = mountRoundForm();
  const paid = mountRoundForm({ paidNotice });
  const same = (blocked) => {
    const pay = plain.payButton();
    assert.equal(pay.disabled || pay['aria-disabled'] === true, blocked !== null);
    if (blocked === null) assert.equal(blockedBy(paid), null);
    else assert.match(blockedBy(paid), blocked);
    // 안내가 보이는 동안 원래 결제 버튼은 늘 꺼져 있어, 고르기 전에는 결제가 이어지지 않는다.
    assert.equal(paid.payButton().disabled, true);
    paid.payButton().onClick();
    assert.deepEqual(paid.pays, []);
  };
  const both = (change) => {
    change(plain);
    change(paid);
  };

  same(/확인하고 체크해 주세요/);
  both((form) => form.check(true));
  same(null);
  // 체크를 풀면 바로 꺼진다.
  both((form) => form.check(false));
  same(/확인하고 체크해 주세요/);
  both((form) => form.check(true));
  // 이천시 밖 주소로 바꾸거나 지워도 꺼진다.
  const address = (value) => ({ address: { address: value, addressDetail: '', zipCode: '' } });
  both((form) => form.update(address('서울시 강남구 역삼동 1')));
  same(/경기도 이천시 주소만/);
  both((form) => form.update(address('')));
  same(/배송지 주소를/);
  both((form) => form.update(address('경기도 이천시 부발읍 1')));
  same(null);
  // 연락처·라벨처럼 화면이 판단하는 조건도 같다.
  both((form) =>
    form.update({
      canPay: false,
      roundPayReadiness: { phoneValid: false, giftReady: true, packageLabelReady: false },
    }),
  );
  same(/휴대폰 번호로[\s\S]*포장 라벨 문구/);
});

test('로그인이 끝났으면 결제 버튼 자리에 까닭과 다시 로그인을 둔다', () => {
  const logins = [];
  const onLogin = () => logins.push('login');
  const form = mountRoundForm({ canPay: false, onLogin });
  assert.equal(form.find('LoadingButton'), undefined);
  assert.ok(form.texts().includes('로그인이 끝났어요.'));
  // 결제 버튼이 없으므로 그 버튼의 빠진 조건도 보이지 않는다.
  assert.ok(!form.texts().some((text) => text.includes('결제하려면 아래 내용을')));
  const button = form.nodes().find((node) => node.text === '다시 로그인' && node.type === 'Button');
  button.props.onClick();
  assert.deepEqual(logins, ['login']);

  // 결제하는 중이거나 주문이 마감됐으면 바꾸지 않는다.
  for (const props of [{ isLoading: true }, { closedNotice: '마감' }]) {
    const other = mountRoundForm({ canPay: false, onLogin, ...props });
    assert.ok(other.find('LoadingButton'));
    assert.ok(!other.texts().includes('로그인이 끝났어요.'));
  }
});

test('주소를 직접 적게 열면 초점이 주소 칸으로 가고, 처음 열 때는 옮기지 않는다', () => {
  globalThis.window = {};
  try {
    const form = mountRoundForm();
    const addressInput = () => form.find('Input').props;
    let focused = 0;
    addressInput().ref.current = { focus: () => (focused += 1) };
    assert.equal(focused, 0);
    const manual = form
      .nodes()
      .find((node) => node.type === 'button' && node.text.includes('직접 입력하기'));
    manual.props.onClick();
    assert.equal(addressInput().readOnly, false);
    assert.equal(focused, 1);

    // 주소 검색을 쓸 수 없어 저절로 직접 입력으로 바뀔 때도 같다.
    const other = mountRoundForm();
    let moved = 0;
    other.find('Input').props.ref.current = { focus: () => (moved += 1) };
    other.nodes().find((node) => node.type === 'Button' && node.text.trim() === '주소 검색').props.onClick();
    other.nodes();
    assert.equal(moved, 1);
  } finally {
    delete globalThis.window;
  }
});

test('빠진 조건으로 꺼진 결제 버튼은 Tab으로 닿고, 누르면 결제 대신 빠진 조건으로 간다', () => {
  const form = mountRoundForm();
  let focused = 0;
  const list = () =>
    form.nodes().find((node) => node.props.id && node.props.id === form.payButton()['aria-describedby']);
  list().props.ref.current = { focus: () => (focused += 1) };
  assert.equal(form.payButton().disabled, false);
  assert.equal(form.payButton()['aria-disabled'], true);
  assert.equal(list().props.tabIndex, -1);
  form.payButton().onClick();
  form.payButton().onClick();
  assert.equal(focused, 2);
  assert.deepEqual(form.pays, []);

  // 조건을 채우면 여느 버튼이다.
  form.check(true);
  assert.equal(form.payButton().disabled, false);
  assert.ok(!('aria-disabled' in form.payButton()));
  form.payButton().onClick();
  assert.deepEqual(form.pays, ['pay']);
  assert.equal(focused, 2);
});

test('손님이 채울 수 없는 까닭으로 꺼진 결제 버튼은 그대로 누를 수 없다', () => {
  for (const props of [
    { closedNotice: '마감' },
    { isLoading: true },
    { roundPayReadiness: undefined },
    { paidNotice: () => null },
  ]) {
    const form = mountRoundForm({ canPay: false, ...props });
    assert.equal(form.payButton().disabled, true, Object.keys(props)[0]);
    assert.ok(!('aria-disabled' in form.payButton()));
    form.payButton().onClick();
    assert.deepEqual(form.pays, []);
  }
  // 채울 것은 다 채웠는데 회차를 확인하는 중이면 갈 곳이 없으므로 끈다.
  const checking = mountRoundForm({ canPay: false });
  checking.check(true);
  assert.equal(checking.payButton().disabled, true);
});
