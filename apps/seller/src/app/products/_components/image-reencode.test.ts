import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeScaledSize,
  ImageReencodeError,
  imageFileRejection,
  imageReencodeFailureMessage,
  LOGO_IMAGE_ENCODE,
  PRODUCT_IMAGE_ENCODE,
  planNextEncodeStep,
  reencodeImageToJpeg,
  SOURCE_IMAGE_MAX_BYTES,
} from './image-reencode';

describe('computeScaledSize', () => {
  it('긴 변을 maxEdge로 줄이고 비율을 유지한다', () => {
    expect(computeScaledSize(4000, 3000, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(computeScaledSize(3000, 4000, 1024)).toEqual({ width: 768, height: 1024 });
  });

  it('작은 사진은 확대하지 않는다', () => {
    expect(computeScaledSize(800, 600, 2048)).toEqual({ width: 800, height: 600 });
  });

  it('올바르지 않은 크기는 null이다', () => {
    expect(computeScaledSize(0, 600, 2048)).toBeNull();
    expect(computeScaledSize(Number.NaN, 600, 2048)).toBeNull();
  });
});

describe('planNextEncodeStep', () => {
  it('한도 이하면 받아들이고, 넘으면 다음 단계로, 마지막 단계면 포기한다', () => {
    const max = PRODUCT_IMAGE_ENCODE.maxBytes;
    expect(planNextEncodeStep(0, max, PRODUCT_IMAGE_ENCODE)).toBe('accept');
    expect(planNextEncodeStep(0, max + 1, PRODUCT_IMAGE_ENCODE)).toBe('retry');
    expect(
      planNextEncodeStep(PRODUCT_IMAGE_ENCODE.steps.length - 1, max + 1, PRODUCT_IMAGE_ENCODE),
    ).toBe('give-up');
  });

  it('상품·로고 목표 크기는 Storage 규칙 한도(5MB·2MB)보다 작다', () => {
    expect(PRODUCT_IMAGE_ENCODE.maxBytes).toBeLessThan(5 * 1024 * 1024);
    expect(LOGO_IMAGE_ENCODE.maxBytes).toBeLessThan(2 * 1024 * 1024);
  });
});

describe('reencodeImageToJpeg', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubCanvas(
    sizeFor: (width: number) => number,
    original = { width: 4000, height: 3000 },
  ) {
    const drawn: Array<{ width: number; height: number; quality: number }> = [];
    const close = vi.fn();
    // 브라우저처럼 load 때 크기만 알려 준다(촬영 방향을 반영한 크기).
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = original.width;
        naturalHeight = original.height;
        onload: (() => void) | null = null;
        set src(_: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const createBitmap = vi.fn(async (_file: Blob, options: ImageBitmapOptions) => ({
      width: options.resizeWidth ?? original.width,
      height: options.resizeHeight ?? original.height,
      close,
    }));
    vi.stubGlobal('createImageBitmap', createBitmap);
    vi.stubGlobal('document', {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() }),
          toBlob: (callback: (blob: Blob | null) => void, type: string, quality: number) => {
            drawn.push({ width: canvas.width, height: canvas.height, quality });
            callback(new Blob([new Uint8Array(sizeFor(canvas.width))], { type }));
          },
        };
        return canvas;
      },
    });
    return { drawn, close, createBitmap };
  }

  it('원본 바이트(EXIF 포함)가 아니라 canvas에서 다시 만든 JPEG를 돌려준다', async () => {
    const { drawn, close } = stubCanvas(() => 1000);
    const original = new Blob([new TextEncoder().encode('\xff\xd8\xff\xe1Exif GPS')], {
      type: 'image/jpeg',
    });

    const result = await reencodeImageToJpeg(original, PRODUCT_IMAGE_ENCODE);

    expect(result).not.toBe(original);
    expect(result.type).toBe('image/jpeg');
    expect(new TextDecoder().decode(await result.arrayBuffer())).not.toContain('Exif');
    expect(drawn).toEqual([{ width: 2048, height: 1536, quality: 0.85 }]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('목표 크기를 넘으면 더 작은 단계로 다시 인코딩한다', async () => {
    const { drawn } = stubCanvas((width) => (width > 1600 ? 5 * 1024 * 1024 : 1000));

    const result = await reencodeImageToJpeg(new Blob(['x']), PRODUCT_IMAGE_ENCODE);

    expect(result.size).toBe(1000);
    expect(drawn.map((step) => step.width)).toEqual([2048, 1600]);
  });

  it('마지막 단계도 목표 크기를 넘으면 TOO_LARGE로 실패한다', async () => {
    const { close } = stubCanvas(() => 3 * 1024 * 1024);

    await expect(reencodeImageToJpeg(new Blob(['x']), LOGO_IMAGE_ENCODE)).rejects.toMatchObject({
      reason: 'TOO_LARGE',
    });
    await expect(reencodeImageToJpeg(new Blob(['x']), LOGO_IMAGE_ENCODE)).rejects.toBeInstanceOf(
      ImageReencodeError,
    );
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('원본 전체가 아니라 첫 단계 크기로 줄인 비트맵만 받아 두고, 촬영 방향을 지킨다', async () => {
    const { createBitmap, drawn } = stubCanvas(() => 1000, { width: 6048, height: 8064 });

    await reencodeImageToJpeg(new Blob(['x']), PRODUCT_IMAGE_ENCODE);

    expect(createBitmap).toHaveBeenCalledTimes(1);
    expect(createBitmap.mock.calls[0][1]).toMatchObject({
      imageOrientation: 'from-image',
      resizeWidth: 1536,
      resizeHeight: 2048,
    });
    expect(drawn).toEqual([{ width: 1536, height: 2048, quality: 0.85 }]);
  });

  it('작은 사진은 키우지 않는다', async () => {
    const { createBitmap, drawn } = stubCanvas(() => 1000, { width: 800, height: 600 });

    await reencodeImageToJpeg(new Blob(['x']), PRODUCT_IMAGE_ENCODE);

    expect(createBitmap.mock.calls[0][1]).not.toHaveProperty('resizeWidth');
    expect(drawn).toEqual([{ width: 800, height: 600, quality: 0.85 }]);
  });

  it('화소가 너무 많은 사진은 디코드하기 전에 멈추고 이유를 알린다', async () => {
    const { createBitmap } = stubCanvas(() => 1000, { width: 12000, height: 9000 });

    await expect(reencodeImageToJpeg(new Blob(['x']), PRODUCT_IMAGE_ENCODE)).rejects.toMatchObject({
      reason: 'TOO_MANY_PIXELS',
    });
    expect(createBitmap).not.toHaveBeenCalled();
    expect(imageReencodeFailureMessage('TOO_MANY_PIXELS')).toContain('7,000만 화소');
  });
});

describe('원본 용량 한도', () => {
  const MB = 1024 * 1024;
  const jpeg = (size: number) => ({ type: 'image/jpeg', size });

  it('판매자 사진은 12MP·48MP 휴대폰 원본을 받고, 넘으면 몇 MB까지 되는지 알린다', () => {
    for (const size of [8 * MB, 20 * MB, SOURCE_IMAGE_MAX_BYTES]) {
      expect(imageFileRejection(jpeg(size), SOURCE_IMAGE_MAX_BYTES)).toBeNull();
    }
    expect(imageFileRejection(jpeg(SOURCE_IMAGE_MAX_BYTES + 1), SOURCE_IMAGE_MAX_BYTES)).toBe(
      '파일 크기는 30MB 이하만 가능합니다.',
    );
  });

  it('한도를 따로 넘기지 않아도 같은 안전 한도다(원본을 저장소 한도 5MB로 막지 않는다)', () => {
    expect(imageFileRejection(jpeg(8 * MB))).toBeNull();
    expect(imageFileRejection(jpeg(SOURCE_IMAGE_MAX_BYTES + 1))).toBe(
      '파일 크기는 30MB 이하만 가능합니다.',
    );
  });
});

describe('판매자 업로드 배선', () => {
  const photoUpload = readFileSync(new URL('./product-photo-upload.ts', import.meta.url), 'utf8');
  // 등록 화면의 사진 카드와 상세페이지 화면의 사진 칸은 같은 업로드 함수만 쓴다.
  const screens = ['./ImageUpload.tsx', '../[id]/detail-page/PhotoSlots.tsx'].map((file) =>
    readFileSync(new URL(file, import.meta.url), 'utf8'),
  );
  const onboarding = readFileSync(new URL('../../onboarding/page.tsx', import.meta.url), 'utf8');

  it('상품 사진은 재인코딩한 JPEG만 업로드하고 원본 파일명을 경로에 쓰지 않는다', () => {
    expect(photoUpload).toContain('reencodeImageToJpeg(file, PRODUCT_IMAGE_ENCODE)');
    expect(photoUpload).toContain("uploadBytes(r, jpeg, { contentType: 'image/jpeg' })");
    expect(photoUpload).not.toMatch(/uploadBytes\(r, file/);
    expect(photoUpload).not.toContain('file.name}');
    // 저장소는 로그인한 판매자만 받는다. 로그인이 끝난 뒤 올린다.
    expect(photoUpload).toContain('m.waitForFirebaseSignIn()');
    for (const screen of screens) {
      expect(screen).toContain('createProductPhotoUpload(storeId)');
      expect(screen).not.toContain('uploadBytes');
    }
  });

  it('매장 로고는 재인코딩한 JPEG만 업로드한다', () => {
    expect(onboarding).toContain('reencodeImageToJpeg(file, LOGO_IMAGE_ENCODE)');
    expect(onboarding).toContain("uploadBytes(storageRef, jpeg, { contentType: 'image/jpeg' })");
    expect(onboarding).not.toMatch(/uploadBytes\(storageRef, file/);
    // 저장소 한도(2MB)는 줄인 뒤에 지킨다. 원본은 안전 한도만 본다.
    expect(onboarding).toContain('file.size > SOURCE_IMAGE_MAX_BYTES');
    expect(onboarding).not.toMatch(/2 \* 1024 \* 1024/);
  });
});
