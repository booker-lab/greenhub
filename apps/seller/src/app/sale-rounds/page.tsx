'use client';

import type { SaleRound, SaleRoundSchedule } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { Input } from '@greenhub/ui/components/input';
import { Progress } from '@greenhub/ui/components/progress';
import { CalendarDays, ChevronRight, Copy, Plus, RefreshCcw, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useId, useState } from 'react';
import { type DataColumn, DataTable } from '@/components/DataTable';
import {
  DATE_INPUT,
  DIALOG,
  FIELD_INPUT,
  HINT,
  InfoList,
  SUB_BUTTON,
} from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { CardLink, WorkCard } from '@/components/WorkCard';
import { useIsWide } from '@/hooks/useIsWide';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { Button, ButtonLink, LoadingButton } from '../../components/Button';
import { Field, FieldLabel } from '../../components/Field';
import { copyFormFieldChange } from './copy-form';
import { RoundSalesModeNotice } from './RoundSalesModeNotice';
import { CLOSE_REASON_LABEL, formatRoundTime, groupRounds, ROUND_STATUS } from './round-status';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

interface CopyFormState {
  source: SaleRound;
  name: string;
  orderOpenAt: string;
  orderCloseAt: string;
}

function toKstDateTimeInput(value: string) {
  return new Date(new Date(value).getTime() + KST_OFFSET_MS).toISOString().slice(0, 16);
}

function addOneWeek(value: string) {
  return new Date(new Date(value).getTime() + ONE_WEEK_MS).toISOString();
}

function parseKstDateTimeInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}:00+09:00`).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function buildCopiedSchedule(
  source: SaleRoundSchedule,
  orderOpenAtInput: string,
  orderCloseAtInput: string,
): SaleRoundSchedule | null {
  const orderOpenAt = parseKstDateTimeInput(orderOpenAtInput);
  const orderCloseAt = parseKstDateTimeInput(orderCloseAtInput);
  const sourceCloseAt = new Date(source.orderCloseAt).getTime();
  const auctionOffset = new Date(source.auctionAt).getTime() - sourceCloseAt;
  const deliveryStartOffset = new Date(source.deliveryStartAt).getTime() - sourceCloseAt;
  const deliveryEndOffset = new Date(source.deliveryEndAt).getTime() - sourceCloseAt;

  if (
    orderOpenAt === null ||
    orderCloseAt === null ||
    orderOpenAt >= orderCloseAt ||
    auctionOffset < 0 ||
    deliveryStartOffset < auctionOffset ||
    deliveryEndOffset <= deliveryStartOffset
  ) {
    return null;
  }

  return {
    orderOpenAt: new Date(orderOpenAt).toISOString(),
    orderCloseAt: new Date(orderCloseAt).toISOString(),
    auctionAt: new Date(orderCloseAt + auctionOffset).toISOString(),
    deliveryStartAt: new Date(orderCloseAt + deliveryStartOffset).toISOString(),
    deliveryEndAt: new Date(orderCloseAt + deliveryEndOffset).toISOString(),
    timezone: 'Asia/Seoul',
  };
}

const roundHref = (round: Pick<SaleRound, 'id'>) => `/sale-rounds/${encodeURIComponent(round.id)}`;

/** 줄 안의 글자 버튼·링크. 누르는 높이는 44px이다. */
const ROW_ACTION =
  'inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-[6px] border-0 bg-transparent p-0 text-sm font-bold whitespace-nowrap text-(--color-primary-dark) no-underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function RoundChips({ round }: { round: SaleRound }) {
  const status = ROUND_STATUS[round.status];
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <StatusChip tone={status.tone}>{status.label}</StatusChip>
      {round.closeReason && (
        <StatusChip tone="done">{CLOSE_REASON_LABEL[round.closeReason]}</StatusChip>
      )}
    </span>
  );
}

function CopyButton({ round, onCopy }: { round: SaleRound; onCopy: (round: SaleRound) => void }) {
  return (
    <button type="button" className={ROW_ACTION} onClick={() => onCopy(round)}>
      <Copy className="size-4" aria-hidden />
      이전 회차 복사
    </button>
  );
}

/** 배송 보류와 멈춘 취소. 아이콘과 글자로 함께 알리고 처리할 주문으로 보낸다. */
function RoundProblem({ round }: { round: SaleRound }) {
  const held = round.counters.heldOrderCount;
  const cancelStuck = round.cancellation?.status === 'LOCAL_FAILED';
  if (held === 0 && !cancelStuck) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 rounded-[16px] bg-(--problem-box) px-3.5 py-1 text-sm text-(--problem-box-on)">
      <TriangleAlert className="size-5 shrink-0 text-(--color-danger)" aria-hidden />
      <div className="min-w-0 flex-1 py-2 break-keep">
        <p className="m-0 font-bold">배송 보류 {held.toLocaleString()}건</p>
        {cancelStuck && <p className="m-0">회차 취소 처리를 확인해 주세요</p>}
      </div>
      <Link
        href="/orders?tab=ACTION_REQUIRED"
        className="inline-flex min-h-11 items-center gap-0.5 font-bold whitespace-nowrap text-(--color-danger) no-underline"
      >
        확인 필요 주문
        <ChevronRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

function Metric({
  label,
  unit,
  ordered,
  reserved,
  limit,
}: {
  label: string;
  unit: string;
  ordered: number;
  reserved: number;
  limit: number;
}) {
  const usage = Math.min(100, ((ordered + reserved) / limit) * 100);
  return (
    <div className="min-w-0">
      <p className="m-0 text-xs text-muted-foreground">{label}</p>
      <p className="m-0 text-[17px] font-bold whitespace-nowrap tabular-nums">
        {ordered.toLocaleString()} / {limit.toLocaleString()}
        {unit}
      </p>
      {/* 한도를 다 채워도 막대는 초록이다. 빨강은 배송 보류 같은 문제 상태에만 쓴다. */}
      <Progress value={usage} className="mt-1.5 h-2 rounded-[4px] bg-(--meter-rest)" />
      {reserved > 0 && (
        <p className="m-0 mt-1 text-xs break-keep text-muted-foreground tabular-nums">
          결제 진행 중 {reserved.toLocaleString()} 추가 확보
        </p>
      )}
    </div>
  );
}

const regionText = (round: SaleRound) =>
  round.deliveryRegion.enabled ? round.deliveryRegion.label : '배송 지역 비활성';

function RoundCard({ round, onCopy }: { round: SaleRound; onCopy: (round: SaleRound) => void }) {
  return (
    <div data-testid={`sale-round-${round.id}`} className="block rounded-card bg-card p-[18px]">
      <RoundChips round={round} />
      <Link
        href={roundHref(round)}
        className="mt-1 flex min-h-11 items-center justify-between gap-2 rounded-[6px] text-[17px] font-bold break-keep text-foreground no-underline outline-none [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="min-w-0">{round.name}</span>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
      <InfoList
        className="mt-1"
        rows={[
          { label: '주문 시작', value: formatRoundTime(round.schedule.orderOpenAt) ?? '—' },
          {
            label: '주문 마감',
            value: formatRoundTime(round.schedule.orderCloseAt) ?? '—',
            strong: true,
          },
          { label: '배송 지역', value: regionText(round) },
        ]}
      />
      <div className="mt-3 grid grid-cols-2 gap-4">
        <Metric
          label="주문 배송지"
          unit="곳"
          ordered={round.counters.orderedDeliveryAddresses}
          reserved={round.counters.reservedDeliveryAddresses}
          limit={round.limits.maxDeliveryAddresses}
        />
        <Metric
          label="판매 수량"
          unit="개"
          ordered={round.counters.orderedItemQuantity}
          reserved={round.counters.reservedItemQuantity}
          limit={round.limits.maxItemQuantity}
        />
      </div>
      <RoundProblem round={round} />
      <div className="mt-2 -mb-2 flex justify-end">
        <CopyButton round={round} onCopy={onCopy} />
      </div>
    </div>
  );
}

const countText = (ordered: number, limit: number, reserved: number) => (
  <>
    <span className="block font-bold">
      {/* 폭이 모자라면 '/' 뒤에서만 접는다. 수 하나는 갈라지지 않는다. */}
      <span className="whitespace-nowrap">{ordered.toLocaleString()} /</span>{' '}
      <span className="whitespace-nowrap">{limit.toLocaleString()}</span>
    </span>
    {reserved > 0 && (
      <span className="block text-xs text-muted-foreground">
        결제 중 {reserved.toLocaleString()}
      </span>
    )}
  </>
);

function roundColumns(onCopy: (round: SaleRound) => void): DataColumn<SaleRound>[] {
  return [
    { key: 'status', label: '상태', cell: (round) => <RoundChips round={round} /> },
    {
      key: 'name',
      label: '회차',
      className: 'min-w-[138px] break-keep [overflow-wrap:anywhere]',
      cell: (round) => (
        <>
          <Link
            href={roundHref(round)}
            className="inline-flex min-h-11 items-center py-2 rounded-[6px] text-base font-bold text-foreground no-underline outline-none hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          >
            {round.name}
          </Link>
          <span className="-mt-2 block pb-1.5 text-xs text-muted-foreground">
            {regionText(round)}
          </span>
          {round.cancellation?.status === 'LOCAL_FAILED' && (
            <span className="block pb-1 font-bold text-(--color-danger)">
              회차 취소 처리를 확인해 주세요
            </span>
          )}
        </>
      ),
    },
    {
      key: 'orders',
      label: '주문 시작·마감',
      align: 'right',
      className: 'whitespace-nowrap',
      cell: ({ schedule }) => (
        <>
          <span className="block text-muted-foreground">
            {formatRoundTime(schedule.orderOpenAt) ?? '—'}부터
          </span>
          <span className="block font-bold">
            {formatRoundTime(schedule.orderCloseAt) ?? '—'} 마감
          </span>
        </>
      ),
    },
    {
      key: 'addresses',
      label: '배송지',
      align: 'right',
      className: 'min-w-[74px] xl:whitespace-nowrap',
      cell: ({ counters, limits }) =>
        countText(
          counters.orderedDeliveryAddresses,
          limits.maxDeliveryAddresses,
          counters.reservedDeliveryAddresses,
        ),
    },
    {
      key: 'quantity',
      label: '판매 수량',
      align: 'right',
      className: 'min-w-[74px] xl:whitespace-nowrap',
      cell: ({ counters, limits }) =>
        countText(
          counters.orderedItemQuantity,
          limits.maxItemQuantity,
          counters.reservedItemQuantity,
        ),
    },
    {
      key: 'held',
      label: '배송 보류',
      align: 'right',
      className: 'whitespace-nowrap',
      cell: (round) =>
        round.counters.heldOrderCount > 0 || round.cancellation?.status === 'LOCAL_FAILED' ? (
          <Link
            href="/orders?tab=ACTION_REQUIRED"
            aria-label={`${round.name} 배송 보류 ${round.counters.heldOrderCount.toLocaleString()}건, 확인 필요 주문`}
            className="inline-flex min-h-11 min-w-11 items-center justify-end gap-0.5 font-bold text-(--color-danger) no-underline"
          >
            {round.counters.heldOrderCount.toLocaleString()}건
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : (
          <span className="text-muted-foreground">0건</span>
        ),
    },
    {
      key: 'copy',
      label: '복사',
      srOnly: true,
      align: 'right',
      cell: (round) => <CopyButton round={round} onCopy={onCopy} />,
    },
  ];
}

/** 표는 흰 카드 안에, 카드 목록은 바탕 위에 그대로 놓는다. */
function ListSurface({ wide, children }: { wide: boolean; children: ReactNode }) {
  return wide ? <WorkCard className="overflow-x-auto">{children}</WorkCard> : children;
}

export default function SaleRoundsPage() {
  const {
    rounds,
    loading,
    error,
    pendingOperation,
    operationError,
    refetch,
    copyRound,
    clearOperationError,
  } = useSaleRounds();
  const [copyForm, setCopyForm] = useState<CopyFormState | null>(null);
  const [copyValidationError, setCopyValidationError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState<{ message: string; roundId: string } | null>(null);
  const copying = pendingOperation === 'copy';
  const copyFieldId = useId();
  const wide = useIsWide();
  const { active, draft, finished } = groupRounds(rounds);

  const openCopyModal = (source: SaleRound) => {
    clearOperationError();
    setCopyValidationError(null);
    setCopySuccess(null);
    setCopyForm({
      source,
      name: `${source.name} 복사`,
      orderOpenAt: toKstDateTimeInput(addOneWeek(source.schedule.orderOpenAt)),
      orderCloseAt: toKstDateTimeInput(addOneWeek(source.schedule.orderCloseAt)),
    });
  };

  const closeCopyModal = () => {
    if (copying) return;
    clearOperationError();
    setCopyValidationError(null);
    setCopyForm(null);
  };

  const handleCopy = async () => {
    if (!copyForm) return;
    const name = copyForm.name.trim();
    const schedule = buildCopiedSchedule(
      copyForm.source.schedule,
      copyForm.orderOpenAt,
      copyForm.orderCloseAt,
    );
    if (!name) {
      setCopyValidationError('회차 이름을 입력해 주세요.');
      return;
    }
    if (!schedule) {
      setCopyValidationError('주문 시작은 마감보다 빨라야 하며 기존 운영 일정이 유지돼야 합니다.');
      return;
    }

    setCopyValidationError(null);
    try {
      const copied = await copyRound({
        sourceRoundId: copyForm.source.id,
        name,
        schedule,
      });
      setCopyForm(null);
      setCopySuccess({
        message: `"${copied.name}" 회차를 ${ROUND_STATUS[copied.status].label} 상태로 복사했습니다.`,
        roundId: copied.id,
      });
    } catch {
      // 훅이 검증된 오류 문구와 작업 상태를 관리한다.
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="판매 회차"
        containerSize="lg"
        right={
          <div className="flex flex-row flex-nowrap items-center justify-start gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              className="size-11"
              aria-label="회차 다시 조회"
              disabled={loading}
              onClick={() => void refetch()}
            >
              <RefreshCcw className="size-5" />
            </Button>
            <ButtonLink
              render={<Link href="/sale-rounds/new" />}
              className="h-11 rounded-[14px] px-3.5 text-base"
            >
              <Plus className="size-4" data-icon="inline-start" />새 회차
            </ButtonLink>
          </div>
        }
      />

      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <div className="flex flex-col gap-3">
          <RoundSalesModeNotice />
          {copySuccess && (
            <Alert role="alert" onClose={() => setCopySuccess(null)} closeButtonLabel="닫기">
              <AlertTitle>회차 복사 완료</AlertTitle>
              <AlertDescription>
                <p className="m-0">{copySuccess.message}</p>
                <CardLink href={roundHref({ id: copySuccess.roundId })}>
                  복사한 회차 열어 일정·상품 확인하기
                </CardLink>
              </AlertDescription>
            </Alert>
          )}

          {!loading && error && rounds.length === 0 && (
            <ErrorState
              text={
                <>
                  <strong className="block font-bold">회차 목록을 불러오지 못했습니다</strong>
                  {error}
                </>
              }
              onRetry={() => void refetch()}
              retryLabel="다시 조회"
            />
          )}
          {error && rounds.length > 0 && (
            <ErrorState
              text={
                <>
                  <strong className="block font-bold">최신 회차를 다시 확인하지 못했습니다</strong>
                  {error}
                </>
              }
              onRetry={() => void refetch()}
              retrying={loading}
              retryLabel="다시 조회"
            />
          )}

          {loading && rounds.length === 0 && <LoadingState />}

          {!loading && !error && rounds.length === 0 && (
            <EmptyState
              icon={<CalendarDays size={48} strokeWidth={1.5} />}
              text="아직 등록된 판매 회차가 없습니다"
              action={
                <ButtonLink
                  render={<Link href="/sale-rounds/new" />}
                  className="h-12 rounded-[14px]"
                >
                  <Plus className="size-4" data-icon="inline-start" />새 회차 만들기
                </ButtonLink>
              }
            />
          )}

          {rounds.length > 0 && (
            <ListSurface wide={wide}>
              <DataTable
                caption="판매 회차 목록"
                groups={[
                  { key: 'active', label: '진행 중', rows: active },
                  { key: 'draft', label: '만드는 중', rows: draft },
                  { key: 'finished', label: '끝난 회차', rows: finished },
                ].filter((group) => group.rows.length > 0)}
                rowKey={(round) => round.id}
                columns={roundColumns(openCopyModal)}
                rowProps={(round) => ({
                  ...{ 'data-testid': `sale-round-${round.id}` },
                  className: 'h-14',
                })}
                renderCard={(round) => <RoundCard round={round} onCopy={openCopyModal} />}
                dense
              />
            </ListSurface>
          )}
          <div className="flex justify-end px-1">
            <CardLink href="/prep">준비 물량 보기</CardLink>
          </div>
        </div>
      </div>

      <Dialog
        open={copyForm !== null}
        onOpenChange={(open) => {
          // 복사 중에는 바깥 누름·Esc로 닫지 않는다(closeCopyModal이 막는다).
          if (!open) closeCopyModal();
        }}
      >
        <DialogContent className={DIALOG}>
          <DialogHeader>
            <DialogTitle className="leading-[1.55] font-bold">이전 회차 복사</DialogTitle>
          </DialogHeader>
          <DialogBody>
            {copyForm && (
              <div className="flex flex-col gap-4">
                <p className={HINT}>
                  상품·가격·한도와 주문 마감 이후 운영 간격은 그대로 복사합니다. 전체 일정과 상품은
                  복사 후 편집 화면에서 확인해 주세요.
                </p>
                <Field>
                  <FieldLabel htmlFor={`${copyFieldId}-name`} required>
                    회차 이름
                  </FieldLabel>
                  <Input
                    id={`${copyFieldId}-name`}
                    className={FIELD_INPUT}
                    value={copyForm.name}
                    onChange={copyFormFieldChange(setCopyForm, 'name')}
                    disabled={copying}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${copyFieldId}-open`} required>
                    주문 시작
                  </FieldLabel>
                  <Input
                    id={`${copyFieldId}-open`}
                    type="datetime-local"
                    className={DATE_INPUT}
                    value={copyForm.orderOpenAt}
                    onChange={copyFormFieldChange(setCopyForm, 'orderOpenAt')}
                    disabled={copying}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${copyFieldId}-close`} required>
                    주문 마감
                  </FieldLabel>
                  <Input
                    id={`${copyFieldId}-close`}
                    type="datetime-local"
                    className={DATE_INPUT}
                    value={copyForm.orderCloseAt}
                    onChange={copyFormFieldChange(setCopyForm, 'orderCloseAt')}
                    disabled={copying}
                    required
                  />
                </Field>
                {(copyValidationError || operationError) && (
                  <Alert variant="destructive" role="alert">
                    <AlertTitle>회차를 복사할 수 없습니다</AlertTitle>
                    <AlertDescription>{copyValidationError ?? operationError}</AlertDescription>
                  </Alert>
                )}
                <div className="flex gap-2.5">
                  <LoadingButton
                    measured
                    className={`${SUB_BUTTON} flex-1`}
                    buttonHeight={48}
                    onClick={() => void handleCopy()}
                    loading={copying}
                  >
                    회차 복사
                  </LoadingButton>
                  <Button
                    className={`${SUB_BUTTON} flex-1`}
                    variant="outline-gray"
                    onClick={closeCopyModal}
                    disabled={copying}
                  >
                    취소
                  </Button>
                </div>
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
