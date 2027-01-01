'use client';

import { cn } from '@greenhub/ui/lib/utils';
import {
  type CSSProperties,
  Component,
  type ReactNode,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { buildOrderMapLink } from '@/app/map/_lib/map-navigation-link';
import { AppButton } from '@/components/app-button';
import { TextField } from '@/components/fields';
import { actionBar, card, screenTitle, sectionTitle, text } from '@/components/look';
import { useDeliveryOrder } from '@/hooks/useDeliveryOrder';
import { addressHeadline, headlineFontSize } from '@/lib/address-parts';
import { formatDeliveryDayLabel } from '@/lib/delivery-day';
import { arrangeDeliveries, clearDeliveryOrder, saveDeliveryOrder } from '@/lib/delivery-order';
import { saveSheetMemo } from '@/lib/delivery-sheet/browser';
import type { DeliverySheetState, DeliverySheetSync } from '@/lib/delivery-sheet/client';
import { DELIVERY_SHEET_ENABLED } from '@/lib/delivery-sheet/offline-path';
import {
  type DeliverySheet,
  formatSheetTime,
  groupSheet,
  SHEET_MEMO_MAX_LENGTH,
  type SheetStop,
  sheetAddressParts,
  sheetMarkLines,
  toSheetOrder,
} from '@/lib/delivery-sheet/policy';
import {
  PENDING_PHOTO_BADGE_LABEL,
  type PendingPhotoSummary,
  pendingPhotoBadgeKind,
} from '../[orderId]/photo/pending-photo-policy';
import { DeliveryReorder } from './DeliveryReorder';

// 오늘 배송표(work-app-convenience-plan.md Q149·Q150). 휴대폰에 받아 둔 값만으로 그려, 신호가 없거나 앱을 다시 켜도 같다.
// 배송 목록 안(#sheet=1)과 신호가 없을 때 대신 보이는 화면(/offline-sheet)이 함께 쓴다.

const keepWords = { wordBreak: 'keep-all', overflowWrap: 'anywhere' } as const;
const muted = { fontSize: 'var(--font-size-sm)', color: 'var(--driver-text-muted)' } as const;
const nowMuted = { fontSize: 'var(--font-size-sm)', color: 'var(--driver-now-muted)' } as const;
const note =
  'rounded-[14px] bg-(--driver-note) px-3.5 py-2.5 text-(--driver-note-ink) [overflow-wrap:anywhere] [word-break:keep-all]';
const nowAction =
  'flex h-[54px] min-w-0 flex-1 items-center justify-center rounded-[16px] px-3 text-[17px] font-bold no-underline';
const textButton =
  'm-0 inline-flex min-h-11 cursor-pointer appearance-none items-center self-start border-0 bg-transparent p-0 text-sm font-bold text-inherit underline underline-offset-4';

function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

function useOffline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine === false,
    () => false,
  );
}

/** 배송표가 고장 나도 배송 화면은 그대로 쓰게 한다. */
export class DeliverySheetBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

/** 받은 때와 수. 카드와 배송표가 같은 말을 쓴다. */
function sheetHeadline(sheet: DeliverySheet): string {
  return `${formatSheetTime(sheet.receivedAt)}에 받은 배송표 · ${sheet.stops.length}곳`;
}

function WaitingLine({ sheet }: { sheet: DeliverySheet }) {
  return sheet.waiting === 0 ? null : (
    <p className={text} style={{ ...muted, ...keepWords }}>
      그때 배송 중이 아니던 {sheet.waiting}곳은 여기 없어요.
    </p>
  );
}

const OUTDATED_TITLE = '그 뒤에 바뀐 것이 있어요';
const RECEIVE_AGAIN = '신호가 잡히는 곳에서 다시 받아 주세요.';

/** 새 목록이 이 배송표와 다른데 새로 받지 못했는가. 받는 중에는 알리지 않는다. */
const isOutdated = (sheet: DeliverySheet, sync?: DeliverySheetSync) =>
  sync?.status === 'failed' || (sheet.outdated && sync?.status !== 'busy');

/** 배송 목록에 두는 배송표 카드: 받는 중·다 받음·새로 받지 못함과 "배송표 열기". */
export function DeliverySheetCard({
  sheet,
  status,
  listed,
  sync,
  onOpen,
}: DeliverySheetState & {
  /** 지금 목록의 배송 중 집 수. 배송표가 없을 때만 쓴다. */
  listed: number;
  sync: DeliverySheetSync;
  onOpen: () => void;
}) {
  if (!DELIVERY_SHEET_ENABLED || status === 'loading' || (!sheet && listed === 0)) return null;
  if (status === 'unavailable') {
    return (
      <section aria-label="오늘 배송표" className={cn(card, 'mb-3 p-[18px]')}>
        <p className={text} style={{ ...muted, ...keepWords }}>
          이 휴대폰에는 배송표를 받아 둘 수 없어요. 신호가 없으면 앱을 닫지 마세요.
        </p>
      </section>
    );
  }
  const total = sheet?.stops.length ?? listed;
  const lacking = sheet ? groupSheet(sheet).lacking : listed;
  const outdated = sheet !== null && isOutdated(sheet, sync);
  const receiving = sync.status === 'busy' && (lacking > 0 || sheet?.outdated === true);
  const short = !receiving && (outdated || lacking > 0);
  const title = receiving
    ? sheet?.outdated
      ? '배송표를 새로 받고 있어요'
      : `배송표를 받고 있어요 ${total - lacking}/${total}`
    : !sheet
      ? '배송표를 받지 못했어요'
      : outdated
        ? OUTDATED_TITLE
        : lacking > 0
          ? `${lacking}곳은 전화번호와 요청사항을 받지 못했어요`
          : sync.offlineReady
            ? `${total}곳 모두 받아 뒀어요`
            : '신호 없이도 열리게 준비하고 있어요';
  return (
    <section aria-label="오늘 배송표" className={cn(card, 'mb-3 flex flex-col gap-3 p-[18px]')}>
      <div role="status" className="flex flex-col gap-0.5" style={keepWords}>
        <p
          className="m-0 text-[17px]/[1.4] font-bold tabular-nums"
          style={{ color: short ? 'var(--color-danger)' : 'var(--color-text)' }}
        >
          {title}
        </p>
        {(receiving || short) && (
          <p className={text} style={muted}>
            {receiving ? '다 받은 뒤 출발해 주세요.' : RECEIVE_AGAIN}
          </p>
        )}
        {sheet && (
          <>
            <p className={cn(text, 'tabular-nums')} style={muted}>
              {sheetHeadline(sheet)}
            </p>
            <WaitingLine sheet={sheet} />
          </>
        )}
      </div>
      <div className="flex gap-2.5">
        {short && (
          <AppButton className="flex-1" onClick={sync.retry}>
            다시 받기
          </AppButton>
        )}
        {sheet && (
          <AppButton tone="soft" className="flex-1" onClick={onOpen}>
            배송표 열기
          </AppButton>
        )}
      </div>
    </section>
  );
}

/** 새 목록이 이 배송표와 다른 것을 아는데 새로 받지 못했다. 신호 없이 다시 연 화면에도 보인다. */
function OutdatedNotice({ sync }: { sync?: DeliverySheetSync }) {
  return (
    <section
      aria-label="바뀐 것이 있음"
      className={cn(card, 'flex flex-col gap-3 p-[18px]')}
      style={keepWords}
    >
      <div role="status" className="flex flex-col gap-0.5">
        <p className="m-0 text-[17px]/[1.4] font-bold text-(--color-danger)">{OUTDATED_TITLE}</p>
        <p className={text} style={muted}>
          {RECEIVE_AGAIN}
        </p>
      </div>
      {sync && <AppButton onClick={sync.retry}>다시 받기</AppButton>}
    </section>
  );
}

export function DeliverySheetScreen({
  sheet,
  status,
  userId,
  photos,
  sync,
  notice,
  footer,
  onPhoto,
  className,
}: DeliverySheetState & {
  /** 배송표를 받은 기사. 순서를 이 기사 것으로 읽고 저장한다. */
  userId: string | undefined;
  /** 이 기기의 사진 업로드 대기열. */
  photos: readonly PendingPhotoSummary[];
  /** 배송 목록 안에서 열었을 때만 있다. */
  sync?: DeliverySheetSync;
  /** 제목 아래 안내(신호 안내). */
  notice?: ReactNode;
  /** 맨 아래(목록으로 가는 버튼). */
  footer?: ReactNode;
  onPhoto: (orderId: string) => void;
  /** 아래 고정 버튼 자리. */
  className?: string;
}) {
  const [reordering, setReordering] = useState(false);
  const offline = useOffline();
  const savedOrder = useDeliveryOrder(userId, null);
  // scrollTo는 새 브라우저에서 Promise를 돌려준다. 돌려주면 React가 정리 함수로 부른다.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const { toDeliver, photographed, held } = groupSheet(sheet, photos);
  const markedCount = photographed.length + held.length;
  const linesOf = (stop: SheetStop) => markLines(stop, photos);
  const byId = new Map(toDeliver.map((stop) => [stop.orderId, stop]));
  const orders = arrangeDeliveries(toDeliver.map(toSheetOrder), savedOrder);
  const stops = orders.flatMap((order) => byId.get(order.id) ?? []);
  const [current, ...rest] = stops;
  const showReorder = reordering && userId !== undefined && stops.length >= 2;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-[18px] pt-4 pb-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className={screenTitle}>오늘 배송표</h1>
          {!showReorder && stops.length >= 2 && (
            <AppButton tone="soft" className="shrink-0" onClick={() => setReordering(true)}>
              순서 바꾸기
            </AppButton>
          )}
        </div>
        {sheet && (
          <>
            <p className={cn(text, 'mt-1 font-bold tabular-nums')} style={keepWords}>
              {sheetHeadline(sheet)}
            </p>
            <WaitingLine sheet={sheet} />
          </>
        )}
      </header>
      {showReorder ? (
        <DeliveryReorder
          stops={orders}
          customized={savedOrder !== null}
          onChange={(orderIds) => saveDeliveryOrder(userId, orderIds)}
          onReset={clearDeliveryOrder}
          onDone={() => setReordering(false)}
        />
      ) : (
        <>
          <main className="flex flex-1 flex-col gap-3 px-3.5 pb-6">
            {notice}
            {sheet ? (
              <SheetProgress
                left={toDeliver.length}
                photos={photographed.length}
                held={held.length}
                offline={offline}
              />
            ) : (
              <EmptySheet status={status} />
            )}
            {sheet && isOutdated(sheet, sync) && <OutdatedNotice sync={sync} />}
            {current && (
              <CurrentStop
                key={current.orderId}
                stop={current}
                userId={userId}
                number={markedCount + 1}
                marks={linesOf(current)}
              />
            )}
            {rest.length > 0 && (
              <ol className="m-0 flex list-none flex-col gap-3 p-0">
                {rest.map((stop, index) => (
                  <NextStop
                    key={stop.orderId}
                    stop={stop}
                    userId={userId}
                    number={markedCount + index + 2}
                    marks={linesOf(stop)}
                  />
                ))}
              </ol>
            )}
            {markedCount > 0 && (
              <MarkedStops photographed={photographed} held={held} linesOf={linesOf} />
            )}
            {footer}
          </main>
          {current && (
            <div className={cn(actionBar, className)}>
              <AppButton fullWidth size="xl" onClick={() => onPhoto(current.orderId)}>
                도착 사진 찍고 완료
              </AppButton>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EmptySheet({ status }: { status: DeliverySheetState['status'] }) {
  return (
    <div className={cn(card, 'flex flex-col gap-1 p-[18px]')} style={keepWords}>
      <p className={text} style={{ fontWeight: 'var(--fw-bold)' }}>
        {status === 'loading'
          ? '배송표를 열고 있어요'
          : status === 'unavailable'
            ? '이 휴대폰에서는 배송표를 열 수 없어요.'
            : '받아 둔 배송표가 없어요.'}
      </p>
      {status === 'ready' && (
        <p className={text} style={muted}>
          배송을 시작하면 받아 두고, 사진이 모두 올라가거나 받은 지 12시간이 지나면 지워요.
        </p>
      )}
    </div>
  );
}

function SheetProgress({
  left,
  photos,
  held,
  offline,
}: {
  left: number;
  photos: number;
  held: number;
  offline: boolean;
}) {
  const total = left + photos + held;
  return (
    <div className={cn(card, 'flex flex-col gap-2.5 p-[18px]')} style={keepWords}>
      <p className="m-0 text-[17px]/[1.4] font-bold tabular-nums">
        남은 집 {left}곳 · 사진 찍음 {photos}곳{held > 0 && ` · 보류 누름 ${held}곳`}
      </p>
      <div aria-hidden="true" className="flex gap-1">
        {Array.from({ length: total }, (_, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: 칸은 자리만 뜻한다
            key={index}
            className="block h-2 min-w-0 flex-1 rounded-full"
            style={{
              backgroundColor:
                index < total - left
                  ? 'var(--driver-progress-done)'
                  : 'var(--driver-progress-left)',
            }}
          />
        ))}
      </div>
      <p className={text} style={muted}>
        {offline && '신호 없음 · '}휴대폰에 베껴 둔 배송표예요. 사진이 모두 올라가거나 받은 지
        12시간이 지나면 지워져요.
      </p>
    </div>
  );
}

type StopProps = {
  stop: SheetStop;
  userId: string | undefined;
  number: number;
  /** 결과를 모르는 사진·보류를 알리는 말. */
  marks: string[];
};

/** 지금 갈 집. */
function CurrentStop({ stop, userId, number, marks }: StopProps) {
  const { title, context } = addressHeadline(sheetAddressParts(stop));
  const dayLabel = formatDeliveryDayLabel(stop.deliveryDate, new Date());
  const mapLink = buildOrderMapLink(toSheetOrder(stop));
  const buyerPhone = stop.contact?.buyerPhone;
  return (
    <section
      aria-label="지금 갈 집"
      data-testid={`sheet-current-${stop.orderId}`}
      className="flex flex-col gap-3 rounded-[var(--radius)] bg-(--driver-now) p-[18px] text-(--driver-now-ink)"
    >
      <div className="flex flex-col gap-1" style={keepWords}>
        <p className={text} style={nowMuted}>
          {number}번째{dayLabel ? ` · ${dayLabel} 배송` : ''}
          {context ? ` · ${context}` : ''}
        </p>
        <h2
          className="m-0 leading-[1.2] font-extrabold tracking-[-0.03em] tabular-nums"
          style={{ fontSize: headlineFontSize(title) }}
        >
          {title}
        </h2>
      </div>
      <div className="flex flex-col gap-0.5" style={keepWords}>
        <ItemLines items={stop.items} className="text-lg/[1.4]" />
        <p className={cn(text, 'tabular-nums')} style={nowMuted}>
          받는 분 {[stop.buyerName ?? '–', buyerPhone].filter(Boolean).join(' · ')}
        </p>
      </div>
      <MarkLines lines={marks} />
      <Notes stop={stop} />
      {(buyerPhone || mapLink) && (
        <div className="flex gap-2.5">
          {buyerPhone && (
            <a
              href={`tel:${buyerPhone}`}
              className={cn(nowAction, 'bg-white/20 text-(--driver-now-ink)')}
            >
              전화
            </a>
          )}
          {mapLink && (
            <a
              href={mapLink.href}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(nowAction, 'bg-(--driver-now-action) text-(--driver-now-action-ink)')}
            >
              카카오맵
            </a>
          )}
        </div>
      )}
      <MemoEditor stop={stop} userId={userId} />
    </section>
  );
}

/** 그다음 집. */
function NextStop({ stop, userId, number, marks }: StopProps) {
  const { title, context } = addressHeadline(sheetAddressParts(stop));
  const dayLabel = formatDeliveryDayLabel(stop.deliveryDate, new Date());
  return (
    <li
      className={cn(card, 'flex gap-3 px-[18px] py-4 text-(--color-text)')}
      data-testid={`sheet-stop-${stop.orderId}`}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-(--driver-action-surface) text-base font-bold tabular-nums">
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5" style={keepWords}>
        <h3 className="m-0 text-[19px]/[1.4] font-bold tabular-nums">{title}</h3>
        {dayLabel && <p className={cn(text, 'font-bold tabular-nums')}>{dayLabel} 배송</p>}
        {context && (
          <p className={text} style={muted}>
            {context}
          </p>
        )}
        <ItemLines items={stop.items} className="text-base/[1.5]" />
        <p className={text} style={muted}>
          {stop.buyerName ?? '–'}
          <PhoneLink phone={stop.contact?.buyerPhone} />
        </p>
        <MarkLines lines={marks} />
        <Notes stop={stop} />
        <MemoEditor stop={stop} userId={userId} />
      </div>
    </li>
  );
}

/** 이름이나 표시 뒤에 붙는 전화번호. 누르면 전화한다. */
function PhoneLink({ phone }: { phone: string | null | undefined }) {
  return phone ? (
    <>
      {' · '}
      <a
        href={`tel:${phone}`}
        className="inline-flex min-h-11 items-center font-bold text-(--driver-soft-ink) tabular-nums underline underline-offset-4"
      >
        {phone}
      </a>
    </>
  ) : null;
}

function ItemLines({ items, className }: { items: string[]; className: string }) {
  return items.map((line, index) => (
    <p
      // biome-ignore lint/suspicious/noArrayIndexKey: 상품 줄은 받은 순서 그대로다
      key={index}
      className={cn('m-0 font-bold tabular-nums', className)}
    >
      {line}
    </p>
  ));
}

function Notes({ stop }: { stop: SheetStop }) {
  return (
    <>
      {stop.memo && <Note label="내 메모" value={stop.memo} />}
      {stop.contact?.requestNote && <Note label="요청사항" value={stop.contact.requestNote} />}
      {!stop.contact && <p className={text}>전화번호와 요청사항은 받지 못했어요.</p>}
    </>
  );
}

function Note({ label, value }: { label: string; value: string }) {
  return (
    <div className={note}>
      <p className={cn(text, 'text-sm font-bold')}>{label}</p>
      <p className={cn(text, 'whitespace-pre-wrap')}>{value}</p>
    </div>
  );
}

/** 집마다 메모 한 줄. 이 휴대폰에만 저장한다. */
function MemoEditor({ stop, userId }: Pick<StopProps, 'stop' | 'userId'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const hintId = useId();
  if (draft === null) {
    return (
      <button type="button" className={textButton} onClick={() => setDraft(stop.memo ?? '')}>
        {stop.memo ? '메모 고치기' : '메모 적기'}
      </button>
    );
  }
  return (
    <form
      className="flex flex-col gap-2 rounded-[14px] bg-card p-3 text-(--color-text)"
      onSubmit={(event) => {
        event.preventDefault();
        setFailed(false);
        if (!userId) return;
        void saveSheetMemo(userId, stop.orderId, draft).then((saved) => {
          if (saved) setDraft(null);
          else setFailed(true);
        });
      }}
    >
      <TextField
        label="메모"
        value={draft}
        maxLength={SHEET_MEMO_MAX_LENGTH}
        placeholder="예: 105동으로 바뀜"
        autoComplete="off"
        aria-describedby={hintId}
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
      <p id={hintId} role="status" className={text} style={{ ...muted, ...keepWords }}>
        {failed
          ? '메모를 저장하지 못했어요. 다시 눌러 주세요.'
          : '이 휴대폰에만 저장되고 사진이 올라가면 지워져요. 카카오맵은 주문에 적힌 주소로 열려요.'}
      </p>
      <div className="flex gap-2.5">
        <AppButton tone="default" className="flex-1" onClick={() => setDraft(null)}>
          취소
        </AppButton>
        <AppButton type="submit" className="flex-1">
          저장
        </AppButton>
      </div>
    </form>
  );
}

/** 이 집에 붙일 표시의 글. */
function markLines(stop: SheetStop, photos: readonly PendingPhotoSummary[]): string[] {
  const entry = photos.find((item) => item.orderId === stop.orderId);
  return sheetMarkLines(
    stop.marks,
    entry
      ? {
          at: entry.capturedAt || entry.createdAt,
          label: PENDING_PHOTO_BADGE_LABEL[pendingPhotoBadgeKind(entry, Date.now())],
        }
      : null,
  );
}

function MarkLines({ lines, style }: { lines: string[]; style?: CSSProperties }) {
  return lines.map((line) => (
    <p key={line} className={cn(text, 'tabular-nums')} style={{ ...keepWords, ...style }}>
      {line}
    </p>
  ));
}

/** 표시한 집: 사진을 찍은 집과 보류한 집. 주소를 계속 보이고, 보류한 집은 다시 연락할 수 있게 전화번호도 보인다. */
function MarkedStops({
  photographed,
  held,
  linesOf,
}: {
  photographed: SheetStop[];
  held: SheetStop[];
  linesOf: (stop: SheetStop) => string[];
}) {
  return (
    <section className={cn(card, 'flex flex-col gap-2 p-[18px]')} aria-label="표시한 집">
      <h2 className={cn(sectionTitle, 'tabular-nums')}>
        표시한 집 {photographed.length + held.length}곳
      </h2>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {[...photographed, ...held].map((stop) => {
          const { title, context } = addressHeadline(sheetAddressParts(stop));
          const dayLabel = formatDeliveryDayLabel(stop.deliveryDate, new Date());
          return (
            <li key={stop.orderId} data-testid={`sheet-marked-${stop.orderId}`} style={keepWords}>
              <p className={cn(text, 'font-bold tabular-nums')}>
                {title} · {stop.items.join(', ')}
              </p>
              {dayLabel && <p className={cn(text, 'font-bold tabular-nums')}>{dayLabel} 배송</p>}
              {context && (
                <p className={text} style={muted}>
                  {context}
                </p>
              )}
              <MarkLines lines={linesOf(stop)} style={muted} />
              {held.includes(stop) && (
                <p className={text} style={muted}>
                  {stop.buyerName ?? '–'}
                  <PhoneLink phone={stop.contact?.buyerPhone} />
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
