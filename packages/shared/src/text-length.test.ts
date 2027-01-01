import { describe, expect, it } from 'vitest';
import { textLength } from './text-length.js';

describe('textLength', () => {
  it('한글과 ASCII는 글자 수대로 센다', () => {
    expect(textLength('')).toBe(0);
    expect(textLength('장미')).toBe(2);
    expect(textLength('rose')).toBe(4);
  });

  it('서로게이트 쌍 이모지는 한 글자로 센다', () => {
    expect(textLength('🌹')).toBe(1);
    expect(textLength('가🌹')).toBe(2);
  });

  it('FE0F가 앞 글자에 붙은 조합도 한 글자로 센다', () => {
    expect(textLength('❤️')).toBe(1);
    expect(textLength('❤️🌹')).toBe(2);
    // 앞에 다른 글자가 없는 단독 FE0F는 validator.js처럼 한 글자로 센다.
    expect(textLength('\uFE0F')).toBe(1);
  });

  it('경계값은 API와 같게 센다', () => {
    expect(textLength(`${'가'.repeat(39)}🌹`)).toBe(40);
    expect(textLength(`${'가'.repeat(40)}🌹`)).toBe(41);
    expect(textLength(`${'가'.repeat(79)}🌹`)).toBe(80);
    expect(textLength(`${'가'.repeat(80)}🌹`)).toBe(81);
  });
});
