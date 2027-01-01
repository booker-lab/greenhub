import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closePhotoHref,
  isPhotoOpen,
  openOrderHref,
  openPhotoHref,
  openSheetHref,
  openSheetPhotoHref,
  readInPlaceParams,
  readOpenOrderId,
} from './in-place-path';

const at = (path: string) => `https://driver.example${path}`;
const paramsOf = (path: string) => readInPlaceParams(new URL(at(path)).hash);

/** 배송표를 켠 판과 끈 판. */
async function build(enabled: boolean) {
  vi.resetModules();
  vi.doMock('../../../lib/delivery-sheet/offline-path', () => ({
    DELIVERY_SHEET_ENABLED: enabled,
  }));
  return import('./in-place-path');
}
afterEach(() => {
  vi.doUnmock('../../../lib/delivery-sheet/offline-path');
});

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

  it('배송표를 끈 판에서는 배송표 주소로 들어와도 배송 목록이다', async () => {
    const { isPhotoOpen, isSheetOpen, listHrefFrom, readInPlaceParams, readOpenOrderId } =
      await build(false);
    const params = readInPlaceParams('#sheet=1&order=h1&photo=1');
    expect([isSheetOpen(params), readOpenOrderId(params), isPhotoOpen(params)]).toEqual([
      false,
      null,
      false,
    ]);
    // 목록에서 연 주문은 그대로 열린다.
    expect(readOpenOrderId(readInPlaceParams('#order=h1'))).toBe('h1');
    expect(listHrefFrom(at('/board#sheet=1&order=a&photo=1'), '/board')).toBe('/board');
  });

  it('배송표에서 연 촬영 화면은 배송표로, 목록에서 연 화면은 목록으로 돌아간다', async () => {
    const { isSheetOpen, listHrefFrom } = await build(true);
    const sheet = openSheetHref(at('/board?tab=delivering'));
    expect(sheet).toBe('/board?tab=delivering#sheet=1');
    const photo = openSheetPhotoHref(at(sheet), 'order-1');
    expect(isSheetOpen(paramsOf(photo))).toBe(true);
    expect(readOpenOrderId(paramsOf(photo))).toBe('order-1');
    expect(isPhotoOpen(paramsOf(photo))).toBe(true);
    expect(listHrefFrom(at(photo), '/board?tab=delivering')).toBe(sheet);
    expect(listHrefFrom(at(openOrderHref(at('/board'), 'order-1')), '/board?tab=delivering')).toBe(
      '/board?tab=delivering',
    );
  });
});
