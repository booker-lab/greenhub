'use client';

import {
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  type ProductPhotoKind,
} from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { Loader } from '@greenhub/ui/components/loader';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import { type ImageBatchResult, PRODUCT_IMAGE_MAX, uploadImageBatch } from './image-batch';
import { assignPhotoKind, type PhotoByKind, photoKindOf } from './photoKind';
import { createProductPhotoUpload } from './product-photo-upload';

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
  /** 사진을 올리는 중인지. 폼이 이 동안 저장을 막는다. */
  uploading: boolean;
  onUploadingChange: (uploading: boolean) => void;
}

export default function ImageUpload({
  storeId,
  images,
  onChange,
  photoByKind,
  onPhotoByKindChange,
  uploading,
  onUploadingChange,
}: ImageUploadProps) {
  // Storage 업로드는 Firebase 로그인이 필요하다. 이 화면에 들어오면 Firebase를 불러와 로그인해 둔다(PERF-5).
  useFirebaseReady();
  const [result, setResult] = useState<ImageBatchResult | null>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(files: FileList | null) {
    // 칸을 비우면 FileList도 비므로 먼저 옮겨 담는다.
    const picked = Array.from(files ?? []);
    if (picked.length === 0) return;
    onUploadingChange(true);
    setResult(null);
    try {
      const next = await uploadImageBatch(
        picked,
        PRODUCT_IMAGE_MAX - images.length,
        createProductPhotoUpload(storeId),
      );
      // 올리는 동안 지우거나 순서를 바꾼 사진을 되돌리지 않는다.
      if (next.urls.length > 0) onChange([...imagesRef.current, ...next.urls]);
      setResult(next);
    } finally {
      onUploadingChange(false);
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
          ({images.length}/{PRODUCT_IMAGE_MAX} · 첫 번째가 대표 사진)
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
        {images.length < PRODUCT_IMAGE_MAX && (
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
      {result && result.failures.length > 0 && (
        <Alert variant="destructive" role="alert" className="mt-2.5">
          <AlertTitle>
            {result.urls.length > 0
              ? `${result.urls.length}장은 올렸고, ${result.failures.length}장은 올리지 못했어요`
              : `사진 ${result.failures.length}장을 올리지 못했어요`}
          </AlertTitle>
          <AlertDescription>
            <ul className="m-0 pl-4 [overflow-wrap:anywhere]">
              {result.failures.map(({ position, name, reason }) => (
                <li key={position}>
                  {position}번째 사진({name}): {reason}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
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
