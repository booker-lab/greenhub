import { DETAIL_PACKAGE_MAX_BYTES, type DetailPackage } from '@greenhub/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  detailPackageTitle,
  isSameFlowerName,
  readDetailPackageFile,
  unknownFieldsMessage,
} from './detail-package-file';

const pkg = (value: Partial<DetailPackage> = {}): DetailPackage => ({
  createdAt: '2027-01-11T15:20:00+09:00',
  product: {},
  variety: {},
  photos: [],
  unknownFields: [],
  ...value,
});

describe('상세페이지 파일 읽기', () => {
  it('한도보다 큰 파일은 열지 않는다', async () => {
    const text = vi.fn();
    const result = await readDetailPackageFile({ size: DETAIL_PACKAGE_MAX_BYTES + 1, text });
    expect(result).toEqual({ ok: false, message: '파일이 20MB보다 커요.' });
    expect(text).not.toHaveBeenCalled();
  });

  it('열지 못하거나 약속에 맞지 않으면 이유를 말한다', async () => {
    const closed = { size: 10, text: () => Promise.reject(new Error('NotReadable')) };
    expect(await readDetailPackageFile(closed)).toMatchObject({
      ok: false,
      message: expect.stringContaining('파일을 열지 못했어요'),
    });
    expect(await readDetailPackageFile({ size: 2, text: async () => '{}' })).toEqual({
      ok: false,
      message: '상세페이지 파일이 아니에요.',
    });
  });

  it('꽃 이름은 앞뒤 공백과 대소문자를 보지 않고 비교한다', () => {
    expect(isSameFlowerName(' Lisa ', 'lisa')).toBe(true);
    expect(isSameFlowerName('리사', '리사 핑크')).toBe(false);
  });

  it('어느 꽃의 언제 만든 파일인지 한국 시각으로 쓴다', () => {
    expect(detailPackageTitle(pkg({ product: { name: '리사' } }))).toBe(
      '리사(1월 11일 15:20에 만든 파일)',
    );
    expect(
      detailPackageTitle(pkg({ variety: { name: '리사' }, createdAt: '2027-01-11T16:05:00Z' })),
    ).toBe('리사(1월 12일 01:05에 만든 파일)');
    expect(detailPackageTitle(pkg())).toBe('꽃 이름이 없는 파일(1월 11일 15:20에 만든 파일)');
  });

  it('모르는 칸은 다섯 개까지 이름을 보인다', () => {
    expect(unknownFieldsMessage([])).toBeNull();
    expect(unknownFieldsMessage(['product.price'])).toBe(
      '셀러앱이 모르는 내용이라 넣지 않았어요: product.price',
    );
    expect(unknownFieldsMessage(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe(
      '셀러앱이 모르는 내용이라 넣지 않았어요: a, b, c, d, e 외 2개',
    );
  });
});
