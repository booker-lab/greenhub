// 사진 올리기 흉내 — 셀러의 사진 올리기(Firebase Storage)에 예시 사진으로 답한다. 하네스는 Storage 에뮬레이터를
// 띄우지 않으므로, 브라우저가 그 주소로 보낸 요청을 shots.mjs가 여기서 끝낸다. 올린 내용은 저장하지 않고,
// 이름 끝의 순번(`_0.jpg`)으로 고른 예시 사진을 돌려준다.
// 휴대폰 미리보기(--phone)는 요청을 가로챌 수 없어 같은 답을 주는 서버를 따로 띄운다(phone-storage.mjs).
import fs from 'node:fs';
import { listPhotos } from './photos.mjs';

/** 앱의 로컬 Storage 주소(apps/seller/src/lib/firebase.ts). */
const STORAGE_HOST = '127.0.0.1:9199';
const HEADERS = { 'access-control-allow-origin': '*' };

function photoFile(name) {
  const photos = listPhotos();
  const index = Number(/_(\d+)\.jpg$/.exec(name)?.[1] ?? 0);
  return fs.readFileSync(photos[index % photos.length].file);
}

/** `/v0/b/<버킷>/o/<이름>` 주소의 객체 이름. */
export const objectName = (url) => decodeURIComponent(url.pathname.split('/o/')[1] ?? '');

/** uploadBytes·getDownloadURL이 읽는 객체 정보. 앱은 downloadTokens로 사진 주소를 만든다. */
export const storageMetadata = (name, bucket) => ({
  name,
  bucket,
  contentType: 'image/jpeg',
  downloadTokens: 'visual',
});

/** Storage 요청이면 답하고 true, 아니면 아무것도 하지 않고 false. */
export async function fulfillStorage(route) {
  const request = route.request();
  const url = new URL(request.url());
  // next/image가 줄여 달라고 하는 올린 사진도 여기서 답한다(next 서버는 올린 사진을 받을 곳이 없다).
  if (url.pathname === '/_next/image') {
    const source = URL.parse(url.searchParams.get('url') ?? '');
    if (source?.host !== STORAGE_HOST) return false;
    await route.fulfill({ contentType: 'image/jpeg', body: photoFile(objectName(source)) });
    return true;
  }
  if (url.host !== STORAGE_HOST) return false;
  const name = url.searchParams.get('name') ?? objectName(url);
  if (request.method() === 'GET' && url.searchParams.get('alt') === 'media') {
    await route.fulfill({ headers: HEADERS, contentType: 'image/jpeg', body: photoFile(name) });
    return true;
  }
  await route.fulfill({
    headers: HEADERS,
    json: storageMetadata(name, url.pathname.split('/')[3]),
  });
  return true;
}
