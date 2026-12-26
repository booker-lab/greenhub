'use client';

import { Input, InputSection } from '@greenhub/ui/components/input';
import type { AdminStore } from '@/hooks/useAdmin';
import { useIsWide } from '@/hooks/useIsWide';
import { Button } from '../../../../components/Button';
import { StatusChip } from '../../../../components/StatusChip';
import { ADMIN_TABLE_CARD, AdminCard } from '../../_components/AdminTable';
import {
  ADMIN_PHONE,
  ADMIN_SUB,
  AdminListNotice,
  AdminMissing,
  AdminRowMenu,
  type AdminRowMenuItem,
  formatAdminDate,
} from '../../_components/adminList';
import {
  formatRate,
  formatStoreContact,
  nextSalesMode,
  readStoreSalesMode,
  SALES_MODE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  type StoreEmptyKind,
  type StoreSort,
  type StoreSortKey,
  salesModeActionLabel,
} from '../_lib';

// 열: 상호(아래 대표 · 연락처) → 상태 → 판매 방식 → 수수료율("5% 기본") → 등록일 → ⋮. 1024px 미만은 카드 목록이다.
// 회차 주문·지급 대기 열은 판매자별 데이터가 없어 두지 않는다(2026-11-01 "데이터가 없는 칸은 뺀다").

const HEAD = 'px-2 py-0 text-xs font-bold whitespace-nowrap text-muted-foreground';
const CELL = 'border-0 border-t border-solid border-(--color-border) px-2 py-1';

interface StoresTableProps {
  stores: AdminStore[];
  loading: boolean;
  emptyKind: StoreEmptyKind;
  sort: StoreSort;
  editId: string | null;
  rateInput: string;
  saving: boolean;
  onRateInput: (v: string) => void;
  onStartEdit: (store: AdminStore) => void;
  onCancelEdit: () => void;
  onSave: (storeId: string) => void;
  onArchive: (store: AdminStore) => void;
  onRestore: (store: AdminStore) => void;
  /** 판매 방식 전환 확인창을 연다(⋮ "회차 판매로 바꾸기…" / "예전 방식으로 바꾸기…"). */
  onChangeSalesMode: (store: AdminStore) => void;
  /** 그 가게의 정산 화면으로 간다(⋮ "정산 보기"). */
  onOpenSettlements: (store: AdminStore) => void;
  onResetFilters: () => void;
  onSortChange: (sort: StoreSort) => void;
}

const RATE_MAX = 100;
const RATE_STEP = 0.5;

/** 숫자·소수점 둘째 자리까지, 100 넘는 값은 받지 않는다. */
function acceptRateInput(raw: string): string | null {
  if (!/^\d*(\.\d{0,2})?$/.test(raw)) return null;
  if (raw !== '' && raw !== '.' && Number(raw) > RATE_MAX) return null;
  return raw;
}

/** 방향키 위·아래로 0.5씩 바꾼다. */
function stepRate(current: string, direction: 1 | -1): string {
  const base = Number(current);
  const next = (Number.isFinite(base) ? base : 0) + direction * RATE_STEP;
  return String(Math.min(RATE_MAX, Math.max(0, Math.round(next * 100) / 100)));
}

function storeName(store: AdminStore): string {
  return store.name?.trim() || '이름 없는 가게';
}

interface SortHeaderProps {
  label: string;
  sortKey: StoreSortKey;
  sort: StoreSort;
  onSortChange: (sort: StoreSort) => void;
}

// 머리글 정렬 — 누르는 높이 44px, 정렬 중인 열만 화살표를 본문 색으로.
function SortHeader({ label, sortKey, sort, onSortChange }: SortHeaderProps) {
  const active = sort.key === sortKey;
  const direction = active && sort.direction === 'asc' ? 'desc' : 'asc';
  const indicator = active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕';
  return (
    <button
      type="button"
      onClick={() => onSortChange({ key: sortKey, direction })}
      aria-label={`${label} ${direction === 'asc' ? '오름차순' : '내림차순'} 정렬`}
      className="inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs font-bold text-inherit outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    >
      <span>{label}</span>
      <span className={active ? 'text-foreground' : undefined}>{indicator}</span>
    </button>
  );
}

// 대표자 · 연락처 — 연락처는 전화 걸기 링크. 낱말 덩어리마다 줄바꿈 금지.
function StoreContact({ store }: { store: AdminStore }) {
  const ceo = store.ceoName?.trim();
  const phone = store.phone?.trim();
  if (!ceo && !phone) return <>{formatStoreContact(store)}</>;
  return (
    <>
      {ceo && <span className="whitespace-nowrap">{ceo}</span>}
      {ceo && phone && ' · '}
      {phone && (
        <a href={`tel:${phone}`} className={ADMIN_PHONE}>
          {phone}
        </a>
      )}
    </>
  );
}

function StoreRate({ store }: { store: AdminStore }) {
  const { percent, isDefault } = formatRate(store.commissionRate);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {percent}
      {isDefault && <span className="text-muted-foreground"> 기본</span>}
    </span>
  );
}

function StoreJoined({ store }: { store: AdminStore }) {
  const date = formatAdminDate(store.createdAt);
  return date ? <span className="whitespace-nowrap tabular-nums">{date}</span> : <AdminMissing />;
}

export function StoresTable({
  stores,
  loading,
  emptyKind,
  sort,
  editId,
  rateInput,
  saving,
  onRateInput,
  onStartEdit,
  onCancelEdit,
  onSave,
  onArchive,
  onRestore,
  onChangeSalesMode,
  onOpenSettlements,
  onResetFilters,
  onSortChange,
}: StoresTableProps) {
  const wide = useIsWide();
  if (loading) return <AdminListNotice>불러오는 중...</AdminListNotice>;
  if (emptyKind !== 'has-data') {
    return (
      <AdminListNotice>
        {emptyKind === 'no-match' ? '조건에 맞는 판매자가 없습니다.' : '등록된 판매자가 없습니다.'}
        {emptyKind === 'no-match' && (
          <Button variant="plain" onClick={onResetFilters}>
            필터 초기화
          </Button>
        )}
      </AdminListNotice>
    );
  }

  // 수수료율 칸 — ⋮ "수수료 바꾸기…"를 고른 행만 입력칸으로 바뀐다(표·휴대폰 행 공용).
  const renderRate = (store: AdminStore) =>
    editId === store.id ? (
      <span className="flex flex-wrap items-center gap-2">
        {/* % 단위 입력(예: 5 = 5%). 저장할 때 0~1 값으로 바꾼다(_lib parseRate). */}
        <span className="relative w-[104px]">
          <Input
            inputMode="decimal"
            value={rateInput}
            // 메뉴에서 고른 뒤 바로 입력하도록 초점을 옮긴다.
            autoFocus
            onChange={(event) => {
              const accepted = acceptRateInput(event.currentTarget.value);
              if (accepted !== null) onRateInput(accepted);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onSave(store.id);
                return;
              }
              if (event.key === 'Escape') {
                onCancelEdit();
                return;
              }
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              onRateInput(stepRate(rateInput, event.key === 'ArrowUp' ? 1 : -1));
            }}
            placeholder="5"
            aria-label={`${storeName(store)} 수수료율(%)`}
            className="pe-7"
          />
          <InputSection side="right" className="w-7 text-muted-foreground">
            %
          </InputSection>
        </span>
        <Button onClick={() => onSave(store.id)} disabled={saving}>
          저장
        </Button>
        <Button onClick={onCancelEdit} variant="ghost">
          취소
        </Button>
      </span>
    ) : (
      <StoreRate store={store} />
    );

  const menuItems = (store: AdminStore): AdminRowMenuItem[] =>
    editId === store.id
      ? []
      : [
          { key: 'commission', label: '수수료 바꾸기…', onSelect: () => onStartEdit(store) },
          {
            key: 'sales-mode',
            label: `${salesModeActionLabel(nextSalesMode(readStoreSalesMode(store)))}…`,
            onSelect: () => onChangeSalesMode(store),
          },
          store.status === 'archived'
            ? { key: 'restore', label: '복구하기…', onSelect: () => onRestore(store) }
            : { key: 'archive', label: '정리하기…', onSelect: () => onArchive(store) },
          { key: 'settlements', label: '정산 보기', onSelect: () => onOpenSettlements(store) },
        ];
  const menuOf = (store: AdminStore) => (
    <AdminRowMenu label={`판매자 ${storeName(store)}`} items={menuItems(store)} />
  );
  const salesModeOf = (store: AdminStore) => (
    <span className="whitespace-nowrap">{SALES_MODE_LABEL[readStoreSalesMode(store)]}</span>
  );
  const statusOf = (store: AdminStore) => (
    <StatusChip tone={STATUS_TONE[store.status] ?? 'done'}>
      {STATUS_LABEL[store.status] ?? store.status}
    </StatusChip>
  );

  // 머리글에 정렬 버튼이 들어가 공통 DataTable(머리글은 글자만) 대신 같은 모양의 표를 직접 그린다.
  if (wide) {
    const sortHeader = (label: string, sortKey: StoreSortKey) => (
      <th
        scope="col"
        className={`${HEAD} text-left`}
        aria-sort={
          sort.key === sortKey ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined
        }
      >
        <SortHeader label={label} sortKey={sortKey} sort={sort} onSortChange={onSortChange} />
      </th>
    );
    return (
      <div className={ADMIN_TABLE_CARD}>
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">판매자 목록</caption>
          <thead>
            <tr>
              {sortHeader('상호', 'name')}
              {sortHeader('상태', 'status')}
              <th scope="col" className={`${HEAD} text-left`}>
                판매 방식
              </th>
              {sortHeader('수수료율', 'rate')}
              <th scope="col" className={`${HEAD} text-right`}>
                등록일
              </th>
              <th scope="col" className={`${HEAD} text-left`}>
                <span className="sr-only">동작</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {stores.map((store) => (
              <tr key={store.id} className="h-11">
                <td className={`${CELL} break-keep`}>
                  <p className="m-0 font-bold">{storeName(store)}</p>
                  <p className={ADMIN_SUB}>
                    <StoreContact store={store} />
                  </p>
                </td>
                <td className={CELL}>{statusOf(store)}</td>
                <td className={CELL}>{salesModeOf(store)}</td>
                <td className={CELL}>{renderRate(store)}</td>
                <td className={`${CELL} text-right text-muted-foreground`}>
                  <StoreJoined store={store} />
                </td>
                <td className={`${CELL} w-[60px]`}>
                  <span className="flex justify-end">{menuOf(store)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="판매자 목록">
      {stores.map((store) => (
        <li key={store.id} className="rounded-card bg-card p-[18px]">
          <AdminCard status={statusOf(store)} menu={menuOf(store)} title={storeName(store)}>
            <p className="m-0">
              <StoreContact store={store} />
            </p>
            <div className="flex flex-wrap items-center gap-x-1.5">
              수수료 <span className="text-foreground">{renderRate(store)}</span>
              {editId !== store.id && <>· {salesModeOf(store)}</>}
            </div>
            <p className="m-0">
              등록 <StoreJoined store={store} />
            </p>
          </AdminCard>
        </li>
      ))}
    </ul>
  );
}
