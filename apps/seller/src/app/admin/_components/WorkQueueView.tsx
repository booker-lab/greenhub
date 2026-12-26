'use client';

import type { AdminWorkQueue } from '@greenhub/shared';
import { ChevronDown, CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button, ButtonLink } from '../../../components/Button';
import { ProblemBox } from '../../../components/StateViews';
import { StatusChip } from '../../../components/StatusChip';
import { ADMIN_TEXT_ACTION, AdminListError, AdminListNotice } from './adminList';
import type { IssueResolveTarget } from './issueResolve';
import {
  buildWorkQueueSections,
  describeReadAt,
  splitWorkQueueSections,
  type WorkQueueAction,
  type WorkQueueOkSection,
  type WorkQueueRow,
} from './workQueue';

/** 처음에 보이는 줄 수. 나머지는 접어 두어 뒤 묶음이 화면 밖으로 밀리지 않게 한다. */
const FIRST_ROWS = 3;

interface ViewProps {
  queue: AdminWorkQueue | null;
  loading: boolean;
  error: string | null;
  /** 로그인한 계정에 연결된 가게. 없으면(순수 관리자) 판매자 화면으로 잇지 않는다. */
  ownStoreId: string | null;
  onRetry: () => void;
  /** 주문번호를 주문 찾기로 넘긴다. */
  onSearch: (orderNumber: string) => void;
  /** 운영 기록 닫기 확인창을 연다. */
  onResolve: (issue: IssueResolveTarget) => void;
}

type Tone = 'main' | 'plain';

const ACTION_CLASS: Record<Tone, string> = {
  main: 'rounded-[14px] border-transparent bg-(--todo-accent) text-(--todo-accent-on) hover:bg-(--todo-accent-hover) focus-visible:outline-white',
  plain: '',
};

function ActionButton({
  action,
  tone,
  describe,
  onSearch,
}: {
  action: WorkQueueAction;
  tone: Tone;
  /** 같은 이름의 버튼이 여러 줄에 있어 화면 낭독기에 대상을 알린다. */
  describe?: string;
  onSearch: (orderNumber: string) => void;
}) {
  const label = describe ? `${describe} ${action.label}` : undefined;
  if (action.kind === 'search') {
    return (
      <Button
        variant="plain"
        className={ACTION_CLASS[tone]}
        aria-label={label}
        onClick={() => onSearch(action.query)}
      >
        {action.label}
      </Button>
    );
  }
  return (
    <ButtonLink
      variant="plain"
      className={ACTION_CLASS[tone]}
      aria-label={label}
      render={<Link href={action.href} />}
    >
      {action.label}
    </ButtonLink>
  );
}

function Row({
  row,
  tone,
  onSearch,
  onResolve,
}: {
  row: WorkQueueRow;
  tone: Tone;
} & Pick<ViewProps, 'onSearch' | 'onResolve'>) {
  const { resolve } = row;
  const quiet = tone === 'main' ? 'text-(--todo-sub)' : 'text-muted-foreground';
  return (
    <li
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-0 border-t border-solid py-3 last:pb-0 ${tone === 'main' ? 'border-white/20' : 'border-(--color-border)'}`}
    >
      <div className="min-w-0 flex-1 basis-[240px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[17px] leading-[1.4] font-bold tabular-nums break-keep [overflow-wrap:anywhere]">
            {row.title}
          </span>
          {row.chips.map((chip) => (
            <StatusChip key={chip.label} tone={chip.tone}>
              {chip.label}
            </StatusChip>
          ))}
        </div>
        {/* 날짜·주문번호가 하이픈에서 꺾이지 않게 조각마다 한 덩어리로 둔다. */}
        <p className={`m-0 mt-0.5 text-sm break-keep tabular-nums ${quiet}`}>
          {row.sub.map((part, index) => (
            <span key={part} className="inline-block max-w-full">
              {part}
              {index < row.sub.length - 1 && <span className="px-1">·</span>}
            </span>
          ))}
        </p>
        {row.detail && <p className="m-0 mt-1 text-sm break-keep">{row.detail}</p>}
        {row.note && <p className="m-0 mt-1 text-sm break-keep">{row.note}</p>}
      </div>
      {(row.actions.length > 0 || resolve) && (
        <div className="flex flex-wrap gap-2">
          {row.actions.map((action) => (
            <ActionButton
              key={action.label}
              action={action}
              tone={tone}
              describe={row.title}
              onSearch={onSearch}
            />
          ))}
          {resolve && (
            <Button
              variant="plain"
              className={ACTION_CLASS[tone]}
              aria-label={`${row.title} 해결로 닫기`}
              onClick={() => onResolve(resolve)}
            >
              해결로 닫기…
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function Section({
  section,
  tone,
  onSearch,
  onResolve,
}: {
  section: WorkQueueOkSection;
  /** main = 지금 먼저 할 일(초록 카드). 한 화면에 하나만 쓴다. */
  tone: Tone;
} & Pick<ViewProps, 'onSearch' | 'onResolve'>) {
  const [open, setOpen] = useState(false);
  const rows = open ? section.rows : section.rows.slice(0, FIRST_ROWS);
  const hidden = section.rows.length - rows.length;
  const main = tone === 'main';
  const quiet = main ? 'text-(--todo-sub)' : 'text-muted-foreground';
  return (
    <section
      aria-label={section.title}
      data-testid={`work-${section.key}`}
      className={`min-w-0 rounded-card p-[18px] ${main ? 'bg-(--todo) text-(--todo-on)' : 'bg-card'}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[240px]">
          <h2
            className={`m-0 leading-[1.3] font-extrabold tracking-[-0.03em] break-keep ${main ? 'text-[24px]' : 'text-[20px]'}`}
          >
            {section.title} <span className="tabular-nums">{section.countLabel}</span>
          </h2>
          {section.value && (
            <p className="m-0 text-[24px] leading-[1.35] font-extrabold tracking-[-0.03em] tabular-nums">
              {section.value}
            </p>
          )}
          <p className={`m-0 mt-1 text-sm break-keep ${quiet}`}>{section.guide}</p>
          {section.notes.map((note) => (
            <p key={note} className="m-0 mt-1 text-sm font-bold break-keep">
              {note}
            </p>
          ))}
        </div>
        {section.action && <ActionButton action={section.action} tone={tone} onSearch={onSearch} />}
      </div>
      {rows.length > 0 && (
        <ul aria-label={`${section.title} 목록`} className="m-0 mt-3 list-none p-0">
          {rows.map((row) => (
            <Row key={row.key} row={row} tone={tone} onSearch={onSearch} onResolve={onResolve} />
          ))}
        </ul>
      )}
      {hidden === 0 && section.listNote && (
        <p className={`m-0 mt-2 text-sm break-keep ${quiet}`}>{section.listNote}</p>
      )}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`${ADMIN_TEXT_ACTION} mt-1 -mb-2 w-full gap-1 ${main ? 'text-(--todo-on) hover:bg-white/10 focus-visible:outline-white' : 'text-(--color-primary-dark)'}`}
        >
          {section.title} {hidden}건 더 보기
          <ChevronDown className="size-4" aria-hidden />
        </button>
      )}
    </section>
  );
}

export function WorkQueueView({
  queue,
  loading,
  error,
  ownStoreId,
  onRetry,
  onSearch,
  onResolve,
}: ViewProps) {
  if (!queue) {
    return error !== null && !loading ? (
      <AdminListError
        title="처리할 일을 읽지 못했습니다. 할 일이 없다는 뜻이 아닙니다."
        error={error}
        onRetry={onRetry}
      />
    ) : (
      <AdminListNotice>불러오는 중...</AdminListNotice>
    );
  }

  const { shown, empty } = splitWorkQueueSections(buildWorkQueueSections(queue, ownStoreId));
  // 초록 카드는 실제로 할 일이 있는 첫 묶음 하나다(지급 보류만 남은 0건 카드는 아니다).
  const mainKey = shown.find((section) => section.state === 'ok' && section.count > 0)?.key;
  const unread = shown.some((section) => section.state === 'unavailable');
  return (
    <div className="flex flex-col gap-3">
      {error !== null && !loading && (
        <AdminListError
          title="새로 읽지 못했습니다."
          error={`아래는 ${describeReadAt(queue.generatedAt)}에 읽은 내용입니다.`}
          onRetry={onRetry}
        />
      )}
      {!mainKey && (
        <div className="flex flex-col items-center gap-2 rounded-card bg-card px-4 py-12 text-center">
          <CircleCheck
            className="size-10 text-(--color-primary-dark)"
            strokeWidth={1.75}
            aria-hidden
          />
          <p className="m-0 text-[20px] leading-[1.4] font-extrabold break-keep">
            {unread ? '읽은 것 중에는 처리할 일이 없습니다' : '지금 처리할 일이 없습니다'}
          </p>
          <p className="m-0 text-sm break-keep text-muted-foreground">
            {unread
              ? '아래 읽지 못한 것은 다시 시도해 확인하세요.'
              : '멈춘 환불이나 이체할 돈이 생기면 여기에 먼저 보입니다.'}
          </p>
        </div>
      )}
      {shown.map((section) =>
        section.state === 'unavailable' ? (
          <div key={section.key} role="alert" data-testid={`work-${section.key}`}>
            <ProblemBox
              action={
                <Button variant="plain" onClick={onRetry} disabled={loading}>
                  {loading ? '읽는 중' : '다시 시도'}
                </Button>
              }
            >
              <p className="m-0 font-bold">{section.title}: 읽지 못했습니다</p>
              <p className="m-0">할 일이 있는지 알 수 없습니다.</p>
            </ProblemBox>
          </div>
        ) : (
          <Section
            key={section.key}
            section={section}
            tone={section.key === mainKey ? 'main' : 'plain'}
            onSearch={onSearch}
            onResolve={onResolve}
          />
        ),
      )}
      {empty.length > 0 && mainKey && (
        <p className="m-0 px-1 text-sm break-keep text-muted-foreground">
          지금 없는 것: {empty.map((section) => section.title).join(' · ')}
        </p>
      )}
    </div>
  );
}
