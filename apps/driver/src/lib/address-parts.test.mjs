import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addressHeadline,
  headlineFontSize,
  isPreAssignmentOrder,
  PRE_ASSIGNMENT_HUB_NOTE,
  PRE_ASSIGNMENT_NOTE,
  preAssignmentNote,
  splitDeliveryAddress,
  splitStreetAddress,
} from './address-parts.ts';

test('기본 주소 뒤에 붙은 동·호수를 상세 주소로 나눈다', () => {
  assert.deepEqual(
    splitDeliveryAddress(
      '경기도 이천시 증포동 새봄마을아파트 103동 1204호',
      '경기도 이천시 증포동 새봄마을아파트',
    ),
    { base: '경기도 이천시 증포동 새봄마을아파트', detail: '103동 1204호' },
  );
});

test('기본 주소가 없거나 같거나 앞부분이 아니면 나누지 않는다', () => {
  assert.deepEqual(splitDeliveryAddress('이천시 중리천로 115', undefined), {
    base: '이천시 중리천로 115',
    detail: null,
  });
  assert.deepEqual(splitDeliveryAddress('이천시 중리천로 115', '이천시 중리천로 115'), {
    base: '이천시 중리천로 115',
    detail: null,
  });
  assert.deepEqual(splitDeliveryAddress('이천시 중리천로 115', '서울시 중구'), {
    base: '이천시 중리천로 115',
    detail: null,
  });
});

test('전체 주소가 비어 있으면 null', () => {
  assert.equal(splitDeliveryAddress('  ', '이천시'), null);
  assert.equal(splitDeliveryAddress(null, null), null);
});

// 2026-12-02 사용자 결정: 배정 전 주문은 API가 받는 분 이름·기본 주소를 싣지 않고 address에 동 단위 지역만 싣는다.
test('배정 전 주문의 동 단위 지역은 나누지 않고 그대로 기본 줄에 쓴다', () => {
  assert.deepEqual(splitDeliveryAddress('경기 이천시 증포동', undefined), {
    base: '경기 이천시 증포동',
    detail: null,
  });
});

test('배정 전 여부는 assignedToMe가 false일 때만이고, 배정 여부가 없는 이전 응답은 단정하지 않는다', () => {
  assert.equal(isPreAssignmentOrder({ assignedToMe: false }), true);
  assert.equal(isPreAssignmentOrder({ assignedToMe: true }), false);
  assert.equal(isPreAssignmentOrder({}), false);
  assert.equal(isPreAssignmentOrder({ assignedToMe: 'false' }), false);
  assert.equal(PRE_ASSIGNMENT_NOTE, '상세 주소·받는 분은 배정 후 공개');
});

test('거점 픽업의 배정 전 안내는 손님 주소가 없으니 받는 분만 가린다고 쓴다', () => {
  assert.equal(PRE_ASSIGNMENT_HUB_NOTE, '받는 분은 배정 후 공개');
  assert.equal(preAssignmentNote({ deliveryMethod: 'hub' }), PRE_ASSIGNMENT_HUB_NOTE);
  for (const deliveryMethod of ['direct', 'parcel', undefined]) {
    assert.equal(
      preAssignmentNote({ deliveryMethod }),
      PRE_ASSIGNMENT_NOTE,
      String(deliveryMethod),
    );
  }
});

test('동·호수가 없으면 지역과 도로명·번지를 나누고 글자는 그대로 둔다', () => {
  for (const [address, region, street] of [
    ['경기도 이천시 부발읍 경충대로 2091', '경기도 이천시 부발읍', '경충대로 2091'],
    ['경기도 이천시 증포동 403', '경기도 이천시', '증포동 403'],
    ['서울 강남구 테헤란로 1', '서울 강남구', '테헤란로 1'],
    ['세종특별자치시 한누리대로 2130', '세종특별자치시', '한누리대로 2130'],
    ['경기도 성남시 분당구 구미로 9', '경기도 성남시 분당구', '구미로 9'],
  ]) {
    assert.deepEqual(splitStreetAddress(address), { region, street });
    assert.equal(`${region} ${street}`, address);
  }
});

test('번지가 없거나 지역으로 시작하지 않는 주소는 나누지 않는다', () => {
  for (const address of ['경기도 이천시 관고동', '경기도 이천시', '중리천로 115', '-', '']) {
    assert.equal(splitStreetAddress(address), null);
  }
});

test('배송지 제목은 동·호수, 없으면 도로명·번지, 나눌 수 없으면 주소 전체다', () => {
  assert.deepEqual(addressHeadline({ base: '새봄마을아파트', detail: '103동 1204호' }), {
    title: '103동 1204호',
    context: '새봄마을아파트',
  });
  assert.deepEqual(addressHeadline({ base: '경기도 이천시 부발읍 경충대로 2091', detail: null }), {
    title: '경충대로 2091',
    context: '경기도 이천시 부발읍',
  });
  assert.deepEqual(addressHeadline({ base: '경기도 이천시 관고동', detail: null }), {
    title: '경기도 이천시 관고동',
    context: null,
  });
  assert.equal(headlineFontSize('103동 1204호'), 42);
  assert.ok(headlineFontSize('이천한그린마을힐스테이트센트럴파크 관리사무소 옆') < 42);
});
