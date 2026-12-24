import { describe, expect, it } from 'vitest';
import type { Settlement } from './_constants';
import {
  appendSettlementPage,
  buildSettlementCsv,
  csvCell,
  feeText,
  periodRange,
  readSettlementPage,
  settlementListPath,
  toDateStr,
  toKSTISO,
} from './_lib';

describe('feeText (수수료 표시)', () => {
  it('빼는 돈에만 빼기 기호를 붙인다', () => {
    expect(feeText(3300)).toBe('−3,300원');
    expect(feeText(0)).toBe('0원');
  });
});

// 오전/오후 표기는 ICU 버전에 따라 달라질 수 있어 월·일과 시:분 숫자만 검증한다.
// 포매터가 timeZone을 고정하므로 실행 환경 시간대와 무관하다.
describe('toDateStr (셀러 정산일시 KST 표기)', () => {
  it('UTC 15:00 직전은 KST 같은 날 23:59로 표시한다', () => {
    const text = toDateStr('2026-09-27T14:59:00.000Z');
    expect(text).toContain('9월 27일');
    expect(text).toContain('11:59');
  });

  it('UTC 15:00 직후는 KST 다음 날 0시로 표시한다', () => {
    const text = toDateStr('2026-09-27T15:00:00.000Z');
    expect(text).toContain('9월 28일');
    expect(text).not.toContain('27일');
  });

  it('초 단위 숫자와 `{ _seconds }`도 같은 KST 기준으로 표시한다', () => {
    const seconds = Date.parse('2026-09-27T15:00:00.000Z') / 1000;
    const expected = toDateStr('2026-09-27T15:00:00.000Z');
    expect(toDateStr(seconds)).toBe(expected);
    expect(toDateStr({ _seconds: seconds })).toBe(expected);
  });

  it('파싱할 수 없는 값은 "-"로 표시한다', () => {
    expect(toDateStr('not-a-date')).toBe('-');
    expect(toDateStr(null)).toBe('-');
  });
});

describe('toKSTISO (CSV 정산일시)', () => {
  it('KST 오프셋을 붙여 KST 날짜로 기록한다', () => {
    expect(toKSTISO('2026-09-27T15:00:00.000Z')).toBe('2026-09-28T00:00:00+09:00');
    expect(toKSTISO('2026-12-31T15:30:00.000Z')).toBe('2027-01-01T00:30:00+09:00');
  });

  it('같은 순간을 가리킨다(Date로 다시 읽으면 원래 시각)', () => {
    const iso = '2026-09-27T14:59:00.000Z';
    expect(new Date(toKSTISO(iso)).toISOString()).toBe(iso);
  });

  it('초 단위 숫자·`{ _seconds }`를 처리하고 파싱 불가는 빈 문자열', () => {
    const seconds = Date.parse('2026-09-27T15:00:00.000Z') / 1000;
    expect(toKSTISO(seconds)).toBe('2026-09-28T00:00:00+09:00');
    expect(toKSTISO({ _seconds: seconds })).toBe('2026-09-28T00:00:00+09:00');
    expect(toKSTISO('bad')).toBe('');
  });
});

describe('정산 CSV', () => {
  it('주문번호를 마지막 칸에 싣고 기존 칸 순서는 유지한다', () => {
    const csv = buildSettlementCsv([
      {
        id: 'o1',
        orderId: 'o1',
        orderNumber: '20261110-000001',
        totalAmount: 30000,
        platformFee: 1500,
        netAmount: 28500,
        status: 'pending',
        settledAt: '2026-09-27T15:00:00.000Z',
      },
      {
        id: 'o2',
        orderId: 'o2',
        totalAmount: 25000,
        platformFee: 1250,
        netAmount: 23750,
        status: 'confirmed',
        settledAt: '2026-09-27T15:00:00.000Z',
      },
    ]);
    const [header, first, second] = csv.split('\n');
    expect(header).toBe('주문ID,정산일시,총금액,플랫폼수수료,정산액,상태,주문번호');
    expect(first.startsWith('o1,2026-09-28T00:00:00+09:00,30000,1500,28500,')).toBe(true);
    expect(first.endsWith(',20261110-000001')).toBe(true);
    expect(second.endsWith(',')).toBe(true);
  });

  it('쉼표·따옴표는 감싸고 수식 시작 문자는 무력화한다', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell(-1500)).toBe('-1500');
    expect(csvCell(null)).toBe('');
  });
});

function row(id: string): Settlement {
  return {
    id,
    orderId: id,
    totalAmount: 1000,
    platformFee: 50,
    netAmount: 950,
    status: 'pending',
    settledAt: '2026-10-01T00:00:00.000Z',
  };
}

describe('정산 목록 페이지 나눔', () => {
  it('첫 조회는 limit·cursor 없이 기존 조건만 보낸다(이전 API도 그대로 받는다)', () => {
    expect(settlementListPath('store-1', {})).toBe('/stores/store-1/settlements?');
    expect(
      settlementListPath('store-1', { from: '2026-10-01', to: '2026-10-10', status: 'paid' }),
    ).toBe('/stores/store-1/settlements?from=2026-10-01&to=2026-10-10&status=paid');
  });

  it('더 보기는 같은 조건에 서버가 준 cursor만 더한다', () => {
    expect(settlementListPath('store-1', { status: 'pending' }, 's-5')).toBe(
      '/stores/store-1/settlements?status=pending&cursor=s-5',
    );
    expect(settlementListPath('store-1', {}, null)).toBe('/stores/store-1/settlements?');
  });

  it('hasMore·nextCursor가 없는 이전 API 응답은 마지막 페이지로 읽는다', () => {
    expect(readSettlementPage({ settlements: [row('a')], total: 1 })).toEqual({
      settlements: [row('a')],
      hasMore: false,
      nextCursor: null,
    });
    expect(readSettlementPage(undefined)).toEqual({
      settlements: [],
      hasMore: false,
      nextCursor: null,
    });
  });

  it('hasMore=true와 nextCursor가 함께 와야만 더 보기를 연다', () => {
    expect(readSettlementPage({ settlements: [row('a')], hasMore: true, nextCursor: 'a' })).toEqual(
      { settlements: [row('a')], hasMore: true, nextCursor: 'a' },
    );
    expect(readSettlementPage({ settlements: [], hasMore: true, nextCursor: null }).hasMore).toBe(
      false,
    );
    expect(readSettlementPage({ settlements: [], hasMore: false, nextCursor: 'a' })).toMatchObject({
      hasMore: false,
      nextCursor: null,
    });
  });

  it('이어 받은 페이지는 뒤에 붙이고 이미 있는 정산은 다시 넣지 않는다', () => {
    expect(
      appendSettlementPage([row('a'), row('b')], [row('b'), row('c')]).map((s) => s.id),
    ).toEqual(['a', 'b', 'c']);
  });
});

describe('빠른 기간(이번 주·이번 달·지난달)', () => {
  it('이번 주는 월요일부터 오늘까지다', () => {
    // 2026-12-24는 목요일, 12-27은 일요일, 12-28은 월요일이다.
    expect(periodRange('thisWeek', '2026-12-24')).toEqual({ from: '2026-12-21', to: '2026-12-24' });
    expect(periodRange('thisWeek', '2026-12-27')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(periodRange('thisWeek', '2026-12-28')).toEqual({ from: '2026-12-28', to: '2026-12-28' });
    // 해가 바뀌는 주.
    expect(periodRange('thisWeek', '2027-01-02')).toEqual({ from: '2026-12-28', to: '2027-01-02' });
  });

  it('이번 달은 1일부터 오늘까지, 지난달은 그달 전체다', () => {
    expect(periodRange('thisMonth', '2026-12-24')).toEqual({
      from: '2026-12-01',
      to: '2026-12-24',
    });
    expect(periodRange('lastMonth', '2027-01-05')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(periodRange('lastMonth', '2028-03-31')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
  });
});
