import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reloadNotice } from './reload-notice';

describe('신호가 없을 때의 화면에서 새로 받기', () => {
  it('배송표를 보고 있었으면 배송표를 다시 받는다고 말한다', () => {
    const hasSheet = true;
    expect(reloadNotice({ hasSheet, connected: true, offline: false })).toEqual({
      message: '다시 연결됐어요. 배송표를 새로 받을 수 있어요.',
      button: '다시 받기',
    });
    expect(reloadNotice({ hasSheet, connected: false, offline: true })).toEqual({
      message: '신호가 잡히면 배송표를 다시 받아 주세요.',
      button: '다시 받기',
    });
    expect(reloadNotice({ hasSheet, connected: false, offline: false })).toEqual({
      message: '배송표를 새로 받지 못했어요. 잠시 뒤 다시 받아 주세요.',
      button: '다시 받기',
    });
  });

  it('받아 둔 배송표가 없으면 목록을 연다고 말한다', () => {
    const hasSheet = false;
    for (const [connected, offline, words] of [
      [true, false, '다시 열어 볼 수 있어요'],
      [false, true, '신호가 없어'],
      [false, false, '잠시 뒤'],
    ] as const) {
      const notice = reloadNotice({ hasSheet, connected, offline });
      expect(notice.button).toBe('배송 목록 열기');
      expect(notice.message).toContain(words);
    }
  });

  it('버튼이 말한 화면을 연다', () => {
    const screen = readFileSync(new URL('./offline-sheet.tsx', import.meta.url), 'utf8');
    expect(screen).toContain('onClick={() => reloadBoard(hasSheet)}');
    expect(screen).toMatch(/replaceInPlace\(withSheet \? openSheetHref\(list\) : LIST_PATH\)/);
  });
});
