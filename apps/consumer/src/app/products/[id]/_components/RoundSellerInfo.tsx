import GreenLoveBrandSection from '@/components/GreenLoveBrandSection';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import { DetailSection } from './RoundDetailSections';

/** 회차 상품 상세 맨 아래의 운영 방식 소개와 판매자 연락처. */
export default function RoundSellerInfo({ storeName }: { storeName: string | null }) {
  return (
    <>
      <div className="mt-8">
        <GreenLoveBrandSection />
      </div>
      {storeName && (
        <DetailSection id="seller-info-title" title="판매자 정보">
          <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
            {storeName}
          </p>
          <dl
            className="m-0 mt-2 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <dt>주소</dt>
            <dd className="m-0">{PUBLIC_BUSINESS_INFO.address}</dd>
            <dt>전화</dt>
            <dd className="m-0">{PUBLIC_BUSINESS_INFO.phone}</dd>
          </dl>
        </DetailSection>
      )}
    </>
  );
}
