'use client';

import {
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  type ProductPhotoKind,
} from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@greenhub/ui/components/dropdown-menu';
import { Loader } from '@greenhub/ui/components/loader';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { Plus } from 'lucide-react';
import Image from 'next/image';
import { useRef, useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import { FIELD_INPUT, HINT } from '@/components/form-parts';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import { Button } from '../../../../components/Button';
import { PRODUCT_IMAGE_MAX, uploadImageBatch } from '../../_components/image-batch';
import {
  hasPhotoRoom,
  movePhoto,
  namePhoto,
  type ProductPhotos,
  placePhoto,
  removePhoto,
  unnamedPhotos,
} from '../../_components/photoSlots';
import { createProductPhotoUpload } from '../../_components/product-photo-upload';

/** 칸마다 찍는 법 한 줄. */
const SLOT_HINTS: Record<ProductPhotoKind, string> = {
  whole: '화분부터 꽃 끝까지',
  closeup: '꽃 두세 송이',
  scale: '500ml 물병 옆에',
  packed: '문 앞에 둔 그대로, 주소는 안 보이게',
  placed: '거실장이나 현관 선반',
};
const TILE =
  'relative flex aspect-square h-auto w-full items-center justify-center overflow-hidden rounded-[14px] p-0 text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed';
const MENU_ITEM = 'min-h-11';
const NO_ROOM = `사진은 ${PRODUCT_IMAGE_MAX}장까지예요. 칸을 정하지 않은 사진의 칸을 고르거나 빼 주세요.`;

export function PhotoSlots({
  storeId,
  photos,
  onChange,
  onUploadingChange,
  disabled = false,
}: {
  storeId: string;
  photos: ProductPhotos;
  /** 여러 장을 차례로 올리므로 지금 값에서 바꾸는 함수를 넘긴다. */
  onChange: (update: (current: ProductPhotos) => ProductPhotos) => void;
  onUploadingChange: (uploading: boolean) => void;
  /** 파일을 불러오는 동안에는 고치지 못하게 한다. 다 올라가면 사진을 모두 바꾸기 때문이다. */
  disabled?: boolean;
}) {
  // Storage 업로드는 Firebase 로그인이 필요하다. 이 화면에 들어오면 로그인해 둔다.
  useFirebaseReady();
  const [uploading, setUploading] = useState<readonly ProductPhotoKind[]>([]);
  const [problem, setProblem] = useState<{ title: string; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const targetRef = useRef<ProductPhotoKind>('whole');
  // 휴대폰 메모리에 원본이 한꺼번에 올라가지 않게 칸이 달라도 한 장씩 줄이고 올린다.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const uploadingCountRef = useRef(0);

  const { images, photoByKind } = photos;
  const busy = disabled || uploading.length > 0;
  const unnamed = unnamedPhotos(photos);
  const pending = uploading.filter((kind) => !photoByKind[kind]).length;
  const left = PRODUCT_PHOTO_KINDS.filter((kind) => !photoByKind[kind]).length;

  function choose(kind: ProductPhotoKind) {
    if (!photoByKind[kind] && !hasPhotoRoom(photos, pending)) {
      setProblem({ title: '사진을 더 올릴 자리가 없어요', text: NO_ROOM });
      return;
    }
    targetRef.current = kind;
    inputRef.current?.click();
  }

  function upload(kind: ProductPhotoKind, file: File) {
    setProblem(null);
    setUploading((current) => [...current, kind]);
    uploadingCountRef.current += 1;
    onUploadingChange(true);
    queueRef.current = queueRef.current.then(async () => {
      const result = await uploadImageBatch([file], 1, createProductPhotoUpload(storeId));
      const [url] = result.urls;
      if (url) onChange((current) => placePhoto(current, kind, url));
      else {
        setProblem({
          title: `${PRODUCT_PHOTO_KIND_LABELS[kind]} 사진을 올리지 못했어요`,
          text: result.failures[0]?.reason ?? '다시 골라 주세요.',
        });
      }
      setUploading((current) => current.filter((item) => item !== kind));
      uploadingCountRef.current -= 1;
      if (uploadingCountRef.current === 0) onUploadingChange(false);
    });
  }

  return (
    <WorkCard
      title="사진"
      aside={
        <StatusChip tone={left === 0 ? 'go' : 'prep'}>
          {left === 0 ? '채움' : `${left}장 남음`}
        </StatusChip>
      }
    >
      <p className={`${HINT} mt-0.5`}>
        칸 이름대로 한 장씩 올려 주세요. 고객 화면의 맞는 자리에 들어가요. 전체 사진이 대표 사진이
        돼요.
      </p>
      <ul className="m-0 mt-3 grid list-none grid-cols-3 gap-x-2.5 gap-y-4 p-0 xl:grid-cols-5">
        {PRODUCT_PHOTO_KINDS.map((kind) => {
          const label = PRODUCT_PHOTO_KIND_LABELS[kind];
          const url = photoByKind[kind];
          const loading = uploading.includes(kind);
          return (
            <li key={kind} className="min-w-0 text-center">
              {url ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className={`${TILE} bg-(--color-surface-muted)`}
                    aria-label={`${label} 사진 바꾸기·옮기기·빼기`}
                    disabled={busy}
                  >
                    <Image
                      fill
                      src={url}
                      alt=""
                      sizes="(min-width: 1280px) 140px, 33vw"
                      className="object-cover"
                    />
                    {loading && (
                      <span className="absolute inset-0 flex items-center justify-center bg-card/75">
                        <Loader size="xs" />
                      </span>
                    )}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center">
                    <DropdownMenuItem className={MENU_ITEM} onClick={() => choose(kind)}>
                      다른 사진으로 바꾸기
                    </DropdownMenuItem>
                    {PRODUCT_PHOTO_KINDS.filter((other) => other !== kind).map((other) => (
                      <DropdownMenuItem
                        key={other}
                        className={MENU_ITEM}
                        onClick={() => onChange((current) => movePhoto(current, kind, other))}
                      >
                        {PRODUCT_PHOTO_KIND_LABELS[other]}
                        {photoByKind[other] ? ' 사진과 자리 바꾸기' : ' 칸으로 옮기기'}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuItem
                      className={`${MENU_ITEM} text-(--color-danger)`}
                      onClick={() => onChange((current) => removePhoto(current, url))}
                    >
                      빼기
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <button
                  type="button"
                  className={`${TILE} cursor-pointer appearance-none border-2 border-dashed border-input bg-transparent`}
                  aria-label={`${label} 사진 올리기`}
                  disabled={disabled || loading}
                  onClick={() => choose(kind)}
                >
                  {loading ? <Loader size="xs" /> : <Plus className="size-6" aria-hidden />}
                </button>
              )}
              <p className="m-0 mt-1.5 text-sm font-bold break-keep">{label}</p>
              <p className="m-0 text-xs break-keep text-muted-foreground">{SLOT_HINTS[kind]}</p>
            </li>
          );
        })}
      </ul>
      {problem && (
        <Alert variant="destructive" role="alert" className="mt-3">
          <AlertTitle>{problem.title}</AlertTitle>
          <AlertDescription className="break-keep">{problem.text}</AlertDescription>
        </Alert>
      )}
      {unnamed.length > 0 && (
        <div className="mt-5">
          <h3 className="m-0 text-base font-bold">칸을 정하지 않은 사진</h3>
          <p className={HINT}>칸을 고르기 전에도 고객 화면에는 이름 없이 보여요.</p>
          <ul className="m-0 mt-2.5 flex list-none flex-col gap-2.5 p-0">
            {unnamed.map((url) => {
              const name = `칸을 정하지 않은 ${images.indexOf(url) + 1}번째 사진`;
              return (
                <li key={url} className="flex items-center gap-2.5">
                  <Image
                    width={56}
                    height={56}
                    src={url}
                    alt={name}
                    className="size-14 shrink-0 rounded-[14px] object-cover"
                  />
                  <NativeSelect
                    aria-label={`${name}의 칸`}
                    data={[
                      { value: '', label: '칸 고르기' },
                      ...PRODUCT_PHOTO_KINDS.map((kind) => ({
                        value: kind,
                        label: `${PRODUCT_PHOTO_KIND_LABELS[kind]}${photoByKind[kind] ? ' (지금 사진과 바꾸기)' : ''}`,
                      })),
                    ]}
                    value=""
                    disabled={busy}
                    onChange={(event) => {
                      const kind = event.currentTarget.value as ProductPhotoKind | '';
                      if (kind) onChange((current) => namePhoto(current, url, kind));
                    }}
                    size="md"
                    className={FIELD_INPUT}
                  />
                  <Button
                    type="button"
                    variant="subtle-destructive"
                    className="h-11 shrink-0 rounded-[14px] px-3"
                    aria-label={`${name} 빼기`}
                    disabled={busy}
                    onClick={() => onChange((current) => removePhoto(current, url))}
                  >
                    빼기
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        aria-label="사진 고르기"
        tabIndex={-1}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) upload(targetRef.current, file);
        }}
      />
    </WorkCard>
  );
}
