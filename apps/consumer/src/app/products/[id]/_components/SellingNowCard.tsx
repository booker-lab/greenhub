import Link from 'next/link';
import { ButtonLink } from '@/components/Button';

/** 끝난 회차의 상품을 지금 파는(또는 곧 열) 회차. 화면에 쓸 값만 담는다. */
export interface SellingNow {
  /** 예: "지금 2월 2일 배송 회차에서 팔고 있어요" */
  notice: string;
  /** 끝난 회차와 값이 다를 때만 그 회차 가격. 같으면 null. */
  price: number | null;
  href: string;
}

// 끝난 회차 주소로 온 손님에게 같은 상품을 파는 회차를 알린다. 주문 내역에서 산 상품을 다시 보러 온 손님도 있어 저절로 옮기지 않는다.
export default function SellingNowCard({ sellingNow }: { sellingNow: SellingNow }) {
  const { notice, price, href } = sellingNow;
  return (
    <div
      className="mt-8 flex flex-wrap items-center justify-between gap-3 p-4 pc:mt-4"
      role="status"
      data-testid="selling-now"
      style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
    >
      <div className="min-w-0 flex-[1_1_11em]">
        <p className="m-0 [text-wrap:balance]" style={{ fontWeight: 'var(--fw-bold)' }}>
          {notice}
        </p>
        {price !== null && (
          <p className="m-0 mt-1 text-sm tabular-nums">
            그 회차 가격은 {price.toLocaleString('ko-KR')}원이에요.
          </p>
        )}
      </div>
      <ButtonLink render={<Link href={href} />} variant="outline" className="shrink-0 px-3.5">
        보러 가기
      </ButtonLink>
    </div>
  );
}
