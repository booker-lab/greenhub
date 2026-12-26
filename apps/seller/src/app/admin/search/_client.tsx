'use client';

import { Input } from '@greenhub/ui/components/input';
import { useSession } from 'next-auth/react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { type AdminOrder, useAdminOrderSearch } from '@/hooks/useAdmin';
import {
  ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH,
  normalizeOrderSearchQuery,
} from '@/hooks/useAdmin.orderSearch.read';
import { LoadingButton } from '../../../components/Button';
import { AdminListError, AdminListNotice, AdminPageHeader } from '../_components/adminList';
import { useAdminWork } from '../_components/adminWorkContext';
import { OrdersTable } from '../orders/_components/OrdersTable';
import { useOrderRefunds } from '../orders/_components/useOrderRefunds';
import { describeSearchResult } from './_lib';

// 주문 찾기 — 이름·전화·주문번호를 한 칸에서 찾는다(work-app-convenience-plan.md §4 Q60).
// 검색어는 개인정보라 주소·저장소·콘솔에 남기지 않고, 이 화면을 떠나면 사라진다.
export default function AdminOrderSearchClient() {
  const { data: session } = useSession();
  const ownStoreId = session?.user.storeId ?? null;
  const work = useAdminWork();
  const { ready, result, loading, error, search, reload, forceRefund, postDeliveryRefund } =
    useAdminOrderSearch();
  const [input, setInput] = useState(work.orderSearch ?? '');
  const [tooShort, setTooShort] = useState(false);
  const inputId = useId();
  const hintId = useId();
  const { processingIds, openRefund, openDeliveredRefund, dialogs } = useOrderRefunds({
    forceRefund,
    postDeliveryRefund,
    onSettled: work.reload,
  });

  // 처리할 일에서 주문번호를 넘겨받아 열리면 바로 찾는다.
  const handedOver = useRef(work.orderSearch);
  useEffect(() => {
    if (!ready || !handedOver.current) return;
    const orderNumber = handedOver.current;
    handedOver.current = null;
    void search(orderNumber);
  }, [ready, search]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const query = normalizeOrderSearchQuery(input);
    setTooShort(query === null);
    if (query) void search(query);
  };

  const summary = result ? describeSearchResult(result) : null;
  // 판매자 주문 상세는 로그인한 계정에 연결된 가게의 주문만 열린다.
  const detailHref = (order: AdminOrder) =>
    ownStoreId !== null && order.storeId === ownStoreId
      ? `/orders/${encodeURIComponent(order.id)}`
      : null;

  return (
    <div>
      <AdminPageHeader
        title="주문 찾기"
        subline="주문자 이름, 전화번호, 주문번호 중 하나를 적습니다. 일부만 적어도 됩니다."
      />
      <form onSubmit={submit} className="mb-3 rounded-card bg-card p-[18px]">
        <label htmlFor={inputId} className="mb-1.5 block text-sm font-bold">
          이름 · 전화번호 · 주문번호
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setTooShort(false);
            }}
            maxLength={ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH}
            placeholder="예: 김그린, 5678, 000123"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            autoFocus
            aria-describedby={hintId}
            aria-invalid={tooShort || undefined}
            className="min-w-0 flex-1"
          />
          <LoadingButton measured type="submit" loading={loading} className="px-6">
            찾기
          </LoadingButton>
        </div>
        <p
          id={hintId}
          role={tooShort ? 'alert' : undefined}
          className={`m-0 mt-1.5 text-sm break-keep ${tooShort ? 'font-bold text-(--color-danger)' : 'text-muted-foreground'}`}
        >
          두 글자 이상 적어 주세요. 전화번호는 숫자 4자리부터 찾습니다.
        </p>
      </form>

      {error !== null && !loading && (
        <AdminListError title="주문을 검색하지 못했습니다." error={error} onRetry={reload} />
      )}
      {loading && !result && <AdminListNotice>찾는 중...</AdminListNotice>}
      {error === null && result && summary && (
        <>
          <div role="status" className="mb-3 px-1">
            <p className="m-0 text-base font-bold break-keep">{summary.headline}</p>
            {summary.notes.map((note) => (
              <p key={note} className="m-0 mt-0.5 text-sm break-keep text-muted-foreground">
                {note}
              </p>
            ))}
          </div>
          {result.orders.length > 0 && (
            <OrdersTable
              orders={result.orders}
              loading={false}
              error={null}
              processingIds={processingIds}
              onRefund={openRefund}
              onPostDeliveryRefund={openDeliveredRefund}
              onRetry={reload}
              detailHref={detailHref}
            />
          )}
        </>
      )}

      {dialogs}
    </div>
  );
}
