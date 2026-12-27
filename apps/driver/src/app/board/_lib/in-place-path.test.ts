import { describe, expect, it } from 'vitest';
import {
  closePhotoHref,
  isPhotoOpen,
  openOrderHref,
  openPhotoHref,
  readInPlaceParams,
  readOpenOrderId,
} from './in-place-path';

const at = (path: string) => `https://driver.example${path}`;
const paramsOf = (path: string) => readInPlaceParams(new URL(at(path)).hash);

describe('앱 안에서 여는 화면 주소', () => {
  it('목록 → 상세 → 촬영은 경로와 쿼리를 그대로 두고 해시만 더한다(서버와 Next가 보는 주소는 그대로다)', () => {
    const detail = openOrderHref(at('/board?tab=delivering'), 'order-1');
    expect(detail).toBe('/board?tab=delivering#order=order-1');
    expect(readOpenOrderId(paramsOf(detail))).toBe('order-1');
    expect(isPhotoOpen(paramsOf(detail))).toBe(false);

    const photo = openPhotoHref(at(detail));
    expect(photo).toBe('/board?tab=delivering#order=order-1&photo=1');
    expect(readOpenOrderId(paramsOf(photo))).toBe('order-1');
    expect(isPhotoOpen(paramsOf(photo))).toBe(true);
    expect(closePhotoHref(at(photo))).toBe(detail);
  });

  it('바로 연 상세 주소에서도 촬영만 여닫는다', () => {
    const photo = openPhotoHref(at('/board/order-1'));
    expect(photo).toBe('/board/order-1#photo=1');
    expect(closePhotoHref(at(photo))).toBe('/board/order-1');
  });

  it('주문이 없거나 형식이 다르면 열린 주문이 아니다', () => {
    for (const path of [
      '/board',
      '/board?order=order-1',
      '/board#order=',
      '/board#order=a%2Fb',
      '/board#order=..',
    ]) {
      expect(readOpenOrderId(paramsOf(path))).toBeNull();
    }
  });
});
