import { describe, expect, it } from 'vitest';
import { hasBannerEdits } from './_lib';

const SAVED = { headline: '이번 주 꽃', cta1: { label: '보기', href: '/' }, isActive: true };

describe('저장하지 않은 배너 내용', () => {
  it('고친 칸이 있으면 알아챈다', () => {
    expect(hasBannerEdits({ ...SAVED, headline: '새 글' }, SAVED)).toBe(true);
    expect(hasBannerEdits({ ...SAVED, cta1: { label: '보기', href: '/a' } }, SAVED)).toBe(true);
    expect(hasBannerEdits({ ...SAVED, isActive: false }, SAVED)).toBe(true);
  });

  it('빈 칸과 없는 칸, 서버가 붙이는 칸은 고친 것으로 보지 않는다', () => {
    const fromServer = { ...SAVED, updatedAt: '2026-12-25T00:00:00.000Z' };
    expect(hasBannerEdits({ ...SAVED, tagText: '' }, fromServer)).toBe(false);
  });
});
