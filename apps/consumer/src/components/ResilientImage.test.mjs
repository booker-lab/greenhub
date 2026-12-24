import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const componentDirectory = dirname(fileURLToPath(import.meta.url));
const source = (relativePath) => readFileSync(join(componentDirectory, relativePath), 'utf8');

const resilientSource = source('ResilientImage.tsx');
const bannerSource = source('HeroBanner.tsx');
const productCardSource = source('ProductCard.tsx');
const productPhotoSource = source('ProductPhoto.tsx');
const homeSource = source('HomeProductList.tsx');
const deadlineSource = source('DeadlineSection.tsx');
const productImagesSource = source('../app/products/[id]/_components/ProductImages.tsx');
const productInfoSource = source('../app/products/[id]/_components/ProductInfo.tsx');
const productActionsSource = source('../app/products/[id]/_components/LegacyProductActions.tsx');

test('공통 이미지 경계는 원본과 대체 이미지 실패를 각각 한 번만 처리한다', () => {
  assert.match(resilientSource, /^'use client';/);
  assert.match(resilientSource, /import Image, \{ type ImageProps \} from 'next\/image';/);
  assert.match(resilientSource, /type ImagePhase = 'primary' \| 'fallback' \| 'terminal';/);
  assert.match(resilientSource, /fallbackSrc && fallbackSrc !== src/);
  assert.match(resilientSource, /return 'terminal';/);
  assert.match(resilientSource, /onError=\{handleError\}/);
  assert.match(resilientSource, /phase === 'terminal'/);
});

test('배너 사진 실패는 이미지 구획만 숨기고 문구와 버튼은 유지한다', () => {
  assert.match(bannerSource, /import ResilientImage from '@\/components\/ResilientImage';/);
  assert.match(bannerSource, /<ResilientImage/);
  assert.doesNotMatch(bannerSource, /fallbackSrc=/);
  assert.match(bannerSource, /banner\.headline/);
  assert.match(bannerSource, /banner\.cta1/);
});

test('상품 대표 사진이 없거나 실패하면 난초 그림이나 같은 로컬 대체 이미지를 보인다', () => {
  for (const componentSource of [homeSource, deadlineSource, productImagesSource]) {
    assert.match(componentSource, /ResilientImage/);
    assert.match(componentSource, /fallbackSrc=\{PRODUCT_IMAGE_FALLBACK\}/);
  }
  // 검색·예전 목록 카드는 회차 타일과 같은 사진이다. 사진이 없거나 실패하면 둘 다 난초 그림으로 바뀐다.
  assert.match(productCardSource, /<ProductPhoto\s+src=\{product\.images\?\.\[0\]\}/);
  assert.match(productPhotoSource, /<ResilientImage[\s\S]*?fallback=\{pending\}/);
  assert.match(productPhotoSource, /\) : \(\s*pending\s*\)/);
  // 2026-10-03부터 앱 아이콘 대신 전용 대체 그림(design-standard.md §7)
  assert.match(resilientSource, /PRODUCT_IMAGE_FALLBACK = '\/images\/product-placeholder\.png'/);
});

test('자유 비율 상세 이미지 실패는 해당 이미지만 숨긴다', () => {
  assert.match(resilientSource, /export function HideOnErrorImage/);
  assert.match(resilientSource, /if \(failed\) return null;/);
  assert.match(productInfoSource, /<HideOnErrorImage/);
});

test('스토어 로고 미등록과 로드 실패는 같은 첫 글자 아바타로 수렴한다', () => {
  assert.match(productActionsSource, /function StoreInitialAvatar/);
  assert.match(productActionsSource, /fallback=\{<StoreInitialAvatar name=\{store\.name\} \/>\}/);
  assert.match(productActionsSource, /<StoreInitialAvatar name=\{store\.name\} \/>/);
  assert.match(productActionsSource, /name\.trim\(\)\.charAt\(0\) \|\| '그'/);
});
