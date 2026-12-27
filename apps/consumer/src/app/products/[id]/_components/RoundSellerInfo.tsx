import type { StorePublicProfile } from '@greenhub/shared';
import Link from 'next/link';
import { isFeatureOn } from '@/lib/features';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import { DetailSection } from './RoundDetailSections';

/** 화면이 쓰는 가게 정보. 미리보기는 이름만 안다. */
export type SellerInfo = Pick<StorePublicProfile, 'id' | 'name' | 'intro' | 'story'>;

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;

/** 누가 고르나요: 가게 이름과 고르는 사람, 판매자 연락처. 가게 소개 글은 기능(seller-store)이 켜졌을 때만 보인다. */
export default function RoundSellerInfo({ store }: { store: SellerInfo | null }) {
  if (!store) return null;
  const intro = isFeatureOn('seller-store') ? store.intro?.trim() : null;
  const story = isFeatureOn('seller-store') ? store.story?.trim() : null;
  return (
    <DetailSection id="seller-info-title" title="누가 고르나요">
      <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
        {store.name}
      </p>
      <p className="m-0" style={SECONDARY}>
        8년 차 난 농부가 꽃 상태를 직접 보고 골라요.
      </p>
      {intro && <p className="m-0 mt-3">{intro}</p>}
      {story && (
        <p className="m-0 mt-1 line-clamp-4 whitespace-pre-line" style={SECONDARY}>
          {story}
        </p>
      )}
      <dl
        className="m-0 mt-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1"
        style={SECONDARY}
      >
        <dt>주소</dt>
        <dd className="m-0">{PUBLIC_BUSINESS_INFO.address}</dd>
        <dt>전화</dt>
        <dd className="m-0">{PUBLIC_BUSINESS_INFO.phone}</dd>
      </dl>
      {(intro || story) && (
        <Link
          href={`/store/${encodeURIComponent(store.id)}`}
          className="mt-1 inline-flex min-h-11 items-center text-sm"
          style={{ color: 'var(--color-primary-dark)', fontWeight: 'var(--fw-bold)' }}
        >
          판매자 화면 보기 →
        </Link>
      )}
    </DetailSection>
  );
}
