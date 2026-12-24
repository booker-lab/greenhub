import { describe, expect, it } from 'vitest';
import { assignPhotoKind, photoKindOf } from './photoKind';

describe('사진 종류 고르기', () => {
  it('사진에 종류를 주고, 다시 고르면 이전 종류는 비운다', () => {
    const first = assignPhotoKind({}, 'a', 'whole');
    expect(first).toEqual({ whole: 'a' });
    expect(photoKindOf(first, 'a')).toBe('whole');
    expect(assignPhotoKind(first, 'a', 'scale')).toEqual({ scale: 'a' });
  });

  it('다른 사진이 쓰는 종류를 고르면 그쪽에서 옮겨 온다', () => {
    const moved = assignPhotoKind({ whole: 'a', closeup: 'b' }, 'b', 'whole');
    expect(moved).toEqual({ whole: 'b' });
    expect(photoKindOf(moved, 'a')).toBe('');
  });

  it('고르지 않음은 그 사진의 종류만 지우고 받은 값은 바꾸지 않는다', () => {
    const before = { whole: 'a', closeup: 'b' };
    expect(assignPhotoKind(before, 'a', '')).toEqual({ closeup: 'b' });
    expect(before).toEqual({ whole: 'a', closeup: 'b' });
  });
});
