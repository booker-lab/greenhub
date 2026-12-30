import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DELIVERY_SHEET_ENABLED } from '@/lib/delivery-sheet/offline-path';
import { OfflineSheet } from './offline-sheet';

export const metadata: Metadata = { title: '오늘 배송표' };

// 신호가 없어 화면을 받지 못하면 서비스 워커가 어느 주소에서든 이 문서를 대신 보인다(next.config.ts fallbacks).
// 설치할 때 미리 받아 두는 문서라 로그인 정보나 손님 정보를 서버에서 넣지 않는다. 배송표는 휴대폰 저장소에서만 읽는다.
export default function OfflineSheetPage() {
  if (!DELIVERY_SHEET_ENABLED) notFound();
  return <OfflineSheet />;
}
