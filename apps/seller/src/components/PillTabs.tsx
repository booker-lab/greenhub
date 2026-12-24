'use client';

export interface PillTabItem<T extends string = string> {
  key: T;
  label: string;
  /** 넘기지 않으면 건수를 그리지 않는다(아직 다 세지 못한 건수를 0으로 속이지 않는다). */
  count?: number;
}

/** 화면 위 탭(ui-redesign-plan.md §5.1 고른 탭·§5.3 모서리 14px). 선택은 aria-pressed로도 알린다. */
export function PillTabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  size = 'md',
}: {
  tabs: ReadonlyArray<PillTabItem<T>>;
  /** 고른 탭이 없으면 null(주문 검색처럼 모든 탭을 함께 볼 때). */
  value: T | null;
  onChange: (key: T) => void;
  ariaLabel: string;
  /** sm은 탭 아래에 두는 조건 고르기다. 고른 표시를 옅은 초록으로 낮춰 탭과 구분한다. */
  size?: 'md' | 'sm';
}) {
  const small = size === 'sm';
  const on = small ? 'bg-(--nav-on) text-(--nav-on-text)' : 'bg-(--tab-on) text-(--tab-on-text)';
  return (
    // biome-ignore lint/a11y/useSemanticElements: fieldset은 기본 최소 폭이 있어 가로 줄 배치를 바꾼다(SegmentedTabs와 같다).
    <div role="group" aria-label={ariaLabel} className="flex flex-row flex-wrap gap-2">
      {tabs.map((tab) => {
        const active = tab.key === value;
        return (
          <button
            key={tab.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(tab.key)}
            className={`min-h-11 cursor-pointer appearance-none rounded-[14px] border-0 ${small ? 'px-3 text-sm' : 'px-3.5 text-base'} font-bold whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              active ? on : 'bg-card text-muted-foreground'
            }`}
          >
            {tab.label}
            {typeof tab.count === 'number' && (
              <span className="ml-1 tabular-nums">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
