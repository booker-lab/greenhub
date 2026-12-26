import { expect, it } from 'vitest';
import { holidayNotice } from './holidays';

/** 월요일 08:00 경매, 화요일 00:00~09:00 배송(한국 시간)처럼 이어지는 이틀. */
const schedule = (auctionDay: string, deliveryDay: string) => ({
  auctionAt: `${auctionDay}T08:00:00+09:00`,
  deliveryStartAt: `${deliveryDay}T00:00:00+09:00`,
  deliveryEndAt: `${deliveryDay}T09:00:00+09:00`,
});

it('경매일과 배송일이 설·추석 연휴(대체공휴일 포함)와 겹치면 어느 날인지 알린다', () => {
  expect(holidayNotice(schedule('2027-02-08', '2027-02-09'))).toBe(
    '경매일과 배송일이 설 연휴(2월 6일~2월 9일)와 겹쳐요. 날짜를 한 번 더 확인해 주세요.',
  );
  expect(holidayNotice(schedule('2027-09-13', '2027-09-14'))).toMatch(
    /^배송일이 추석 연휴\(9월 14일~9월 16일\)와 겹쳐요/,
  );
  expect(holidayNotice(schedule('2027-09-16', '2027-09-17'))).toMatch(/^경매일이 추석 연휴/);
});

it('겹치지 않거나 읽을 수 없는 일정에는 아무 말도 하지 않는다', () => {
  expect(holidayNotice(schedule('2027-02-01', '2027-02-02'))).toBeNull();
  expect(holidayNotice(schedule('2027-02-10', '2027-02-11'))).toBeNull();
  expect(holidayNotice({ auctionAt: '', deliveryStartAt: '', deliveryEndAt: '' })).toBeNull();
  // 연휴 첫날 0시에 끝나는 배송은 겹치지 않는다.
  expect(
    holidayNotice({
      auctionAt: '2027-02-04T08:00:00+09:00',
      deliveryStartAt: '2027-02-05T18:00:00+09:00',
      deliveryEndAt: '2027-02-06T00:00:00+09:00',
    }),
  ).toBeNull();
});
