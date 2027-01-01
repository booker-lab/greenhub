import { Printer } from 'lucide-react';
import Link from 'next/link';
import { ButtonLink } from './Button';
import { SUB_BUTTON } from './form-parts';

/** 회차 라벨 인쇄 화면으로 가는 단추. 회차 상세와 포장 목록이 함께 쓴다. */
export function RoundLabelPrintLink({
  roundId,
  className = '',
}: {
  roundId: string;
  className?: string;
}) {
  return (
    <ButtonLink
      render={<Link href={`/sale-rounds/${encodeURIComponent(roundId)}/labels`} />}
      variant="outline-gray"
      className={`${SUB_BUTTON} ${className}`}
    >
      <Printer className="size-4" data-icon="inline-start" />
      라벨 인쇄
    </ButtonLink>
  );
}
