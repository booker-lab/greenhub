import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuDotsIcon,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@greenhub/ui/components/dropdown-menu';
import type { ReactNode } from 'react';
import { Button } from '../../../components/Button';
import { ProblemBox } from '../../../components/StateViews';

export { formatAdminDate, formatAdminDateTime, parseAdminTime } from './adminFormat';

// 어드민 화면 공통 부품(ui-redesign-plan.md §5.2·§5.3·§5.6). 판매자 공통 부품을 감싸고, 어드민에만 필요한 것만 여기 둔다.

/**
 * packages/ui 기본 크기(버튼 36·30, 입력칸 36)를 누르는 영역 44px·모서리 12px로 키운다.
 * 입력칸 설명(FieldDescription)의 회색은 흰 면에서 3.3:1이라 보조 글자 색으로 덮는다.
 * 어드민 본문과 확인창처럼 감싸는 요소에 한 번만 붙인다(목록 안 지우기 버튼은 보이는 크기를 두고 누르는 영역만 넓힌다).
 */
export const ADMIN_CONTROLS =
  '[&_[data-slot=button]]:min-h-11 [&_[data-slot=button]]:rounded-[12px] [&_[data-slot=input]]:min-h-11 [&_[data-slot=input]]:rounded-[12px] [&_[data-slot=select-input]]:min-h-11 [&_[data-slot=select-input]]:rounded-[12px] [&_[data-slot=select-trigger]]:min-h-11 [&_[data-slot=select-trigger]]:rounded-[12px] [&_[data-slot=textarea]]:rounded-[12px] [&_[data-slot=select-clear]]:relative [&_[data-slot=select-clear]]:after:absolute [&_[data-slot=select-clear]]:after:-inset-[11px] [&_[data-slot=field-description]]:leading-[1.4] [&_[data-slot=field-description]]:break-keep [&_[data-slot=field-description]]:text-muted-foreground';

/** 닫기(X)가 있는 창의 닫기 버튼을 44px로 키운다. */
export const ADMIN_DIALOG_CLOSE =
  '[&_[data-slot=dialog-close]]:top-2 [&_[data-slot=dialog-close]]:right-1.5 [&_[data-slot=dialog-close]]:size-11';

export function AdminPageHeader({
  title,
  subline,
  action,
}: {
  title: string;
  /** 지금 기준 한 줄(15px). */
  subline?: ReactNode;
  /** 제목 오른쪽(주요 버튼·가게 고르기 등). */
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-[280px]">
        <h1 className="m-0 text-[26px] leading-[1.25] font-extrabold tracking-[-0.03em] text-foreground">
          {title}
        </h1>
        {subline && (
          <p className="m-0 mt-1 text-sm break-keep text-muted-foreground tabular-nums">
            {subline}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

/** 확인할 일 안내 — 문제 상태가 있을 때만 그린다. 숫자 강조는 호출 쪽에서 ProblemCount로 한다. */
export function AdminAttentionLine({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3">
      <ProblemBox action={action}>{children}</ProblemBox>
    </div>
  );
}

export function ProblemCount({ children }: { children: ReactNode }) {
  return <span className="font-bold text-(--color-danger) tabular-nums">{children}</span>;
}

/** 보조 줄(13px 회색). */
export const ADMIN_SUB = 'm-0 text-xs text-muted-foreground';
/** "더 보기" 버튼 — 공용 secondary의 옅은 회색 면은 화면 바탕에 묻혀 흰 면과 테두리로 덮는다. */
export const ADMIN_MORE_BUTTON = 'border-input bg-background text-foreground hover:bg-ui-gray-0';
/** 전화 걸기 링크 — 줄 높이는 그대로 두고 누르는 영역만 위아래로 넓힌다. */
export const ADMIN_PHONE =
  "relative whitespace-nowrap text-inherit tabular-nums after:absolute after:inset-x-0 after:-inset-y-3 after:content-['']";
/** 처리 칸의 "처리 중…" 같은 상태 글자 — 동작과 같은 44px 높이 가운데에 둔다. */
export const ADMIN_ACTION_PENDING =
  'inline-flex min-h-11 items-center text-xs whitespace-nowrap text-muted-foreground';

/** 행 안의 글자 버튼(누르는 영역 44px). 색은 뜻에 맞게 부르는 쪽이 더한다. */
export const ADMIN_TEXT_ACTION =
  'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[12px] border-0 bg-transparent px-2 text-sm font-bold whitespace-nowrap outline-none hover:bg-(--color-surface-muted) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:text-muted-foreground';

/**
 * 목록의 개인정보 가림 — 이름은 첫 글자와 끝 글자만 남긴다(김*진, 이*, 남궁**훈).
 * 한 글자 이름은 그대로 둔다. 원문은 상세·확인창에서만 보여 준다.
 */
export function maskPersonName(name: string | null | undefined): string | null {
  const chars = Array.from(name?.trim() ?? '');
  if (chars.length === 0) return null;
  if (chars.length === 1) return chars[0];
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/** 금액 표기 — "48,000원". 0도 "0원"으로 쓴다. */
export function formatWon(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`;
}

/** 값이 없을 때 쓰는 회색 "–"(빈 열 전체를 채우지 않고 그 칸에만). */
export function AdminMissing() {
  return <span className="text-muted-foreground">–</span>;
}

export interface AdminRowMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
}

/** 행 끝 ⋮ 메뉴(44px). 항목이 없으면 같은 폭의 빈 자리를 둬 끝선을 맞춘다. */
export function AdminRowMenu({ label, items }: { label: string; items: AdminRowMenuItem[] }) {
  if (items.length === 0) return <span className="block size-11" aria-hidden="true" />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`${label} 동작 더 보기`} className="rounded-[12px]">
        <DropdownMenuDotsIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="rounded-[14px]">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.key}
            onClick={item.onSelect}
            className="min-h-11 rounded-[10px]"
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 목록 자리의 한 줄 안내(불러오는 중·빈 목록). */
export function AdminListNotice({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-card bg-card px-4 py-14 text-center text-base break-keep text-muted-foreground">
      {children}
    </div>
  );
}

/** 조회 실패 — 빈 목록과 구분하고 다시 조회 버튼을 둔다. */
export function AdminListError({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <div role="alert">
      <ProblemBox
        action={
          <Button onClick={onRetry} variant="plain">
            다시 조회
          </Button>
        }
      >
        <p className="m-0 font-bold">{title}</p>
        {error && <p className="m-0">{error}</p>}
      </ProblemBox>
    </div>
  );
}
