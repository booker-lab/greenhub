import {
  ImageReencodeError,
  imageFileRejection,
  imageReencodeFailureMessage,
  SOURCE_IMAGE_MAX_BYTES,
} from './image-reencode';

/** 상품 한 개에 올릴 수 있는 사진 수. */
export const PRODUCT_IMAGE_MAX = 5;

export interface ImageFailure {
  /** 고른 순서(1부터). */
  position: number;
  name: string;
  reason: string;
}

export interface ImageBatchResult {
  urls: string[];
  failures: ImageFailure[];
}

/**
 * 고른 사진을 한 장씩 올린다. 못 올린 사진이 있어도 나머지는 계속 올리고, 사진마다 이유를 남긴다.
 * 동시에 디코드하면 휴대폰에서 원본 비트맵이 한꺼번에 메모리에 올라가므로 차례로 처리한다.
 */
export async function uploadImageBatch(
  files: readonly File[],
  room: number,
  upload: (file: File, index: number) => Promise<string>,
): Promise<ImageBatchResult> {
  const result: ImageBatchResult = { urls: [], failures: [] };
  for (const [index, file] of files.entries()) {
    const fail = (reason: string) =>
      result.failures.push({ position: index + 1, name: file.name, reason });
    const rejection = imageFileRejection(file, SOURCE_IMAGE_MAX_BYTES);
    if (rejection) {
      fail(rejection);
      continue;
    }
    if (result.urls.length >= room) {
      fail(`사진은 ${PRODUCT_IMAGE_MAX}장까지 올릴 수 있어요.`);
      continue;
    }
    try {
      result.urls.push(await upload(file, index));
    } catch (error) {
      fail(
        error instanceof ImageReencodeError
          ? imageReencodeFailureMessage(error.reason)
          : '올리지 못했어요. 인터넷 연결을 확인하고 다시 골라 주세요.',
      );
    }
  }
  return result;
}
