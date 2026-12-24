'use client';

import {
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  type ProductPhotoKind,
} from '@greenhub/shared';
import { Loader } from '@greenhub/ui/components/loader';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import {
  ImageReencodeError,
  imageFileRejection,
  imageReencodeFailureMessage,
  PRODUCT_IMAGE_ENCODE,
  reencodeImageToJpeg,
} from './image-reencode';
import { assignPhotoKind, type PhotoByKind, photoKindOf } from './photoKind';

// ① 외형 유지(UI 교체 P2b): Mantine Paper(흰 바탕·모서리 16·그림자 xs·안쪽 16)·Text(p, 여백 0)·Group(간격 10) 값.
const TEXT = 'm-0 p-0 text-base font-normal';

const PHOTO_KIND_QUESTION = '무엇을 찍은 사진인가요?';
const PHOTO_KIND_OPTIONS = [
  { value: '', label: '고르지 않음' },
  ...PRODUCT_PHOTO_KINDS.map((kind) => ({ value: kind, label: PRODUCT_PHOTO_KIND_LABELS[kind] })),
];

interface ImageUploadProps {
  storeId: string;
  images: string[];
  onChange: (images: string[]) => void;
  photoByKind: PhotoByKind;
  onPhotoByKindChange: (photoByKind: PhotoByKind) => void;
  onError: (msg: string) => void;
}

export default function ImageUpload({
  storeId,
  images,
  onChange,
  photoByKind,
  onPhotoByKindChange,
  onError,
}: ImageUploadProps) {
  // Storage 업로드는 Firebase 로그인이 필요하다. 이 화면에 들어오면 Firebase를 불러와 로그인해 둔다(PERF-5).
  useFirebaseReady();
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(files: FileList | null) {
    if (!files || images.length >= 5) return;
    const toUpload = Array.from(files).slice(0, 5 - images.length);

    for (const file of toUpload) {
      const rejection = imageFileRejection(file);
      if (rejection) {
        onError(rejection);
        return;
      }
    }

    setUploading(true);
    try {
      const batchId = Date.now();
      // Storage SDK는 올릴 때만 불러온다.
      const [{ getDownloadURL, ref: storageRef, uploadBytes }, storage] = await Promise.all([
        import('firebase/storage'),
        import('@/lib/firebase').then((m) => m.getFirebaseStorage()),
      ]);
      // 사진을 한 장씩 처리한다. 동시에 디코드하면 휴대폰에서 원본 비트맵이 한꺼번에 메모리에 올라간다.
      const urls: string[] = [];
      for (const [index, file] of toUpload.entries()) {
        // canvas로 다시 그려 EXIF(촬영 위치 등)를 지운 JPEG만 올린다. 원본 파일명도 쓰지 않는다.
        const jpeg = await reencodeImageToJpeg(file, PRODUCT_IMAGE_ENCODE);
        const r = storageRef(storage, `products/${storeId}/${batchId}_${index}.jpg`);
        await uploadBytes(r, jpeg, { contentType: 'image/jpeg' });
        urls.push(await getDownloadURL(r));
      }
      onChange([...images, ...urls]);
    } catch (e) {
      onError(
        e instanceof ImageReencodeError
          ? imageReencodeFailureMessage(e.reason)
          : '이미지 업로드에 실패했습니다.',
      );
    } finally {
      setUploading(false);
    }
  }

  function remove(idx: number) {
    onPhotoByKindChange(assignPhotoKind(photoByKind, images[idx], ''));
    onChange(images.filter((_, i) => i !== idx));
  }

  function setAsMain(idx: number) {
    const reordered = [...images];
    reordered.unshift(reordered.splice(idx, 1)[0]);
    onChange(reordered);
  }

  return (
    <div className="block rounded-[16px] bg-card p-4">
      <p
        className={`${TEXT} mb-2.5`}
        style={{
          fontSize: 'var(--font-size-sm)',
          fontWeight: 'var(--fw-bold)',
          color: 'var(--color-text-secondary)',
        }}
      >
        사진{' '}
        <span className={TEXT} style={{ color: 'var(--color-text-secondary)' }}>
          ({images.length}/5 · 첫 번째가 대표 사진)
        </span>
      </p>
      <div
        className="flex flex-row flex-wrap items-center justify-start gap-2.5"
        style={{ overflowX: 'auto', paddingBottom: 4, flexWrap: 'nowrap' }}
      >
        {images.map((url, idx) => (
          <div
            key={url}
            style={{
              position: 'relative',
              flexShrink: 0,
              width: 80,
              height: 80,
              borderRadius: 12,
              overflow: 'hidden',
              backgroundColor: 'var(--color-surface-muted)',
            }}
          >
            <Image fill src={url} alt="" sizes="80px" style={{ objectFit: 'cover' }} />
            {idx === 0 ? (
              <div
                style={{
                  position: 'absolute',
                  bottom: 4,
                  left: 4,
                  backgroundColor: 'var(--primary)',
                  color: 'white',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 700,
                  padding: '2px 6px',
                  borderRadius: 4,
                }}
              >
                대표
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAsMain(idx)}
                style={{
                  position: 'absolute',
                  bottom: 4,
                  left: 4,
                  backgroundColor: 'rgba(0,0,0,0.55)',
                  color: 'white',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 700,
                  padding: '2px 6px',
                  borderRadius: 4,
                  border: 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                대표 설정
              </button>
            )}
            <div
              style={{
                position: 'absolute',
                top: 4,
                left: 4,
                backgroundColor: 'rgba(0,0,0,0.5)',
                color: 'white',
                fontSize: 'var(--font-size-xs)',
                fontWeight: 700,
                width: 16,
                height: 16,
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {idx + 1}
            </div>
            <button
              type="button"
              onClick={() => remove(idx)}
              style={{
                position: 'absolute',
                top: 2,
                right: 2,
                width: 20,
                height: 20,
                backgroundColor: 'rgba(0,0,0,0.6)',
                color: 'white',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 'var(--font-size-xs)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          </div>
        ))}
        {images.length < 5 && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            style={{
              flexShrink: 0,
              width: 80,
              height: 80,
              borderRadius: 12,
              border: '2px dashed var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              fontSize: 'var(--font-size-xs)',
              color: 'var(--color-text-secondary)',
              backgroundColor: 'transparent',
              cursor: uploading ? 'not-allowed' : 'pointer',
            }}
          >
            {uploading ? (
              <Loader size="xs" />
            ) : (
              <>
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M12 5v14M5 12h14" />
                </svg>
                <span>사진 추가</span>
              </>
            )}
          </button>
        )}
      </div>
      {images.length > 0 && (
        <div className="mt-2.5 flex flex-col gap-2">
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            {PHOTO_KIND_QUESTION}
          </p>
          {images.map((url, idx) => (
            <div key={url} className="flex items-center gap-2.5">
              <span className="shrink-0" style={{ fontSize: 'var(--font-size-sm)' }}>
                {idx + 1}번 사진
              </span>
              <NativeSelect
                aria-label={`${idx + 1}번 사진: ${PHOTO_KIND_QUESTION}`}
                data={PHOTO_KIND_OPTIONS}
                value={photoKindOf(photoByKind, url)}
                onChange={(event) =>
                  onPhotoByKindChange(
                    assignPhotoKind(
                      photoByKind,
                      url,
                      event.currentTarget.value as ProductPhotoKind | '',
                    ),
                  )
                }
                size="md"
                className="rounded-xl"
              />
            </div>
          ))}
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
}
