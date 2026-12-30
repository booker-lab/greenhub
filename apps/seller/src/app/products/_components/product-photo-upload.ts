import { PRODUCT_IMAGE_ENCODE, reencodeImageToJpeg } from './image-reencode';

/**
 * 상품 사진 한 장을 Storage에 올리고 주소를 돌려주는 함수를 만든다. Storage SDK는 올릴 때만 불러온다.
 * canvas로 다시 그려 EXIF(촬영 위치 등)를 지운 JPEG만 올린다. 원본 파일명도 쓰지 않는다.
 */
export function createProductPhotoUpload(storeId: string) {
  const batchId = Date.now();
  const sdk = Promise.all([
    import('firebase/storage'),
    import('@/lib/firebase').then((m) => m.getFirebaseStorage()),
    import('@/lib/firebase-lazy').then((m) => m.waitForFirebaseSignIn()),
  ]);
  // 올릴 사진이 하나도 없으면 아무도 기다리지 않는다. 실패는 사진마다 알린다.
  sdk.catch(() => {});
  return async (file: File, index: number): Promise<string> => {
    const [{ getDownloadURL, ref: storageRef, uploadBytes }, storage] = await sdk;
    const jpeg = await reencodeImageToJpeg(file, PRODUCT_IMAGE_ENCODE);
    const r = storageRef(storage, `products/${storeId}/${batchId}_${index}.jpg`);
    await uploadBytes(r, jpeg, { contentType: 'image/jpeg' });
    return getDownloadURL(r);
  };
}
