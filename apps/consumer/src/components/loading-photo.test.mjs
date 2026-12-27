import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

// 불러오는 자리의 사진이 본 화면의 큰 사진과 같은 파일(주소·크기)을 받아야 사진을 두 번 받지 않고 그대로 이어진다.

const { load, mount } = createRenderer({
  '@greenhub/ui/components/button': {},
  '@/components/Button': { Button: 'button' },
  '@/components/SiteHeader': { default: () => null },
  // 남은 시간을 세는 타이머가 시험을 붙잡지 않게 한다.
  '@/components/DeadlineStrip': { __esModule: true, default: () => null },
  '@/components/RoundTile': { FULL_TILE_GRID: '' },
  '@/hooks/useCart': { useCart: () => ({ itemCount: 0 }) },
  '@/hooks/useVisibleCartCount': { cartBadgeLabel: String },
  '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
  '@fontsource/nanum-pen-script/400.css': {},
  'next/image': { __esModule: true, default: 'img' },
  'next/link': { __esModule: true, default: 'a' },
  'next/navigation': { useRouter: () => ({}) },
});
const draw = (component, props) => mount(component, props).start();
const images = (nodes) => nodes.filter(({ type }) => type === 'img').map(({ props }) => props);
const fileOf = ({ src, sizes, fill, preload, fetchPriority, style }) => ({
  src,
  sizes,
  fill,
  preload,
  fetchPriority,
  style,
});

test('홈: 불러오는 자리의 사진은 큰 사진과 같은 파일이고, 모르면 빈 자리다', () => {
  const Skeleton = load('@/components/HomeSkeleton').default;
  const Hero = load('@/components/HomeRoundHero').default;
  const schedule = {
    orderOpenAt: '2027-01-17T01:00:00.000Z',
    orderCloseAt: '2027-01-24T15:00:00.000Z',
    auctionAt: '2027-01-24T22:00:00.000Z',
    deliveryStartAt: '2027-01-25T15:00:00.000Z',
    deliveryEndAt: '2027-01-26T00:00:00.000Z',
  };
  const item = {
    id: 'item-1',
    productNameSnapshot: '빅립',
    productImageUrlSnapshot: 'https://img.test/a.jpg',
    status: 'ACTIVE',
    displayOrder: 0,
  };
  const [shown] = images(
    draw(Hero, {
      round: { id: 'round-1', name: '회차', status: 'OPEN', schedule, items: [item] },
      nextRoundNotice: null,
      storeName: null,
    }),
  );
  const loading = images(draw(Skeleton, { label: '불러오는 중', photo: item.productImageUrlSnapshot }));
  assert.equal(loading.length, 1);
  assert.deepEqual(fileOf(loading[0]), fileOf(shown));
  assert.equal(loading[0].alt, '');
  assert.deepEqual(images(draw(Skeleton, { label: '불러오는 중' })), []);
});

test('상품: 불러오는 자리의 사진은 첫 사진과 같은 파일이고, 예시 사진 표시도 함께 보인다', () => {
  const { RoundDetailSkeleton } = load('@/app/products/[id]/_components/RoundDetailFrame');
  const Photos = load('@/app/products/[id]/_components/RoundProductPhotos').default;
  const src = 'https://img.test/a.jpg';
  const [shown] = images(draw(Photos, { photos: [{ src, label: null }], name: '빅립' }));
  const nodes = draw(RoundDetailSkeleton, { label: '불러오는 중', photo: src });
  assert.equal(images(nodes).length, 1);
  assert.deepEqual(fileOf(images(nodes)[0]), fileOf(shown));
  assert.ok(nodes.some(({ text }) => text === '예시 사진'));

  const empty = draw(RoundDetailSkeleton, { label: '불러오는 중' });
  assert.deepEqual(images(empty), []);
  assert.ok(!empty.some(({ text }) => text === '예시 사진'));
});
