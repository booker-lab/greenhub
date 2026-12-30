import { describe, expect, it } from 'vitest';
import { isNightNoticeTime } from './night-notice.js';

describe('밤 시간 손님 알림 규칙', () => {
  it.each([
    ['2027-01-25T20:59:59', false],
    ['2027-01-25T21:00:00', true],
    ['2027-01-26T00:00:00', true],
    ['2027-01-26T06:59:59', true],
    ['2027-01-26T07:00:00', false],
    ['2027-01-26T12:00:00', false],
  ])('서울 %s은 밤인가: %s', (time, night) => {
    expect(isNightNoticeTime(Date.parse(`${time}+09:00`))).toBe(night);
  });
});
