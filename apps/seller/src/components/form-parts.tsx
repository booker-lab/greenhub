import type { ReactNode } from 'react';

// 업무 화면의 입력 모양(ui-redesign-plan.md §5.3). 입력칸 48px·모서리 14px, 주요 버튼 54px·모서리 16px.

/** 입력칸. 테두리 색(--input)은 앱 토큰을 그대로 쓴다. */
export const FIELD_INPUT = 'h-12 rounded-[14px] px-3.5 text-base';
/** 날짜·시각 입력칸은 줄 높이를 안쪽 높이에 맞춰야 글자가 가운데에 온다. */
export const DATE_INPUT = `${FIELD_INPUT} leading-[46px]`;
/** 화면의 주요 버튼. PC에서는 카드 폭을 다 쓰지 않는다. */
export const MAIN_BUTTON =
  'h-[54px] w-full rounded-[16px] text-[17px] font-extrabold lg:w-[360px] lg:self-end';
/** 카드 안에 둔 주요 버튼. 카드 폭을 다 쓴다. */
export const CARD_BUTTON = 'h-[54px] w-full rounded-[16px] text-[17px] font-extrabold';
/** 카드 안 보조 버튼. */
export const SUB_BUTTON = 'h-12 rounded-[14px]';
/** 확인 창(DialogContent). 오른쪽 위 닫기 버튼을 44px로 누르게 한다(어드민 확인 창과 같은 값). */
export const DIALOG =
  '[&_[data-slot=dialog-close]]:top-2 [&_[data-slot=dialog-close]]:right-1.5 [&_[data-slot=dialog-close]]:size-11';
/** 체크박스 한 줄. 글자 위아래까지 44px를 누를 수 있게 하고 보이는 간격은 그대로 둔다. */
export const CHECK_ROW = '-my-2 items-center [&_label]:py-3';
/** 카드 안 안내 글자. */
export const HINT = 'm-0 text-sm break-keep text-muted-foreground';
/** 오류 한 줄. */
export const ERROR_TEXT = 'm-0 text-sm break-keep text-(--color-danger)';

/**
 * 늘 닿는 곳에 두는 아래 고정 바. 하단 메뉴 위(PC는 화면 아래)에 붙는다.
 * 쓰는 화면은 본문 아래에 FOOTER_SPACE 만큼 비워 마지막 내용이 가려지지 않게 한다.
 */
export function FooterBar({
  children,
  containerClassName = 'max-w-[1140px]',
}: {
  children: ReactNode;
  /** 본문과 같은 최대 폭. */
  containerClassName?: string;
}) {
  return (
    <div className="fixed right-0 bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))] left-0 z-20 bg-card lg:left-(--side-nav-width)">
      <div className={`mx-auto flex flex-col gap-2.5 px-3.5 py-3 ${containerClassName}`}>
        {children}
      </div>
    </div>
  );
}

export const FOOTER_SPACE = 'pb-[104px]';

/** 이름–값 줄 묶음. 값은 오른쪽 맞춤이고 길면 아랫줄로 내린다. */
export function InfoList({
  rows,
  className = '',
}: {
  rows: ReadonlyArray<{ label: string; value: ReactNode; strong?: boolean }>;
  className?: string;
}) {
  return (
    <dl className={`m-0 flex flex-col gap-2 ${className}`}>
      {rows.map(({ label, value, strong }) => (
        <div
          key={label}
          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
        >
          <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
          <dd
            className={`m-0 ml-auto min-w-0 text-right break-keep tabular-nums [overflow-wrap:anywhere] ${strong ? 'text-base font-bold' : 'text-sm'}`}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 카드 안에서 한 단계 들어간 면(품목 하나, 링크 하나). */
export const INNER_BOX = 'block rounded-[16px] bg-frame p-3.5';
