import type { SetStateAction } from 'react';
import { describe, expect, it } from 'vitest';
import {
  buildCopiedSchedule,
  copiedRoundName,
  copyFormFieldChange,
  createCopyForm,
} from './copy-form';

interface Form {
  name: string;
  orderOpenAt: string;
  orderCloseAt: string;
  sourceId: string;
}

const FORM: Form = {
  name: '10월 6일 배송 회차',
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

describe('이전 회차 복사 기본값', () => {
  const source = {
    schedule: {
      orderOpenAt: '2026-10-01T01:00:00.000Z',
      orderCloseAt: '2026-10-04T15:00:00.000Z',
      auctionAt: '2026-10-04T22:00:00.000Z',
      deliveryStartAt: '2026-10-05T15:00:00.000Z',
      deliveryEndAt: '2026-10-06T00:00:00.000Z',
      timezone: 'Asia/Seoul' as const,
    },
  };

  it('이름은 "복사"를 붙이지 않고 새 배송일로 짓는다', () => {
    const form = createCopyForm(source, new Date('2026-10-06T03:00:00.000Z'));
    expect(form).toMatchObject({
      name: null,
      orderOpenAt: '2026-10-08T10:00',
      orderCloseAt: '2026-10-12T00:00',
    });
    expect(copiedRoundName(form)).toBe('10월 13일 배송 회차');
  });

  it('오래된 회차를 복사해도 지난 날짜를 채우지 않는다', () => {
    const form = createCopyForm(source, new Date('2026-12-24T03:00:00.000Z'));
    expect(form.orderOpenAt).toBe('2026-12-31T10:00');
    expect(copiedRoundName(form)).toBe('1월 5일 배송 회차');
  });

  it('마감을 바꾸면 이름도 새 배송일을 따르고, 직접 적은 이름은 그대로 둔다', () => {
    const form = createCopyForm(source, new Date('2026-10-06T03:00:00.000Z'));
    expect(copiedRoundName({ ...form, orderCloseAt: '2026-10-19T00:00' })).toBe(
      '10월 20일 배송 회차',
    );
    expect(copiedRoundName({ ...form, name: '추석 회차', orderCloseAt: '2026-10-19T00:00' })).toBe(
      '추석 회차',
    );
    // 이름을 다 지우면 지운 대로 두고, 읽을 수 없는 시각이면 이름을 짓지 않는다.
    expect(copiedRoundName({ ...form, name: '' })).toBe('');
    expect(copiedRoundName({ ...form, orderCloseAt: '' })).toBe('');
    expect(buildCopiedSchedule(source.schedule, '2026-10-12T00:00', '2026-10-08T10:00')).toBeNull();
  });
});
