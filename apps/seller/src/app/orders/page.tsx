'use client';

import type { SaleType } from '@greenhub/shared';
import { ListFilter, RefreshCcw, Search } from 'lucide-react';
import { useSession } from 'next-auth/react';
import {
  type ComponentProps,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StartChecklistCard } from '@/app/_components/StartChecklistCard';
import { useFirebaseReady } from '@/app/providers';
import { notify } from '@/components/AppToaster';
import { Button } from '@/components/Button';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { PillTabs } from '@/components/PillTabs';
import { RoundDeadlineStrip } from '@/components/RoundDeadlineStrip';
import { EmptyState, ErrorState, isUnread, LoadingState } from '@/components/StateViews';
import { useGroupConfigs } from '@/hooks/useGroupConfigs';
import { useIsWide } from '@/hooks/useIsWide';
import { useOrderArchive } from '@/hooks/useOrderArchive';
import { useOrderPhoneSearch } from '@/hooks/useOrderPhoneSearch';
import {
  ACTIVE_SELLER_ORDERS_QUERY,
  SELLER_ORDERS_POLL_INTERVAL_MS,
  useOrders,
} from '@/hooks/useOrders';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { useStartChecklist } from '@/hooks/useStartChecklist';
import { useStoreSalesMode } from '@/hooks/useStoreSalesMode';
import { pickDeadlineRound } from '@/lib/round-deadline';
import { showsGroupBuyChoice } from '@/lib/sales-mode';
import { OrderSearchInput } from './_components/OrderSearchInput';
import { ActiveFilters, OrdersFilterPanel } from './_components/OrdersFilterPanel';
import { OrdersTable } from './_components/OrdersTable';
import { SaleTypeToggle } from './_components/SaleTypeToggle';
import {
  DATE_PRESETS,
  type DateRangePreset,
  DEFAULT_DATE_PRESET,
  getGroupHeaderMeta,
  isArchiveTab,
  LIST_TABS,
  type OrderGroup,
  tabOfScope,
} from './_constants';
import { isOrderSearch, phoneSearchDigits } from './order-search';
import { buildOrdersRoundFilterUrl, readOrdersDeepLink } from './orders-deep-link';
import {
  currentStatusOption,
  type OrdersStatusFilter,
  STATUS_FILTER_OPTIONS,
  tabStatusFilter,
} from './orders-filters';
import {
  buildOrdersScopedViewModel,
  deriveOrdersFetchInput,
  filterOrdersByRound,
  groupOrdersByTab,
  mergeActiveAndArchivedOrders,
  splitProblemOrders,
} from './orders-view-model';

const CONTAINER = 'mx-auto max-w-[1140px] px-3.5';
const FILTER_PANEL_ID = 'orders-filter-panel';

function IconButton({ className = '', ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 min-w-11 cursor-pointer appearance-none items-center justify-center gap-1.5 rounded-[14px] border-0 bg-transparent px-2.5 text-base font-bold text-foreground outline-none hover:bg-card focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-60 aria-expanded:bg-card ${className}`}
      {...props}
    />
  );
}

export default function OrdersPage() {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const firebaseReady = useFirebaseReady();
  const wide = useIsWide();
  const saleRounds = useSaleRounds();
  const { rounds } = saleRounds;
  // 새 가게 시작 체크리스트(상품·회차·정산 계좌). 회차 목록은 위 조회 결과를 나눠 쓴다.
  const startChecklist = useStartChecklist(storeId, session?.user.accessToken, saleRounds);
  const deadlineRound = useMemo(() => pickDeadlineRound(rounds), [rounds]);
  const [saleType, setSaleType] = useState<SaleType>('normal');
  const salesMode = useStoreSalesMode(storeId, session?.user.accessToken);
  const [statusFilter, setStatusFilter] = useState<OrdersStatusFilter>(() =>
    tabStatusFilter('TODO'),
  );
  const { scope, heldOnly, subFilter } = statusFilter;
  const activeTab = tabOfScope(scope);
  const [datePreset, setDatePreset] = useState<DateRangePreset>(DEFAULT_DATE_PRESET);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // 입력창은 글자마다 바로 바뀌고, 목록 다시 계산·카드 렌더는 입력이 멈출 때 따라온다.
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [roundFilter, setRoundFilter] = useState<string | null>(null);
  // 모든 기간의 주문을 통째로 받지 않는다. 회차 필터가 있으면 그 회차 주문 전부(완료·취소 포함)를,
  // 없으면 진행 중 주문 전부를 받고, 끝난 주문(완료·취소)은 그 탭을 처음 열 때부터 50건씩 받는다.
  // 화면을 열어 둔 동안 일정 간격으로 다시 읽고, 새로 생긴 처리 필요 주문을 잠깐 알린다(소리·브라우저 알림 없음).
  const notifyNewActionRequired = useCallback((count: number) => {
    notify({
      title: '새 주문',
      message: `새로 처리할 주문 ${count.toLocaleString()}건이 들어왔어요.`,
    });
  }, []);
  const base = useOrders(
    storeId,
    roundFilter ? { roundId: roundFilter } : ACTIVE_SELLER_ORDERS_QUERY,
    {
      pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS,
      onNewActionRequiredOrders: notifyNewActionRequired,
    },
  );
  const searching = isOrderSearch(deferredSearchQuery);
  // 검색은 모든 탭에서 찾으므로 끝난 주문도 받는다. 회차 필터가 있으면 이미 그 회차 주문을 다 받았다.
  const archiveView = !roundFilter && (isArchiveTab(scope) || searching);
  const archive = useOrderArchive(storeId, archiveView);
  const { loading, refreshing, error } = base;
  // 한 번도 읽지 못했으면 0건이 아니라 모르는 것이라 건수를 쓰지 않는다.
  const unread = isUnread(error, base.hasLoaded);
  const phoneSearch = useOrderPhoneSearch(storeId, phoneSearchDigits(searchQuery));
  const { phoneMatchIds, phoneOrders } = phoneSearch;
  const orders = useMemo(() => {
    const known = roundFilter
      ? base.orders
      : mergeActiveAndArchivedOrders(base.orders, archive.orders);
    // 전화 검색은 서버가 모든 주문에서 찾아 준다. 아직 받지 않은 끝난 주문도 결과에 넣는다.
    return phoneOrders ? mergeActiveAndArchivedOrders(known, phoneOrders) : known;
  }, [roundFilter, base.orders, archive.orders, phoneOrders]);
  // 끝난 주문을 아직 다 받지 않았으면 끝난 주문 건수를 확정하지 않는다(받은 것만 세면 실제보다 적다).
  const archiveCountsIncomplete = !roundFilter && (!archive.loaded || archive.hasMore);
  // 끝난 주문의 첫 페이지를 받기 전에는 빈 목록 대신 불러오는 중으로 보인다.
  const archivePending = archiveView && !archive.loaded && !archive.error;
  const refresh = () => {
    base.refresh();
    if (!roundFilter && archive.loaded) archive.refresh();
  };
  const roundFilterName = roundFilter
    ? (rounds.find((round) => round.id === roundFilter)?.name ?? '선택한 회차')
    : null;

  useEffect(() => {
    const deepLink = readOrdersDeepLink(window.location.search);
    if (deepLink.tab) {
      setStatusFilter({ scope: deepLink.tab, heldOnly: deepLink.heldOnly, subFilter: 'ALL' });
    }
    if (deepLink.roundId) setRoundFilter(deepLink.roundId);
  }, []);

  // 회차 선택·조건 끄기가 회차 필터와 주소(`?round=`)를 함께 바꾼다.
  const changeRoundFilter = (roundId: string | null) => {
    setRoundFilter(roundId);
    window.history.replaceState(
      null,
      '',
      buildOrdersRoundFilterUrl(window.location.pathname, roundId),
    );
  };

  // 회차 필터(`?round=`)가 있으면 그 회차 주문만 이후 단계로 보낸다(건수·목록 모두 같은 범위).
  const roundScopedOrders = useMemo(
    () => filterOrdersByRound(orders, roundFilter),
    [orders, roundFilter],
  );

  // PHASE_1_INPUT_DERIVATION → fetch boundary → PHASE_2_VIEW_MODEL.
  // useGroupConfigs가 productIds fetch를 필요로 하므로 단일 호출로 합칠 수 없고,
  // 두 순수 경계를 같은 saleTypeOrders 참조로 연결해 scope 중복을 제거한다.
  // 건수(counts)와 목록(filtered)은 PHASE_2 안에서 동일 참조로 파생된다.
  const fetchInput = useMemo(
    () => deriveOrdersFetchInput(roundScopedOrders, saleType, scope),
    [roundScopedOrders, saleType, scope],
  );
  const groupConfigs = useGroupConfigs(
    fetchInput.groupProductIds,
    saleType === 'group' && firebaseReady,
  );
  const groupConfigMap = groupConfigs.map;
  const view = useMemo(
    () =>
      buildOrdersScopedViewModel({
        saleTypeOrders: fetchInput.saleTypeOrders,
        saleType,
        activeTab: scope,
        subFilter,
        heldOnly,
        datePreset,
        customFrom,
        customTo,
        groupConfigMap,
        search: { query: deferredSearchQuery, phoneMatchIds },
      }),
    [
      fetchInput,
      saleType,
      scope,
      subFilter,
      heldOnly,
      datePreset,
      customFrom,
      customTo,
      groupConfigMap,
      deferredSearchQuery,
      phoneMatchIds,
    ],
  );
  const { priorityCounts, scopedGroupCounts, customInvalid, filteredOrders, groupedOrders } = view;

  // 문제가 있는 주문이 맨 위다. 보류만 볼 때는 이미 모두 문제라 날짜 묶음을 그대로 둔다.
  const sections = useMemo(() => {
    if (searching) {
      return groupOrdersByTab(filteredOrders).map(({ tab, label, orders: found }) => ({
        key: tab,
        label: (
          <span>
            {label} · {found.length}건
          </span>
        ),
        rows: found,
      }));
    }
    const { problems, groups } = heldOnly
      ? { problems: [], groups: groupedOrders }
      : splitProblemOrders(groupedOrders);
    const archived = isArchiveTab(scope);
    return [
      ...(problems.length > 0
        ? [
            {
              key: 'problem',
              label: (
                <span className="text-(--color-danger)">해결할 주문 · {problems.length}건</span>
              ),
              rows: problems,
            },
          ]
        : []),
      ...groups.map((group) => {
        const meta = getGroupHeaderMeta(group.dateKey, archived);
        return {
          key: group.dateKey,
          label: (
            <span className={meta.urgency === 'normal' ? undefined : 'text-(--color-danger)'}>
              {meta.label} · {group.orders.length}건
            </span>
          ),
          rows: group.orders,
        };
      }),
    ];
  }, [groupedOrders, heldOnly, scope, searching, filteredOrders]);

  const resetDate = () => {
    setDatePreset(DEFAULT_DATE_PRESET);
    setCustomFrom('');
    setCustomTo('');
  };

  const handleSaleTypeChange = (next: SaleType) => {
    setSaleType(next);
    if (heldOnly) setStatusFilter(tabStatusFilter('TODO'));
    resetDate();
    setSearchQuery('');
  };

  const groupCount = (group: OrderGroup) =>
    unread || (archiveCountsIncomplete && isArchiveTab(group))
      ? undefined
      : scopedGroupCounts[group];
  const statusOption = currentStatusOption(activeTab, statusFilter);
  // 검색 중에는 탭·상태·날짜 조건을 쓰지 않으므로 켜진 조건으로도 보이지 않는다.
  const activeFilters = [
    ...(!searching && statusOption.key !== 'ALL'
      ? [
          {
            key: 'status',
            label: `${statusOption.label}만`,
            onClear: () => setStatusFilter(tabStatusFilter(activeTab)),
          },
        ]
      : []),
    ...(roundFilterName
      ? [{ key: 'round', label: roundFilterName, onClear: () => changeRoundFilter(null) }]
      : []),
    ...(!searching && saleType === 'normal' && datePreset !== DEFAULT_DATE_PRESET
      ? [
          {
            key: 'date',
            label:
              datePreset === 'custom' && customFrom && customTo
                ? `${customFrom} ~ ${customTo}`
                : (DATE_PRESETS.find(({ key }) => key === datePreset)?.label ?? ''),
            onClear: resetDate,
          },
        ]
      : []),
  ];
  const listLoading = loading || (archivePending && (!searching || filteredOrders.length === 0));
  const busy = loading || refreshing;
  const blocked = saleType === 'group' && !firebaseReady;
  const failedEmpty = error !== null && orders.length === 0;

  const connectionStatus = (
    <ConnectionStatus loading={busy} error={error} firebaseReady={firebaseReady} source="api" />
  );
  const searchInput = (
    <OrderSearchInput
      inputRef={searchRef}
      value={searchQuery}
      onChange={setSearchQuery}
      phoneSearching={phoneSearch.searching}
      phoneSearchError={phoneSearch.error}
    />
  );
  const searchButton = (
    <IconButton
      aria-label="검색"
      aria-expanded={searchOpen || searching}
      onClick={() => {
        if (searchOpen || searching) {
          setSearchOpen(false);
          setSearchQuery('');
        } else {
          setSearchOpen(true);
          // 입력 칸이 그려진 다음 초점을 옮긴다.
          requestAnimationFrame(() => searchRef.current?.focus());
        }
      }}
    >
      <Search className="size-5" aria-hidden />
    </IconButton>
  );
  const filterButton = (
    <IconButton
      aria-expanded={filterOpen}
      aria-controls={FILTER_PANEL_ID}
      onClick={() => setFilterOpen((open) => !open)}
    >
      <ListFilter className="size-5" aria-hidden />
      <span className={wide ? undefined : 'sr-only'}>필터</span>
      {activeFilters.length > 0 && <span className="tabular-nums">{activeFilters.length}</span>}
    </IconButton>
  );

  return (
    <PageShell>
      <PageHeader
        title="주문 관리"
        containerSize="lg"
        right={
          <div className="flex shrink-0 items-center lg:gap-1">
            {wide && connectionStatus}
            <IconButton
              onClick={refresh}
              disabled={busy}
              aria-label="주문 목록 새로고침"
              aria-busy={busy}
            >
              <RefreshCcw
                className={`size-5 ${busy ? 'motion-safe:animate-spin' : ''}`}
                aria-hidden
              />
            </IconButton>
            {!wide && searchButton}
            {!wide && filterButton}
          </div>
        }
      />

      <div className={`${CONTAINER} flex flex-col gap-3 pt-1 pb-6`}>
        <RoundDeadlineStrip
          round={deadlineRound}
          showName
          rounded
          href={deadlineRound ? `/sale-rounds/${deadlineRound.id}` : undefined}
        />

        <StartChecklistCard checklist={startChecklist} />

        {/* 판매 유형 토글 — 일반/공구 1차 분기. 공동구매가 없는 회차 판매 가게에는 숨긴다. */}
        {showsGroupBuyChoice(salesMode, saleType) && (
          <SaleTypeToggle value={saleType} onChange={handleSaleTypeChange} />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <PillTabs
            ariaLabel="주문 상태"
            tabs={LIST_TABS.map(({ key, label, groups }) => {
              const counts = groups.map(groupCount);
              return {
                key,
                label,
                count: counts.includes(undefined)
                  ? undefined
                  : counts.reduce<number>((sum, count) => sum + (count ?? 0), 0),
              };
            })}
            value={searching ? null : activeTab}
            onChange={(tab) => {
              setStatusFilter(tabStatusFilter(tab));
              // 검색 결과에서 탭을 누르면 그 탭 전체로 돌아간다.
              setSearchQuery('');
              setSearchOpen(false);
            }}
          />
          {wide && (
            <div className="ml-auto flex items-start gap-2">
              <div className="w-[320px]">{searchInput}</div>
              {filterButton}
            </div>
          )}
        </div>

        {!wide && (
          <>
            {(searchOpen || searching) && searchInput}
            <div className="-my-1 flex justify-end">{connectionStatus}</div>
          </>
        )}

        {filterOpen && (
          <OrdersFilterPanel
            id={FILTER_PANEL_ID}
            statusOptions={STATUS_FILTER_OPTIONS[activeTab].map((option) => ({
              ...option,
              count:
                option.key === 'HELD'
                  ? unread
                    ? undefined
                    : priorityCounts.deliveryHeld
                  : option.group && groupCount(option.group),
            }))}
            statusKey={statusOption.key}
            onStatusChange={(key) => {
              const next = STATUS_FILTER_OPTIONS[activeTab].find((option) => option.key === key);
              if (next) setStatusFilter(next.filter);
            }}
            date={
              saleType === 'normal'
                ? {
                    label: isArchiveTab(scope) ? '주문한 날' : '배송일',
                    preset: datePreset,
                    from: customFrom,
                    to: customTo,
                    invalid: customInvalid,
                    onPreset: setDatePreset,
                    onFrom: setCustomFrom,
                    onTo: setCustomTo,
                  }
                : null
            }
            rounds={rounds}
            roundId={roundFilter}
            onRoundChange={changeRoundFilter}
          />
        )}

        <ActiveFilters filters={activeFilters} />

        {(listLoading || blocked) && <LoadingState />}

        {archiveView && archive.error && (
          <ErrorState
            text={
              archive.loaded
                ? '끝난 주문을 더 불러오지 못했습니다.'
                : searching
                  ? '끝난 주문에서는 찾지 못했어요. 할 일과 배송 중 주문에서만 찾은 결과예요.'
                  : '끝난 주문을 불러오지 못했습니다.'
            }
            onRetry={archive.loaded ? archive.loadMore : archive.refresh}
          />
        )}

        {!loading && error && (
          <ErrorState
            text={failedEmpty ? error : '최신 주문을 불러오지 못했습니다. 이전 목록을 표시합니다.'}
            onRetry={refresh}
            retrying={refreshing}
          />
        )}

        {/* 공구 배송일 auxiliary metadata — core 주문 목록과 분리.
            실패해도 주문 목록을 숨기거나 정상 empty로 속이지 않고,
            조건을 보존한 채 작은 안내와 다시 시도만 노출한다. */}
        {!loading && firebaseReady && saleType === 'group' && groupConfigs.error && (
          <ErrorState
            text={
              groupConfigs.isStale
                ? '공구 배송일 정보를 새로 불러오지 못했습니다. 이전 정보를 표시합니다.'
                : '공구 배송일 정보를 불러오지 못했습니다. 주문 목록은 그대로 표시됩니다.'
            }
            onRetry={groupConfigs.retry}
          />
        )}

        {!loading &&
          firebaseReady &&
          saleType === 'group' &&
          !groupConfigs.error &&
          groupConfigs.loading && (
            <p aria-live="polite" className="m-0 text-sm text-muted-foreground">
              공구 배송일 정보를 불러오는 중입니다…
            </p>
          )}

        {!listLoading &&
          !blocked &&
          !failedEmpty &&
          !(archiveView && archive.error && !archive.loaded) &&
          !(searching && phoneSearch.searching) &&
          filteredOrders.length === 0 && (
            <EmptyState
              text={searching ? '검색어와 맞는 주문이 없습니다' : '현재 해당 주문이 없습니다'}
              action={
                activeFilters.length > 0 || searching ? (
                  <Button
                    variant="outline-gray"
                    className="h-11"
                    onClick={() => {
                      setStatusFilter(tabStatusFilter(activeTab));
                      resetDate();
                      setSearchQuery('');
                      if (roundFilter) changeRoundFilter(null);
                    }}
                  >
                    조건 모두 끄기
                  </Button>
                ) : undefined
              }
            />
          )}

        {!listLoading && !blocked && !failedEmpty && sections.length > 0 && (
          <div className="lg:rounded-card lg:bg-card lg:px-3 lg:pt-1.5 lg:pb-3">
            <OrdersTable groups={sections} caption="주문 목록" />
          </div>
        )}

        {searching && archivePending && !listLoading && (
          <p aria-live="polite" className="m-0 px-1 text-sm text-muted-foreground">
            끝난 주문에서도 찾는 중이에요…
          </p>
        )}
        {searching && archiveView && archive.loaded && archive.hasMore && (
          <p className="m-0 px-1 text-center text-sm break-keep text-muted-foreground">
            끝난 주문은 최근 {archive.orders.length.toLocaleString()}건에서만 찾았어요. 더 오래된
            주문은 아래 버튼을 눌러 이어서 찾아 주세요.
          </p>
        )}
        {archiveView && archive.loaded && archive.hasMore && (
          <Button
            variant="outline-gray"
            className="h-11 self-center"
            onClick={archive.loadMore}
            disabled={archive.loading}
            aria-busy={archive.loading}
          >
            {archive.loading
              ? '불러오는 중...'
              : searching
                ? '더 오래된 주문에서 찾기'
                : '지난 주문 더 보기'}
          </Button>
        )}
      </div>
    </PageShell>
  );
}
