import { ChevronRight, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

// 업무 화면의 흰 카드(ui-redesign-plan.md §5.3): 모서리 22px·안쪽 18px, 테두리와 그림자 없음.
export function WorkCard({
  title,
  aside,
  children,
  className = '',
}: {
  title?: ReactNode;
  /** 제목 줄 오른쪽(건수·더보기 링크 등). */
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`block rounded-card bg-card p-[18px] ${className}`}>
      {(title || aside) && (
        <div className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {title && <h2 className="m-0 text-[17px] leading-[1.5] font-bold">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** 제목 줄 오른쪽 글자 링크. 누르는 높이는 44px이고 줄 높이는 밀지 않는다. */
export function CardLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="-my-2.5 inline-flex min-h-11 items-center gap-0.5 text-sm font-bold text-(--color-primary-dark) no-underline"
    >
      {children}
      <ChevronRight className="size-4" aria-hidden />
    </Link>
  );
}

/** 카드 전체가 다른 화면으로 가는 링크인 줄. problem이면 빨간 제목과 경고 아이콘이 함께 붙는다. */
export function LinkCard({
  href,
  title,
  description,
  icon,
  problem = false,
}: {
  href: string;
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  problem?: boolean;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center gap-3 rounded-card bg-card p-[18px] text-foreground no-underline"
    >
      <span className={problem ? 'text-(--color-danger)' : undefined}>
        {problem ? <TriangleAlert className="size-6" aria-hidden /> : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block text-base font-bold break-keep ${problem ? 'text-(--color-danger)' : ''}`}
        >
          {title}
        </span>
        {description && (
          <span className="block text-sm break-keep text-muted-foreground tabular-nums">
            {description}
          </span>
        )}
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

/** 이름과 큰 숫자 하나(PC 오늘 화면의 배송지·꽃·보류·정산). */
export function StatCard({
  label,
  value,
  href,
  problem = false,
}: {
  label: string;
  value: ReactNode;
  href?: string;
  problem?: boolean;
}) {
  const body = (
    <>
      <span className="block text-sm text-muted-foreground">{label}</span>
      <span
        className={`block text-[22px] leading-[1.5] font-extrabold tracking-[-0.03em] whitespace-nowrap tabular-nums xl:text-[26px] ${problem ? 'text-(--color-danger)' : ''}`}
      >
        {value}
      </span>
    </>
  );
  const box = 'block min-w-0 rounded-card bg-card px-4 py-3.5 text-foreground';
  return href ? (
    <Link href={href} className={`${box} no-underline`}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}
