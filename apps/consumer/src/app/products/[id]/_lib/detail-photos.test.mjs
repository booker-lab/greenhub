import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../../../../test-support/load-source.mjs';

const load = createSourceLoader();
const { resolveDetailPhotos } = load('@/app/products/[id]/_lib/detail-photos');
const { resolvePhotoByKind } = load('@/lib/product-photo-kind');
const { flowerTopicTitle } = load('@/app/products/[id]/_lib/flower-topic');

test('종류를 고른 사진은 정해진 순서와 짧은 이름으로, 나머지는 올린 순서로 뒤에 온다', () => {
  const { slides, byKind } = resolveDetailPhotos({
    images: ['a', 'b', 'c', 'd'],
    photoByKind: { packed: 'a', whole: 'd', closeup: 'b' },
  });
  assert.deepEqual(slides, [
    { src: 'd', label: '전체' },
    { src: 'b', label: '가까이' },
    { src: 'a', label: '포장' },
    { src: 'c', label: null },
  ]);
  assert.deepEqual(byKind, { whole: 'd', closeup: 'b', packed: 'a' });
});

test('종류가 없으면 이름 없이 올린 순서이고, 같은 사진은 한 번만 보인다', () => {
  assert.deepEqual(resolveDetailPhotos({ images: ['b', 'a', 'b'] }).slides, [
    { src: 'b', label: null },
    { src: 'a', label: null },
  ]);
  // 한 사진을 두 종류로 골라도 사진 줄에는 한 번, 두 구역에는 각각 들어간다.
  const twice = resolveDetailPhotos({
    images: ['a'],
    photoByKind: { whole: 'a', closeup: 'a' },
  });
  assert.deepEqual(twice.slides, [{ src: 'a', label: '전체' }]);
  assert.deepEqual(twice.byKind, { whole: 'a', closeup: 'a' });
  assert.deepEqual(resolveDetailPhotos(null), { slides: [], byKind: {} });
});

test('images에 없는 주소와 모르는 종류는 무시하고, 남는 것이 없으면 빈 객체다', () => {
  assert.deepEqual(resolvePhotoByKind(['a'], { whole: 'gone', closeup: 'a', other: 'a' }), {
    closeup: 'a',
  });
  for (const value of [undefined, null, 'a', {}, { whole: 3 }, { whole: 'gone' }]) {
    assert.deepEqual(resolvePhotoByKind(['a'], value), {});
  }
  assert.deepEqual(resolvePhotoByKind(undefined, { whole: 'a' }), {});
});

test('꽃 소개 제목은 이름의 끝소리에 맞는 조사를 쓴다', () => {
  assert.equal(flowerTopicTitle('만천홍'), '만천홍은 이런 꽃이에요');
  assert.equal(flowerTopicTitle('오렌지 글로우'), '오렌지 글로우는 이런 꽃이에요');
  assert.equal(flowerTopicTitle('K9'), 'K9은 이런 꽃이에요');
  assert.equal(flowerTopicTitle('V3'), 'V3는 이런 꽃이에요');
  assert.equal(flowerTopicTitle('Big Lip'), 'Big Lip, 이런 꽃이에요');
});
