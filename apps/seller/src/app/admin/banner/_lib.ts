import type { AdminBanner } from '@/hooks/useAdmin.types';

// 서버가 붙이는 칸(updatedAt 등)은 빼고 화면에서 고치는 칸만 비교한다.
function editableFields(banner: AdminBanner) {
  return [
    banner.imageUrl ?? '',
    banner.tagText ?? '',
    banner.headline ?? '',
    banner.subText ?? '',
    banner.cta1?.label ?? '',
    banner.cta1?.href ?? '',
    banner.cta2?.label ?? '',
    banner.cta2?.href ?? '',
    banner.isActive ?? true,
  ];
}

/** 저장하지 않은 배너 내용이 있는지. */
export function hasBannerEdits(form: AdminBanner, saved: AdminBanner): boolean {
  return JSON.stringify(editableFields(form)) !== JSON.stringify(editableFields(saved));
}
