'use client';

import { Loader } from '@greenhub/ui/components/loader';
import { Plus, X } from 'lucide-react';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import { WorkCard } from '@/components/WorkCard';
import {
  ImageReencodeError,
  imageFileRejection,
  imageReencodeFailureMessage,
  PRODUCT_IMAGE_ENCODE,
  reencodeImageToJpeg,
} from './image-reencode';

const ADD_BUTTON =
  'flex cursor-pointer appearance-none flex-col items-center justify-center gap-1 rounded-[14px] border-2 border-dashed border-input bg-transparent text-sm font-bold text-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed';

interface ImageUploadProps {
  storeId: string;
  images: string[];
  onChange: (images: string[]) => void;
  onError: (msg: string) => void;
}

export default function ImageUpload({ storeId, images, onChange, onError }: ImageUploadProps) {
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
          ({images.length}/5 · 첫 번째가 대표 사진)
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
        {images.length < 5 && (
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
