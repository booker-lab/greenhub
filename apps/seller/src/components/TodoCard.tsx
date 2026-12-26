import { ImageOff } from 'lucide-react';
import Image from 'next/image';
import type { ComponentProps, ReactNode } from 'react';
import { Button, ButtonLink } from './Button';

// 지금 할 일 카드(ui-redesign-plan.md §5.3). 초록 카드는 한 화면에 하나만 쓴다.

export interface TodoCardItem {
  id: string;
  name: string;
  /** 오른쪽 큰 글자(예: "4개"). */
  value: string;
  /** 이름 아래 보조 글자. */
  note?: string | null;
  /** 상품 사진. null이면 사진 없음 자리, 넘기지 않으면 사진 칸을 그리지 않는다. */
  imageUrl?: string | null;
  /** 줄 아래에 두는 입력(산 꽃 적기). */
  control?: ReactNode;
}

export function TodoCard({
  steps,
  step = 0,
  title,
  items = [],
  hint,
  action,
  children,
}: {
  /** 단계 이름. 넘기면 위에 단계 막대를 그린다. */
  steps?: readonly string[];
  /** 지금까지 온 단계 수(0 = 아직 시작 전). */
  step?: number;
  title: string;
  items?: readonly TodoCardItem[];
  /** 버튼 아래 안내 글자. */
  hint?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      data-testid="todo-card"
      className="block rounded-card bg-(--todo) p-[18px] text-(--todo-on)"
    >
      {steps && (
        <div
          role="img"
          aria-label={
            step > 0
              ? `${steps.length}단계 중 ${step}단계 ${steps[step - 1]}`
              : `${steps.length}단계 중 시작 전`
          }
          className="mb-2.5 flex gap-[5px]"
        >
          {steps.map((name, index) => (
            <span
              key={name}
              className={`h-1.5 flex-1 rounded-[3px] ${index < step ? 'bg-(--todo-accent)' : 'bg-white/20'}`}
            />
          ))}
        </div>
      )}
      <h2 className="m-0 text-[27px] leading-[1.25] font-extrabold tracking-[-0.04em] text-balance break-keep">
        {title}
      </h2>
      {children && <div className="mt-2 text-sm text-(--todo-sub)">{children}</div>}
      {items.length > 0 && (
        <div className="mt-3">
          {items.map((item) => (
            <div key={item.id} className="py-2">
              <div className="flex items-center gap-3">
                {item.imageUrl !== undefined &&
                  (item.imageUrl ? (
                    <Image
                      width={48}
                      height={48}
                      src={item.imageUrl}
                      alt=""
                      className="size-12 shrink-0 rounded-[14px] object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-white/10 text-(--todo-sub)"
                    >
                      <ImageOff className="size-5" />
                    </span>
                  ))}
                <span className="min-w-0 flex-1">
                  <span className="block font-bold break-keep [overflow-wrap:anywhere]">
                    {item.name}
                  </span>
                  {item.note && (
                    <span className="block text-sm text-(--todo-sub) tabular-nums">
                      {item.note}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-[21px] font-bold whitespace-nowrap tabular-nums">
                  {item.value}
                </span>
              </div>
              {item.control && <div className="mt-2.5">{item.control}</div>}
            </div>
          ))}
        </div>
      )}
      {action && <div className="mt-4">{action}</div>}
      {hint && <p className="m-0 mt-2 text-sm break-keep text-(--todo-sub)">{hint}</p>}
    </section>
  );
}

const TODO_BUTTON =
  'h-auto min-h-[54px] w-full rounded-[16px] bg-(--todo-accent) px-4 py-2 text-[17px] leading-tight font-extrabold whitespace-normal text-(--todo-accent-on) hover:bg-(--todo-accent-hover) focus-visible:outline-white disabled:bg-(--todo-accent) disabled:text-(--todo-accent-on) disabled:opacity-60';

/** 초록 카드 안의 주요 버튼. */
export function TodoButton({ className = '', ...props }: ComponentProps<typeof Button>) {
  return <Button className={`${TODO_BUTTON} ${className}`} {...props} />;
}

const TODO_SUB_BUTTON =
  'h-12 rounded-[14px] bg-white/12 text-white hover:bg-white/20 focus-visible:outline-white disabled:bg-white/12 disabled:text-white disabled:opacity-45';

/** 초록 카드 안의 보조 버튼. 주요 버튼(연두)과 겨루지 않게 면을 옅게 둔다. */
export function TodoSubButton({ className = '', ...props }: ComponentProps<typeof Button>) {
  return <Button className={`${TODO_SUB_BUTTON} ${className}`} {...props} />;
}

/** 초록 카드 안의 보조 링크. */
export function TodoSubButtonLink({ className = '', ...props }: ComponentProps<typeof ButtonLink>) {
  return <ButtonLink className={`${TODO_SUB_BUTTON} ${className}`} {...props} />;
}

/** 초록 카드 안의 주요 링크(다른 화면으로 간다). */
export function TodoButtonLink({ className = '', ...props }: ComponentProps<typeof ButtonLink>) {
  return <ButtonLink className={`${TODO_BUTTON} ${className}`} {...props} />;
}
