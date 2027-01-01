'use client';

import { Loader } from '@greenhub/ui/components/loader';
import Image from 'next/image';
import type React from 'react';
import { useId } from 'react';
import { WorkCard } from '../../../../components/WorkCard';
import { SOURCE_IMAGE_MAX_BYTES } from '../../../products/_components/image-reencode';

interface BannerImageSectionProps {
  imageUrl?: string;
  uploading: boolean;
  onUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export function BannerImageSection({ imageUrl, uploading, onUpload }: BannerImageSectionProps) {
  const hintId = useId();
  return (
    <WorkCard title="배경 이미지">
      <div className="mt-3">
        {imageUrl && (
          <div
            className="mb-3"
            style={{ borderRadius: 14, overflow: 'hidden', height: 180, position: 'relative' }}
          >
            <Image
              fill
              src={imageUrl}
              alt="배너 미리보기"
              sizes="100vw"
              style={{ objectFit: 'cover' }}
            />
          </div>
        )}
        {/* 눌러지는 외곽선 버튼 모양(44px). 파일 입력은 sr-only라 Tab으로 가고, 키보드 초점이면 label에 검정 2px 링을 그린다. */}
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[12px] border border-solid border-input bg-background px-4 text-sm font-bold text-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground">
          {uploading ? <Loader size="xs" /> : '이미지 업로드'}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={onUpload}
            disabled={uploading}
            aria-describedby={hintId}
          />
        </label>
        <p id={hintId} className="m-0 mt-2 text-sm break-keep text-muted-foreground">
          JPG·PNG·WebP·GIF, {SOURCE_IMAGE_MAX_BYTES / (1024 * 1024)}MB까지. 큰 사진은 줄여서
          올립니다.
        </p>
      </div>
    </WorkCard>
  );
}
