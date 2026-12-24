import { describe, expect, it } from 'vitest';
import { assignPhotoKind, photoByKindBody, photoKindOf } from './photoKind';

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

describe('저장 본문의 사진 종류', () => {
  it('등록: 고른 종류가 없으면 칸을 넣지 않는다', () => {
    expect(photoByKindBody(['a'], {}, false)).toEqual({});
    expect(photoByKindBody(['a'], { whole: 'gone' }, false)).toEqual({});
  });

  it('등록: 고른 종류가 있으면 올린 사진 것만 넣는다', () => {
    expect(photoByKindBody(['b', 'a'], { whole: 'a', closeup: 'gone' }, false)).toEqual({
      photoByKind: { whole: 'a' },
    });
  });

  it('수정: 원래 없던 상품에서 고르지 않으면 칸을 넣지 않고, 고르면 넣는다', () => {
    expect(photoByKindBody(['a'], {}, false)).not.toHaveProperty('photoByKind');
    expect(photoByKindBody(['a'], { scale: 'a' }, false)).toEqual({ photoByKind: { scale: 'a' } });
  });

  it('수정: 원래 있던 상품에서 모두 지우거나 낡은 값만 남으면 빈 객체를 넣어 지운다', () => {
    expect(photoByKindBody(['a'], {}, true)).toEqual({ photoByKind: {} });
    expect(photoByKindBody(['a'], { whole: 'gone' }, true)).toEqual({ photoByKind: {} });
  });
});
