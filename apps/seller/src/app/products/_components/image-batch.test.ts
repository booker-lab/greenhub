import { describe, expect, it, vi } from 'vitest';
import { uploadImageBatch } from './image-batch';
import { ImageReencodeError, SOURCE_IMAGE_MAX_BYTES } from './image-reencode';

const photo = (name: string, size = 1000, type = 'image/jpeg') => ({ name, size, type }) as File;
const TOO_BIG = SOURCE_IMAGE_MAX_BYTES + 1;
const HEIC_REASON =
  'HEIC 사진은 올릴 수 없어요. 카메라 설정에서 고효율(HEIC) 저장을 끄고 다시 찍거나, JPG로 바꿔 올려 주세요.';

describe('사진 여러 장 올리기', () => {
  it('요즘 휴대폰 사진(12MP 8MB, 48MP 20MB)은 줄이기 전 크기로 막지 않는다', async () => {
    const MB = 1024 * 1024;
    const result = await uploadImageBatch(
      [photo('12mp.jpg', 8 * MB), photo('48mp.jpg', 20 * MB)],
      5,
      async (file) => file.name,
    );
    expect(result).toEqual({ urls: ['12mp.jpg', '48mp.jpg'], failures: [] });
  });

  it('큰 사진 한 장이 있어도 나머지는 올리고, 안 올라간 사진과 이유를 알린다', async () => {
    const upload = vi.fn(async (file: File) => `url:${file.name}`);
    const result = await uploadImageBatch(
      [
        photo('a.jpg'),
        photo('big.jpg', TOO_BIG),
        photo('b.jpg'),
        photo('c.heic', 10, 'image/heic'),
        // PC 브라우저는 HEIC의 형식을 모르고 빈 값을 준다.
        photo('IMG_1.HEIC', 10, ''),
        photo('d.pdf', 10, 'application/pdf'),
      ],
      5,
      upload,
    );
    expect(result.urls).toEqual(['url:a.jpg', 'url:b.jpg']);
    expect(result.failures).toEqual([
      { position: 2, name: 'big.jpg', reason: '파일 크기는 30MB 이하만 가능합니다.' },
      { position: 4, name: 'c.heic', reason: HEIC_REASON },
      { position: 5, name: 'IMG_1.HEIC', reason: HEIC_REASON },
      { position: 6, name: 'd.pdf', reason: 'JPG, PNG, WebP, GIF 파일만 업로드 가능합니다.' },
    ]);
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it('올리다 한 장이 실패해도 앞뒤 사진은 남긴다', async () => {
    const result = await uploadImageBatch(
      [photo('a.jpg'), photo('broken.jpg'), photo('offline.jpg'), photo('b.jpg')],
      5,
      async (file) => {
        if (file.name === 'broken.jpg') throw new ImageReencodeError('DECODE_FAILED');
        if (file.name === 'offline.jpg') throw new Error('storage/unknown');
        return `url:${file.name}`;
      },
    );
    expect(result.urls).toEqual(['url:a.jpg', 'url:b.jpg']);
    expect(result.failures.map(({ position, reason }) => [position, reason])).toEqual([
      [2, '사진을 읽을 수 없습니다. 다른 사진을 선택해주세요.'],
      [3, '올리지 못했어요. 인터넷 연결을 확인하고 다시 골라 주세요.'],
    ]);
  });

  it('자리가 모자라면 올릴 수 있는 사진부터 채우고, 남은 사진도 알린다', async () => {
    const result = await uploadImageBatch(
      [photo('big.jpg', TOO_BIG), photo('a.jpg'), photo('b.jpg'), photo('c.jpg')],
      2,
      async (file) => file.name,
    );
    // 못 올리는 큰 사진은 자리를 차지하지 않는다.
    expect(result.urls).toEqual(['a.jpg', 'b.jpg']);
    expect(result.failures.map(({ name, reason }) => [name, reason])).toEqual([
      ['big.jpg', '파일 크기는 30MB 이하만 가능합니다.'],
      ['c.jpg', '사진은 5장까지 올릴 수 있어요.'],
    ]);
  });
});
