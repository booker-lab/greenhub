import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function loadModule(fileName, modules = {}) {
  const source = await readFile(new URL(`./${fileName}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName,
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (specifier) => {
      if (specifier in modules) return modules[specifier];
      throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
    },
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}

const {
  buildDeliveryInfoRequest,
  DELIVERY_INFO_CHANGE_CLOSED_CODE,
  DELIVERY_INFO_CHANGE_CLOSED_MESSAGE,
  DELIVERY_INFO_CHANGE_FAILED_MESSAGE,
  DELIVERY_INFO_CHANGE_UNCERTAIN_MESSAGE,
  DELIVERY_INFO_CHANGED_MESSAGE,
  DELIVERY_INFO_INVALID_MESSAGE,
  DELIVERY_INFO_NOT_ALLOWED_MESSAGE,
  deliveryInfoChangeFailureMessage,
  isDeliveryInfoChangeClosedRejection,
  normalizeDeliveryInfoInput,
  readDeliveryInfoChangeResponse,
  readEditableDeliveryInfo,
  validateDeliveryInfoForm,
} = await loadModule('order-delivery-info.ts', {
  '@greenhub/shared': { ORDER_REQUEST_NOTE_MAX_LENGTH: 200 },
  '@/lib/checkout-address': await loadModule('checkout-address.ts'),
  '@/lib/korean-mobile-phone': await loadModule('korean-mobile-phone.ts'),
});

const order = {
  id: 'order-1',
  canChangeDeliveryInfo: true,
  deliveryAddress: {
    address: '경기도 이천시 중리천로 1',
    addressDetail: '201호',
    zipCode: '17373',
  },
  deliveryPhone: '010-9999-0000',
  requestNote: '경비실에 맡겨 주세요',
};

const validForm = {
  address: '경기도 이천시 부악로 20',
  addressDetail: '1203호',
  zipCode: '17379',
  deliveryPhone: '010-1234-5678',
  requestNote: '',
};

test('서버가 canChangeDeliveryInfo를 true로 보낼 때만 지금 값을 입력칸 값으로 읽는다', () => {
  assert.deepEqual(readEditableDeliveryInfo(order), {
    address: '경기도 이천시 중리천로 1',
    addressDetail: '201호',
    zipCode: '17373',
    deliveryPhone: '010-9999-0000',
    requestNote: '경비실에 맡겨 주세요',
  });
  // 없는 칸은 빈 값으로 채운다.
  assert.deepEqual(
    readEditableDeliveryInfo({
      canChangeDeliveryInfo: true,
      deliveryAddress: { address: '이천시 부악로 1' },
    }),
    {
      address: '이천시 부악로 1',
      addressDetail: '',
      zipCode: '',
      deliveryPhone: '',
      requestNote: '',
    },
  );
  for (const value of [false, 'true', 1, null, undefined]) {
    assert.equal(readEditableDeliveryInfo({ ...order, canChangeDeliveryInfo: value }), null);
  }
  assert.equal(readEditableDeliveryInfo({ ...order, deliveryAddress: null }), null);
  assert.equal(readEditableDeliveryInfo({ ...order, deliveryAddress: { address: ' ' } }), null);
  assert.equal(readEditableDeliveryInfo(null), null);
});

test('입력칸마다 고칠 점을 쉬운 말로 알려 준다', () => {
  assert.deepEqual(validateDeliveryInfoForm(validForm), {});
  // 우편번호는 비워 둘 수 있다(직접 입력 결제와 같다).
  assert.deepEqual(validateDeliveryInfoForm({ ...validForm, zipCode: '' }), {});

  assert.deepEqual(validateDeliveryInfoForm({ ...validForm, address: '  ' }), {
    address: '주소를 적어 주세요.',
  });
  assert.deepEqual(validateDeliveryInfoForm({ ...validForm, address: '서울특별시 강남구 1' }), {
    address: '경기도 이천시 주소만 받을 수 있어요.',
  });
  assert.equal(
    validateDeliveryInfoForm({ ...validForm, addressDetail: '가'.repeat(101) }).addressDetail,
    '상세 주소는 100자까지 적을 수 있어요.',
  );
  assert.equal(
    validateDeliveryInfoForm({ ...validForm, zipCode: '123' }).zipCode,
    '우편번호는 숫자 5자리예요. 모르면 비워 두세요.',
  );
  for (const deliveryPhone of ['', '00000000', '031-123-4567', '010-123-567']) {
    assert.match(
      validateDeliveryInfoForm({ ...validForm, deliveryPhone }).deliveryPhone,
      /받는 분 휴대폰 번호를 확인해 주세요/,
    );
  }
  assert.equal(
    validateDeliveryInfoForm({ ...validForm, requestNote: '가'.repeat(201) }).requestNote,
    '요청사항은 200자까지 적을 수 있어요.',
  );
  // 여러 칸이 틀리면 모두 알려 준다.
  assert.deepEqual(
    Object.keys(validateDeliveryInfoForm({ ...validForm, address: '', deliveryPhone: '1' })).sort(),
    ['address', 'deliveryPhone'],
  );
});

test('입력 중인 주소·우편번호는 결제 화면과 같이 다듬고 보낼 본문은 앞뒤 공백을 지운다', () => {
  assert.equal(normalizeDeliveryInfoInput('address', '  경기도   이천시'), '경기도 이천시');
  assert.equal(normalizeDeliveryInfoInput('zipCode', '17-3739'), '17373');
  assert.equal(normalizeDeliveryInfoInput('requestNote', '  그대로  '), '  그대로  ');

  assert.deepEqual(
    buildDeliveryInfoRequest({
      address: ' 경기도  이천시 부악로 20 ',
      addressDetail: ' 1203호 ',
      zipCode: ' 17379 ',
      deliveryPhone: ' 010 1234 5678 ',
      requestNote: ' 문 앞 ',
    }),
    {
      deliveryAddress: {
        address: '경기도 이천시 부악로 20',
        addressDetail: '1203호',
        zipCode: '17379',
      },
      deliveryPhone: '010 1234 5678',
      requestNote: ' 문 앞 ',
    },
  );
});

test('응답이 이 주문에 보낸 주소·연락처를 돌려줄 때만 바뀐 것으로 본다', () => {
  const request = buildDeliveryInfoRequest({ ...validForm, deliveryPhone: '01012345678' });
  const response = {
    orderId: 'order-1',
    deliveryAddress: request.deliveryAddress,
    deliveryPhone: '010-1234-5678',
    requestNote: null,
  };
  assert.equal(readDeliveryInfoChangeResponse(response, { orderId: 'order-1', request }), true);
  assert.equal(
    readDeliveryInfoChangeResponse(
      { ...response, requestNote: '문 앞' },
      { orderId: 'order-1', request },
    ),
    true,
  );
  for (const broken of [
    null,
    [],
    { ...response, orderId: 'order-2' },
    { ...response, deliveryAddress: { ...request.deliveryAddress, address: '이천시 다른 길 1' } },
    { ...response, deliveryAddress: { ...request.deliveryAddress, zipCode: '' } },
    { ...response, deliveryAddress: null },
    { ...response, deliveryPhone: '010-9999-0000' },
    { ...response, deliveryPhone: undefined },
    { ...response, requestNote: 3 },
  ]) {
    assert.equal(readDeliveryInfoChangeResponse(broken, { orderId: 'order-1', request }), false);
  }
});

test('거절은 마감·입력·권한·그 밖으로 나눠 해요체 고객 문구로 바꾼다', () => {
  const closed = { statusCode: 409, code: DELIVERY_INFO_CHANGE_CLOSED_CODE, message: 'x' };
  assert.equal(DELIVERY_INFO_CHANGE_CLOSED_CODE, 'DELIVERY_INFO_CHANGE_CLOSED');
  assert.equal(isDeliveryInfoChangeClosedRejection(409, closed), true);
  assert.equal(isDeliveryInfoChangeClosedRejection(400, closed), false);
  assert.equal(isDeliveryInfoChangeClosedRejection(409, { code: 'OTHER' }), false);
  assert.equal(isDeliveryInfoChangeClosedRejection(409, null), false);

  assert.equal(deliveryInfoChangeFailureMessage(409, closed), DELIVERY_INFO_CHANGE_CLOSED_MESSAGE);
  assert.equal(
    DELIVERY_INFO_CHANGE_CLOSED_MESSAGE,
    '주문이 마감돼 배송지를 바꿀 수 없어요. 고객센터로 문의해 주세요.',
  );
  assert.equal(
    deliveryInfoChangeFailureMessage(400, { message: 'raw' }),
    DELIVERY_INFO_INVALID_MESSAGE,
  );
  assert.equal(deliveryInfoChangeFailureMessage(403, null), DELIVERY_INFO_NOT_ALLOWED_MESSAGE);
  assert.equal(deliveryInfoChangeFailureMessage(404, null), DELIVERY_INFO_NOT_ALLOWED_MESSAGE);
  assert.equal(
    deliveryInfoChangeFailureMessage(409, { code: 'OTHER' }),
    DELIVERY_INFO_CHANGE_FAILED_MESSAGE,
  );
  assert.equal(deliveryInfoChangeFailureMessage(500, null), DELIVERY_INFO_CHANGE_FAILED_MESSAGE);

  assert.equal(DELIVERY_INFO_CHANGED_MESSAGE, '배송지를 바꿨어요.');
  for (const message of [
    DELIVERY_INFO_CHANGED_MESSAGE,
    DELIVERY_INFO_CHANGE_CLOSED_MESSAGE,
    DELIVERY_INFO_INVALID_MESSAGE,
    DELIVERY_INFO_NOT_ALLOWED_MESSAGE,
    DELIVERY_INFO_CHANGE_FAILED_MESSAGE,
    DELIVERY_INFO_CHANGE_UNCERTAIN_MESSAGE,
  ]) {
    assert.doesNotMatch(message, /니다|니까|서버|[A-Za-z]/);
  }
});
