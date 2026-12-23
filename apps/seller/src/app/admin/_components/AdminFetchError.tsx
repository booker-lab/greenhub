'use client';

import { AdminListError } from './adminList';

interface AdminFetchErrorProps {
  /** 예: '숨긴 후기를 불러오지 못했습니다.' */
  title: string;
  /** 예: '숨긴 후기 조회 중 오류 발생' */
  detail: string;
  onRetry: () => void;
}

// 관리자 탭 조회 실패 화면 — 다른 목록과 같은 모양(제목·상세·다시 조회).
// 조회 실패를 빈 목록("없어요")으로 보여 주지 않기 위해 쓴다.
export function AdminFetchError({ title, detail, onRetry }: AdminFetchErrorProps) {
  return <AdminListError title={title} error={detail} onRetry={onRetry} />;
}
