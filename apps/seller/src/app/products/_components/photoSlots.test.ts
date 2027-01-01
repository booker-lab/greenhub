import { describe, expect, it } from 'vitest';
import {
  hasPhotoRoom,
  movePhoto,
  namePhoto,
  placePhoto,
  removePhoto,
  unnamedPhotos,
} from './photoSlots';

describe('사진 칸', () => {
  it('이름 없는 사진 1장에서 시작해 다섯 칸을 채우면 전체가 대표 사진이다', () => {
    let photos = { images: ['old'], photoByKind: {} };
    expect(unnamedPhotos(photos)).toEqual(['old']);
    photos = namePhoto(photos, 'old', 'closeup');
    photos = placePhoto(photos, 'scale', 's');
    photos = placePhoto(photos, 'packed', 'p');
    photos = placePhoto(photos, 'placed', 'h');
    expect(photos.images).toEqual(['old', 's', 'p', 'h']);
    expect(hasPhotoRoom(photos)).toBe(true);
    expect(hasPhotoRoom(photos, 1)).toBe(false);
    photos = placePhoto(photos, 'whole', 'w');
    expect(photos).toEqual({
      images: ['w', 'old', 's', 'p', 'h'],
      photoByKind: { whole: 'w', closeup: 'old', scale: 's', packed: 'p', placed: 'h' },
    });
    expect(hasPhotoRoom(photos)).toBe(false);
  });

  it('찬 칸에 올리면 그 사진과 바뀌고 장수와 순서가 그대로다', () => {
    expect(
      placePhoto({ images: ['a', 'b'], photoByKind: { closeup: 'a', scale: 'b' } }, 'closeup', 'n'),
    ).toEqual({ images: ['n', 'b'], photoByKind: { closeup: 'n', scale: 'b' } });
  });

  it('옮길 칸이 차 있으면 두 사진의 자리를 바꾸고, 전체로 옮긴 사진이 대표가 된다', () => {
    const photos = { images: ['a', 'b', 'c'], photoByKind: { whole: 'a', closeup: 'b' } };
    expect(movePhoto(photos, 'closeup', 'whole')).toEqual({
      images: ['b', 'a', 'c'],
      photoByKind: { whole: 'b', closeup: 'a' },
    });
    expect(movePhoto(photos, 'closeup', 'packed')).toEqual({
      images: ['a', 'b', 'c'],
      photoByKind: { whole: 'a', packed: 'b' },
    });
  });

  it('찬 칸을 고르면 있던 사진은 지우지 않고 이름 없는 사진이 된다', () => {
    const next = namePhoto({ images: ['a', 'b'], photoByKind: { packed: 'a' } }, 'b', 'packed');
    expect(next).toEqual({ images: ['a', 'b'], photoByKind: { packed: 'b' } });
    expect(unnamedPhotos(next)).toEqual(['a']);
  });

  it('빼면 그 사진과 칸만 비고 나머지 순서는 그대로다', () => {
    expect(
      removePhoto({ images: ['a', 'b', 'c'], photoByKind: { whole: 'a', scale: 'c' } }, 'a'),
    ).toEqual({ images: ['b', 'c'], photoByKind: { scale: 'c' } });
  });
});
