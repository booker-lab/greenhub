'use client';

import { HideOnErrorImage } from '@/components/ResilientImage';

// 후기 사진 줄. 서명 URL은 한 시간 뒤 만료되므로 읽지 못한 사진은 조용히 감춘다.

export function ReviewPhotoStrip({ urls, label }: { urls?: readonly string[]; label: string }) {
  if (!urls || urls.length === 0) return null;
  return (
    <div className="mt-1.5 flex items-center justify-start gap-1.5">
      {urls.map((url, index) => (
        <HideOnErrorImage
          key={url}
          src={url}
          alt={`${label} 사진 ${index + 1}`}
          loading="lazy"
          width={72}
          height={72}
          style={{ borderRadius: 'var(--photo-radius)', height: 72, objectFit: 'cover', width: 72 }}
        />
      ))}
    </div>
  );
}
