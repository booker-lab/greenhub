'use client';

import { todayKST } from '@greenhub/shared';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { notify } from '@/components/AppToaster';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ReadFailedState } from '@/components/StateViews';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';
import { Button } from '../../../components/Button';
import { currentMonthKST } from './_lib';

// ① 외형 유지(UI 교체 P2b): Mantine Text(p, 여백 0)·Paper(그림자는 ② D2로 걷음)·UnstyledButton·SimpleGrid(7칸, 간격 16) 값.
const TEXT = 'm-0 p-0 text-base';
const PAPER = 'block rounded-[16px] bg-card';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';
// 날짜 칸이 열 폭을 다 써서 누르는 폭이 44px 이상이 되게 칸 사이 틈을 두지 않는다.
const GRID7 = 'grid grid-cols-7';
const BACK_ICON = (d: string) => (
  <svg
    className="size-5"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden="true"
    focusable="false"
  >
    <path d={d} />
  </svg>
);

interface DailyCap {
  date: string;
  totalCap: number;
  usedSlots?: number;
}

function buildCalendar(year: number, month: number): (string | null)[][] {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const weeks: (string | null)[][] = [];
  let week: (string | null)[] = Array(firstDay).fill(null);

  for (let d = 1; d <= daysInMonth; d++) {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    week.push(`${year}-${mm}-${dd}`);
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  if (week.length > 0) {
    while (week.length < 7) week.push(null);
    weeks.push(week);
  }
  return weeks;
}

export default function DailyCapsPage() {
  const { data: session } = useSession();
  const router = useRouter();

  // 처음 달은 오늘 칸(todayKST)과 같은 KST 기준이다(서버 UTC 지역 시간으로 정하면 매월 1일 00~09시에 hydration 오류).
  const [initialMonth] = useState(currentMonthKST);
  const [year, setYear] = useState(initialMonth.year);
  const [month, setMonth] = useState(initialMonth.month);

  // 보고 있는 달의 슬롯. 아직 읽지 못했으면 null이고, 그동안은 날짜를 고를 수 없다.
  const [caps, setCaps] = useState<Record<string, DailyCap> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [saving, setSaving] = useState(false);

  const storeId = session?.user.storeId;
  const token = session?.user.accessToken;
  const { tokenRef, hasToken } = useTokenRef(token);

  useEffect(() => {
    if (!storeId || !hasToken || loadFailed) return;
    // 달을 빨리 넘기면 늦게 온 앞 달의 응답은 버린다.
    let current = true;
    setCaps(null);
    // 화면에 없는 날짜를 저장하지 않게 고치던 날짜를 닫는다.
    setEditing(null);
    const mm = String(month + 1).padStart(2, '0');
    const from = `${year}-${mm}-01`;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const to = `${year}-${mm}-${String(daysInMonth).padStart(2, '0')}`;
    apiJson<{ caps: DailyCap[] }>(
      `/stores/${storeId}/daily-caps?from=${from}&to=${to}`,
      tokenRef.current,
    )
      .then((data) => {
        if (current) setCaps(Object.fromEntries(data.caps.map((cap) => [cap.date, cap])));
      })
      .catch(() => {
        if (current) setLoadFailed(true);
      });
    return () => {
      current = false;
    };
  }, [storeId, hasToken, tokenRef, year, month, loadFailed]);

  function prevMonth() {
    setLoadFailed(false);
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else setMonth((m) => m - 1);
  }
  function nextMonth() {
    setLoadFailed(false);
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else setMonth((m) => m + 1);
  }

  function startEdit(date: string) {
    setEditing(date);
    setEditValue(String(caps?.[date]?.totalCap ?? 0));
  }

  async function saveCap(date: string) {
    if (!storeId || !token) return;
    const totalCap = parseInt(editValue, 10);
    if (Number.isNaN(totalCap) || totalCap < 0) return;
    setSaving(true);
    try {
      await apiJson(`/stores/${storeId}/daily-caps/${date}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ totalCap }),
      });
      setCaps((prev) => prev && { ...prev, [date]: { ...prev[date], date, totalCap } });
      setEditing((current) => (current === date ? null : current));
    } catch (e) {
      notify({
        color: 'red',
        title: '설정 저장 실패',
        message: e instanceof ApiError ? e.message : '일일 캡 저장에 실패했습니다',
      });
    } finally {
      setSaving(false);
    }
  }

  const calendar = buildCalendar(year, month);
  const todayStr = todayKST();
  const monthLabel = new Date(year, month).toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
  });

  return (
    <PageShell>
      {/* 머리는 다른 화면과 같은 부품을 쓴다. 뒤로는 이전 화면이다. */}
      <PageHeader title="배송 슬롯 설정" onBack={() => router.back()} containerSize="xs" />
      <div className="mx-auto max-w-[540px] px-4 pt-4 pb-8">
        <p
          className={`${TEXT} mb-4 break-keep`}
          style={{
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-text-secondary)',
            lineHeight: 1.6,
          }}
        >
          날짜를 탭하면 해당 날짜의 최대 배송 슬롯(총 수량)을 설정할 수 있습니다.
        </p>

        {/* 월 이동 */}
        <div className={`${PAPER} mb-4 p-4`}>
          <div className="mb-4 flex flex-row flex-wrap items-center justify-between gap-4">
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-11"
              aria-label="이전 달"
              onClick={prevMonth}
            >
              {BACK_ICON('M15 18l-6-6 6-6')}
            </Button>
            <p className={TEXT} style={{ fontWeight: 'var(--fw-bold)' }}>
              {monthLabel}
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-11"
              aria-label="다음 달"
              onClick={nextMonth}
            >
              {BACK_ICON('M9 18l6-6-6-6')}
            </Button>
          </div>

          {/* 요일 헤더 */}
          <div className={`${GRID7} mb-1`}>
            {['일', '월', '화', '수', '목', '금', '토'].map((d) => (
              <p
                key={d}
                className={`${TEXT} py-1 text-center`}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                {d}
              </p>
            ))}
          </div>

          {/* 날짜 그리드 */}
          {loadFailed ? (
            <ReadFailedState
              text="배송 슬롯을 불러오지 못했어요"
              onRetry={() => setLoadFailed(false)}
              retryLabel="다시 불러오기"
            />
          ) : !caps ? (
            <div className="py-8" style={{ textAlign: 'center' }}>
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                불러오는 중...
              </p>
            </div>
          ) : (
            calendar.map((week, wi) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 캘린더 주 인덱스 — 5~6주 고정, reorder 없음
              <div key={wi} className={GRID7}>
                {week.map((date, di) => {
                  // biome-ignore lint/suspicious/noArrayIndexKey: 캘린더 빈칸(요일 시프트) — 위치 고정 키
                  if (!date) return <div key={di} />;
                  const cap = caps[date];
                  const isToday = date === todayStr;
                  const isPast = date < todayStr;
                  return (
                    <button
                      type="button"
                      key={date}
                      className={UNSTYLED_BUTTON}
                      onClick={() => !isPast && startEdit(date)}
                      disabled={isPast}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        padding: '6px 0',
                        borderRadius: 12,
                        opacity: isPast ? 0.4 : 1,
                        cursor: isPast ? 'not-allowed' : 'pointer',
                        backgroundColor: isToday ? 'var(--color-primary-surface)' : undefined,
                      }}
                    >
                      <p
                        className={TEXT}
                        style={{
                          fontSize: 'var(--font-size-sm)',
                          fontWeight: 'var(--fw-regular)',
                          color: isToday
                            ? 'var(--color-primary-dark)'
                            : 'var(--color-text-secondary)',
                        }}
                      >
                        {parseInt(date.split('-')[2], 10)}
                      </p>
                      <p
                        className={`${TEXT} mt-0.5`}
                        style={{
                          fontSize: 'var(--font-size-sm)',
                          fontWeight: cap ? 'var(--fw-bold)' : undefined,
                          color: cap
                            ? 'var(--color-status-info-text)'
                            : 'var(--color-text-secondary)',
                        }}
                      >
                        {cap ? cap.totalCap : '—'}
                      </p>
                      {cap && (cap.usedSlots ?? 0) > 0 && (
                        <p
                          className={TEXT}
                          style={{
                            fontSize: 'var(--font-size-xs)',
                            color: 'var(--color-text-secondary)',
                          }}
                        >
                          {cap.usedSlots}↑
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* 편집 패널 */}
        {editing && (
          <div className={`${PAPER} p-5`}>
            <p
              className={`${TEXT} mb-3`}
              style={{
                fontSize: 'var(--font-size-sm)',
                fontWeight: 'var(--fw-bold)',
                color: 'var(--color-text)',
              }}
            >
              {editing} 슬롯 설정
            </p>
            {/* 칸과 "개"를 한 줄에 둔다(칸이 카드 밖으로 넘치지 않게 minWidth 0). */}
            <div className="flex flex-row flex-nowrap items-center justify-start gap-3">
              <input
                type="number"
                min="0"
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: '12px 16px',
                  border: '1px solid var(--color-border)',
                  borderRadius: 12,
                  fontSize: 'var(--font-size-sm)',
                  textAlign: 'right',
                }}
              />
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                개
              </p>
            </div>
            <p
              className={`${TEXT} mt-1.5`}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
            >
              0 = 해당일 배송 불가
            </p>
            <div className="mt-4 flex flex-row flex-wrap items-center justify-start gap-2.5">
              <Button
                onClick={() => setEditing(null)}
                className="h-11 flex-1"
                variant="outline-gray"
              >
                취소
              </Button>
              <Button
                onClick={() => saveCap(editing)}
                disabled={saving}
                className="h-11 flex-1"
                style={{ backgroundColor: 'var(--primary)' }}
              >
                {saving ? '저장 중...' : '저장'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
}
