import { describe, expect, it } from 'vitest';
import {
  hasTagTextGroupConflict,
  normalizeTagLine,
  readTagTexts,
  TAG_TEXT_MAIN_MAX_LENGTH,
  TAG_TEXT_SUB_MAX_LENGTH,
  tagLineProblem,
  tagLineProblemMessage,
} from './tag-text.js';

describe('문구 택 글 정리', () => {
  it('앞뒤 공백, 줄바꿈, 이어진 공백을 한 줄로 정리한다', () => {
    expect(normalizeTagLine('  축하\n합니다   엄마 ')).toBe('축하 합니다 엄마');
    expect(normalizeTagLine('축하\u00a0합니다')).toBe('축하 합니다');
  });

  it('나눠진 한글은 합쳐서 한 글자로 센다', () => {
    const decomposed = '축하합니다'.normalize('NFD');
    expect(Array.from(decomposed).length).toBeGreaterThan(5);
    expect(normalizeTagLine(decomposed)).toBe('축하합니다');
    expect(tagLineProblem('main', '가나다라마바사아자차'.normalize('NFD'))).toBeNull();
  });

  it('나눠진 자모 사이에 보이지 않는 글자가 끼어 있어도 합친다', () => {
    const decomposed = Array.from('축하'.normalize('NFD')).join('\u200b');
    expect(normalizeTagLine(decomposed)).toBe('축하');
    expect(tagLineProblem('main', decomposed)).toBeNull();
  });

  it('보이지 않는 글자는 지우고, 뜻이 같은 기호는 새길 수 있는 글자로 바꾼다', () => {
    expect(normalizeTagLine('축\u200b하\ufeff해')).toBe('축하해');
    expect(normalizeTagLine('늘 고마워요… 엄마 – 딸')).toBe('늘 고마워요... 엄마 - 딸');
    expect(normalizeTagLine('２０２７　ＨＡＰＰＹ！')).toBe('2027 HAPPY!');
    expect(normalizeTagLine('사랑해～')).toBe('사랑해~');
  });
});

describe('문구 택 글 검사', () => {
  it('큰 줄은 꼭 있어야 하고 작은 줄은 비워도 된다', () => {
    expect(tagLineProblem('main', ' \n ')).toEqual({ kind: 'empty' });
    expect(tagLineProblem('sub', '')).toBeNull();
  });

  it('정리한 뒤의 글자 수로 상한을 본다', () => {
    expect(tagLineProblem('main', '가'.repeat(TAG_TEXT_MAIN_MAX_LENGTH))).toBeNull();
    expect(tagLineProblem('main', `  ${'가'.repeat(TAG_TEXT_MAIN_MAX_LENGTH)}  `)).toBeNull();
    expect(tagLineProblem('main', '가'.repeat(TAG_TEXT_MAIN_MAX_LENGTH + 1))).toEqual({
      kind: 'too_long',
      maxLength: TAG_TEXT_MAIN_MAX_LENGTH,
    });
    expect(tagLineProblem('sub', '가'.repeat(TAG_TEXT_SUB_MAX_LENGTH))).toBeNull();
    expect(tagLineProblem('sub', '가'.repeat(TAG_TEXT_SUB_MAX_LENGTH + 1))).toEqual({
      kind: 'too_long',
      maxLength: TAG_TEXT_SUB_MAX_LENGTH,
    });
  });

  it('글꼴에 있는 글자는 받는다', () => {
    for (const text of ['축하합니다', 'ㅋㅋㅠㅠ', 'Happy Day!', '100% 2027.1.26', '“고마워” ‘꽃’', '25℃ ×2']) {
      expect(tagLineProblem('sub', text)).toBeNull();
    }
  });

  it('글꼴에 없는 글자는 한 번씩만 알려 준다', () => {
    expect(tagLineProblem('main', '축하♥♥')).toEqual({ kind: 'unsupported', characters: ['♥'] });
    expect(tagLineProblem('main', '祝開業')).toEqual({
      kind: 'unsupported',
      characters: ['祝', '開', '業'],
    });
    expect(tagLineProblem('sub', '엄마·아빠 ★')).toEqual({
      kind: 'unsupported',
      characters: ['·', '★'],
    });
    // 피부색·결합 이모지도 받지 않는다.
    expect(tagLineProblem('main', '축하❤️👍🏻')?.kind).toBe('unsupported');
    // 자모 뒤에 숨은 채움 글자(U+3164)는 빈칸처럼 보여 받지 않는다.
    expect(tagLineProblem('main', '\u3164')?.kind).toBe('unsupported');
  });

  it('손님에게 보일 말을 만든다', () => {
    expect(tagLineProblemMessage('main', { kind: 'empty' })).toBe('택 문구의 큰 줄을 적어 주세요.');
    expect(tagLineProblemMessage('sub', { kind: 'too_long', maxLength: 20 })).toBe(
      '택 문구의 작은 줄은 20자까지 쓸 수 있어요.',
    );
    expect(
      tagLineProblemMessage('main', { kind: 'unsupported', characters: ['♥', '★'] }),
    ).toBe('택에 새길 수 없는 글자가 있어요: ♥ ★ 한글, 영어, 숫자와 기본 기호로 적어 주세요.');
  });
});

describe('문구를 받는 선택지의 자리', () => {
  const group = (...asks: Array<boolean | undefined>) => ({
    choices: asks.map((asksTagText) => ({ asksTagText })),
  });

  it('한 묶음 안에는 여러 개여도 되고, 두 묶음에 나뉘면 안 된다', () => {
    expect(hasTagTextGroupConflict([])).toBe(false);
    expect(hasTagTextGroupConflict([group(undefined, true, true), group(false, undefined)])).toBe(false);
    expect(hasTagTextGroupConflict([group(true), group(undefined), group(false, true)])).toBe(true);
  });
});

describe('저장된 택 글 읽기', () => {
  it('화분 순서대로 읽고 작은 줄이 없으면 빈 문자열로 둔다', () => {
    expect(readTagTexts([{ main: '축하합니다', sub: '엄마' }, { main: '사랑해요' }])).toEqual([
      { main: '축하합니다', sub: '엄마' },
      { main: '사랑해요', sub: '' },
    ]);
  });

  it('없거나 모양이 다르면 빈 배열이다', () => {
    for (const value of [undefined, null, 'x', [{ main: '' }], [{ sub: '엄마' }], [{ main: '축하' }, null]]) {
      expect(readTagTexts(value)).toEqual([]);
    }
  });
});
