import type { SetStateAction } from 'react';
import { describe, expect, it } from 'vitest';
import { copyFormFieldChange, copyRoundDefaults } from './copy-form';

interface Form {
  name: string;
  orderOpenAt: string;
  orderCloseAt: string;
  sourceId: string;
}

const FORM: Form = {
  name: '10월 13일 배송 회차',
  orderOpenAt: '2026-10-08T10:00',
  orderCloseAt: '2026-10-12T00:00',
  sourceId: 'round-open',
};

function run(field: 'name' | 'orderOpenAt' | 'orderCloseAt', value: string, current: Form | null) {
  const queued: SetStateAction<Form | null>[] = [];
  const handler = copyFormFieldChange<Form>((action) => queued.push(action), field);
  const event: { currentTarget: { value: string } | null } = { currentTarget: { value } };
  handler(event as { currentTarget: { value: string } });
  // React는 핸들러가 끝나면 event.currentTarget을 null로 되돌린다. 갱신 함수는 그 뒤에 돈다.
  event.currentTarget = null;
  return queued.reduce<Form | null>(
    (state, action) => (typeof action === 'function' ? action(state) : action),
    current,
  );
}

describe('copyFormFieldChange', () => {
  it('핸들러가 끝난 뒤 갱신 함수가 돌아도 입력한 값으로 바꾼다', () => {
    expect(run('name', '복사 시험 회차', FORM)).toEqual({ ...FORM, name: '복사 시험 회차' });
    expect(run('orderOpenAt', '2026-10-09T10:00', FORM)).toEqual({
      ...FORM,
      orderOpenAt: '2026-10-09T10:00',
    });
    expect(run('orderCloseAt', '2026-10-13T00:00', FORM)).toEqual({
      ...FORM,
      orderCloseAt: '2026-10-13T00:00',
    });
  });

  it('모달이 닫혀 양식이 없으면 그대로 둔다', () => {
    expect(run('name', '복사 시험 회차', null)).toBeNull();
  });
});

describe('copyRoundDefaults', () => {
  const kst = (iso: string) => new Date(`${iso}+09:00`);
  const iso = (value: string) => kst(value).toISOString();
  // 주문 시작부터 배송까지 7일이 넘는 회차.
  const source = {
    orderOpenAt: iso('2027-01-17T10:00'),
    orderCloseAt: iso('2027-01-25T00:00'),
    auctionAt: iso('2027-01-25T07:00'),
    deliveryStartAt: iso('2027-01-26T00:00'),
    deliveryEndAt: iso('2027-01-26T09:00'),
    timezone: 'Asia/Seoul' as const,
  };

  it('배송을 마친 뒤 복사하면 아직 오지 않은 다음 주기를 채우고 새 배송일로 이름을 짓는다', () => {
    expect(copyRoundDefaults(source, kst('2027-01-26T14:00'))).toEqual({
      name: '2월 2일 배송 회차',
      orderOpenAt: iso('2027-01-28T10:00'),
      orderCloseAt: iso('2027-02-01T00:00'),
    });
  });

  it('주문을 받는 동안 복사하면 그 회차가 끝난 다음 주기를 채운다', () => {
    expect(copyRoundDefaults(source, kst('2027-01-20T14:00')).orderCloseAt).toBe(
      iso('2027-02-01T00:00'),
    );
  });

  it('오래된 회차를 복사해도 지금 다음 주기를 채운다', () => {
    expect(copyRoundDefaults(source, kst('2027-03-02T14:00')).orderOpenAt).toBe(
      iso('2027-03-04T10:00'),
    );
  });

  it('이름은 원래 회차의 마감과 배송 사이 간격을 옮긴 배송일로 짓는다', () => {
    const wednesday = { ...source, deliveryStartAt: iso('2027-01-27T00:00') };
    expect(copyRoundDefaults(wednesday, kst('2027-01-28T14:00')).name).toBe('2월 10일 배송 회차');
  });
});
