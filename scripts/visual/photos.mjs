// 화면 확인용 상품 사진 — fixture가 쓰는 사진 주소와, 그 주소에 대신 응답할 로컬 파일을 잇는다.
//
// 앱은 상품 사진을 https://firebasestorage.googleapis.com/v0/b/<버킷>/o/** 에서만 받는다(apps/*/next.config.ts).
// fixture는 그 모양의 주소를 쓰고, 실제 요청은 가짜 API(mock-api.mjs)가 로컬 파일로 답한다.
// - next 서버의 이미지 최적화(/_next/image): node-guard.cjs가 요청을 가짜 API로 돌린다.
// - 브라우저가 직접 받는 <img>: shots.mjs·focus-trap.mjs가 fulfillPhoto로 가짜 API의 응답을 돌려준다.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 저장소 밖 사진 폴더. 있으면 그 폴더의 jpg를 이름순으로 예시 사진 대신 쓴다. */
export const PHOTO_DIR_ENV = 'GREENHUB_VISUAL_PHOTO_DIR';
/** 사진 주소의 버킷. start.mjs가 앱에 준 Firebase 프로젝트에 맞춰 정한다. */
export const PHOTO_BUCKET_ENV = 'GREENHUB_VISUAL_PHOTO_BUCKET';
export const DEFAULT_PHOTO_BUCKET = 'greenhub-visual.appspot.com';
export const PHOTO_HOST = 'firebasestorage.googleapis.com';

const DEFAULT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/photos');
// 예시 사진 순서: 첫 상품(핑크)·둘째 상품(붉은 꽃)의 색에 맞춘다.
const DEFAULT_FILES = ['pink-stripe.jpg', 'magenta-pot.jpg', 'white-row.jpg'];

/** 사진 목록 [{ file, pathname, search }]. dir이 비면 저장소의 예시 사진이다. */
export function listPhotos({
  dir = process.env[PHOTO_DIR_ENV],
  bucket = process.env[PHOTO_BUCKET_ENV] || DEFAULT_PHOTO_BUCKET,
} = {}) {
  const root = dir ? path.resolve(dir) : DEFAULT_DIR;
  let names = DEFAULT_FILES;
  if (dir) {
    if (!fs.existsSync(root)) throw new Error(`${PHOTO_DIR_ENV} 폴더가 없습니다: ${root}`);
    names = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.jpe?g$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    if (names.length === 0) throw new Error(`${PHOTO_DIR_ENV} 폴더에 jpg가 없습니다: ${root}`);
  }
  return names.map((name) => {
    const file = path.join(root, name);
    // next는 최적화한 이미지를 주소로 캐시한다. 내용이 바뀌면 주소도 바뀌게 해 예전 사진이 찍히지 않게 한다.
    const token = createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
    return {
      file,
      pathname: `/v0/b/${bucket}/o/${encodeURIComponent(`products/store-visual-0001/${name}`)}`,
      search: `?alt=media&token=${token}`,
    };
  });
}

/** 고른 순번(0부터)의 사진 주소 목록. 사진이 모자라면 앞에서부터 다시 쓰고, 같은 사진은 한 번만 넣는다. */
export function photoUrls(...slots) {
  const photos = listPhotos();
  const urls = slots.map((slot) => {
    const { pathname, search } = photos[slot % photos.length];
    return `https://${PHOTO_HOST}${pathname}${search}`;
  });
  return [...new Set(urls)];
}

/** 브라우저의 사진 요청이면 가짜 API가 준 파일로 답하고 true, 아니면 아무것도 하지 않고 false. */
export async function fulfillPhoto(route, apiBase) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.hostname !== PHOTO_HOST || request.method() !== 'GET') return false;
  const res = await fetch(`${apiBase}${url.pathname}${url.search}`);
  await route.fulfill({
    status: res.status,
    contentType: res.headers.get('content-type') ?? undefined,
    body: Buffer.from(await res.arrayBuffer()),
  });
  return true;
}
