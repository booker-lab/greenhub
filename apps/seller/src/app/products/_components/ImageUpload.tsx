'use client';

import {
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  type ProductPhotoKind,
} from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { Loader } from '@greenhub/ui/components/loader';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { Plus, X } from 'lucide-react';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import { WorkCard } from '@/components/WorkCard';
import { FIELD_INPUT } from '../../../components/form-parts';
import { type ImageBatchResult, PRODUCT_IMAGE_MAX, uploadImageBatch } from './image-batch';
import { PRODUCT_IMAGE_ENCODE, reencodeImageToJpeg } from './image-reencode';
import { assignPhotoKind, type PhotoByKind, photoKindOf } from './photoKind';

const ADD_BUTTON =
  'flex cursor-pointer appearance-none flex-col items-center justify-center gap-1 rounded-[14px] border-2 border-dashed border-input bg-transparent text-sm font-bold text-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed';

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
}

export default function ImageUpload({
  storeId,
  images,
  onChange,
  photoByKind,
  onPhotoByKindChange,
}: ImageUploadProps) {
  // Storage 업로드는 Firebase 로그인이 필요하다. 이 화면에 들어오면 Firebase를 불러와 로그인해 둔다(PERF-5).
  useFirebaseReady();
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ImageBatchResult | null>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(files: FileList | null) {
    // 칸을 비우면 FileList도 비므로 먼저 옮겨 담는다.
    const picked = Array.from(files ?? []);
    if (picked.length === 0) return;
    setUploading(true);
    setResult(null);
    try {
      const batchId = Date.now();
      // Storage SDK는 올릴 때만 불러온다.
      const sdk = Promise.all([
        import('firebase/storage'),
        import('@/lib/firebase').then((m) => m.getFirebaseStorage()),
      ]);
      // 올릴 사진이 하나도 없으면 아무도 기다리지 않는다. 실패는 사진마다 알린다.
      sdk.catch(() => {});
      const next = await uploadImageBatch(
        picked,
        PRODUCT_IMAGE_MAX - images.length,
        async (file, index) => {
          const [{ getDownloadURL, ref: storageRef, uploadBytes }, storage] = await sdk;
          // canvas로 다시 그려 EXIF(촬영 위치 등)를 지운 JPEG만 올린다. 원본 파일명도 쓰지 않는다.
          const jpeg = await reencodeImageToJpeg(file, PRODUCT_IMAGE_ENCODE);
          const r = storageRef(storage, `products/${storeId}/${batchId}_${index}.jpg`);
          await uploadBytes(r, jpeg, { contentType: 'image/jpeg' });
          return getDownloadURL(r);
        },
      );
      // 올리는 동안 지우거나 순서를 바꾼 사진을 되돌리지 않는다.
      if (next.urls.length > 0) onChange([...imagesRef.current, ...next.urls]);
      setResult(next);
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
    <WorkCard
      title="사진"
      aside={
        <span className="text-sm text-muted-foreground tabular-nums">
          ({images.length}/{PRODUCT_IMAGE_MAX} · 첫 번째가 대표 사진)
        </span>
      }
    >
      {/* 대표 사진 한 장을 크게, 나머지는 세 칸씩 둔다. */}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {images.map((url, idx) => (
          <div
            key={url}
            className={`relative overflow-hidden rounded-[14px] bg-(--color-surface-muted) ${idx === 0 ? 'col-span-3 aspect-[4/3]' : 'aspect-square'}`}
          >
            <Image
              fill
              src={url}
              alt=""
              sizes={
                idx === 0 ? '(min-width: 1024px) 540px, 100vw' : '(min-width: 1024px) 180px, 33vw'
              }
              className="object-cover"
            />
            {idx === 0 ? (
              <span className="absolute bottom-3 left-3 rounded-[9px] bg-(--todo) px-2.5 py-1 text-xs font-bold text-(--todo-on)">
                대표
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setAsMain(idx)}
                className="absolute bottom-0 left-0 flex h-11 cursor-pointer appearance-none items-end border-0 bg-transparent p-1.5 text-white outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
              >
                <span className="rounded-[9px] bg-black/65 px-2 py-1 text-xs font-bold whitespace-nowrap">
                  대표 설정
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => remove(idx)}
              aria-label={`${idx + 1}번째 사진 삭제`}
              className="absolute top-0 right-0 flex size-11 cursor-pointer appearance-none items-start justify-end border-0 bg-transparent p-1.5 text-white outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-black/65">
                <X className="size-4" aria-hidden />
              </span>
            </button>
          </div>
        ))}
        {images.length < PRODUCT_IMAGE_MAX && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className={`${ADD_BUTTON} ${images.length === 0 ? 'col-span-3 h-40' : 'aspect-square'}`}
          >
            {uploading ? (
              <Loader size="xs" />
            ) : (
              <>
                <Plus className="size-6" aria-hidden />
                <span>사진 추가</span>
              </>
            )}
          </button>
        )}
      </div>
      {result && result.failures.length > 0 && (
        <Alert variant="destructive" role="alert" className="mt-3">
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
        <div className="mt-4 flex flex-col gap-2">
          <p className="m-0 text-sm font-bold">{PHOTO_KIND_QUESTION}</p>
          {images.map((url, idx) => (
            <div key={url} className="flex items-center gap-2.5">
              <span className="shrink-0 text-sm tabular-nums">{idx + 1}번 사진</span>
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
                className={FIELD_INPUT}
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
    </WorkCard>
  );
}
