'use client';

import { todayKST } from '@greenhub/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { notify } from '@/components/AppToaster';
import { FIELD_INPUT, HINT, SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';
import { Button } from '../../../components/Button';
import { currentMonthKST } from './_lib';

const MONTH_BUTTON = 'size-11 rounded-[14px] px-0';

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
      <PageHeader title="배송 슬롯 설정" onBack={() => router.back()} containerSize="lg" />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <p className={`${HINT} mb-3 px-1`}>
          날짜를 탭하면 해당 날짜의 최대 배송 슬롯(총 수량)을 설정할 수 있습니다.
        </p>

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-5">
          <WorkCard>
            <div className="mb-3 flex items-center justify-between gap-4">
              <Button
                variant="ghost"
                className={MONTH_BUTTON}
                aria-label="이전 달"
                onClick={prevMonth}
              >
                <ChevronLeft className="size-5" aria-hidden />
              </Button>
              <h2 className="m-0 text-[17px] font-bold tabular-nums">{monthLabel}</h2>
              <Button
                variant="ghost"
                className={MONTH_BUTTON}
                aria-label="다음 달"
                onClick={nextMonth}
              >
                <ChevronRight className="size-5" aria-hidden />
              </Button>
            </div>

            <div className="-mx-2 mb-1 grid grid-cols-7">
              {['일', '월', '화', '수', '목', '금', '토'].map((d) => (
                <p key={d} className="m-0 py-1 text-center text-xs font-bold text-muted-foreground">
                  {d}
                </p>
              ))}
            </div>

            {loadFailed ? (
              <ErrorState
                text="배송 슬롯을 불러오지 못했어요"
                onRetry={() => setLoadFailed(false)}
                retryLabel="다시 불러오기"
              />
            ) : !caps ? (
              <LoadingState />
            ) : (
              calendar.map((week, wi) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 캘린더 주 인덱스 — 5~6주 고정, reorder 없음
                <div key={wi} className="-mx-2 grid grid-cols-7">
                  {week.map((date, di) => {
                    // biome-ignore lint/suspicious/noArrayIndexKey: 캘린더 빈칸(요일 시프트) — 위치 고정 키
                    if (!date) return <div key={di} />;
                    const cap = caps[date];
                    const isToday = date === todayStr;
                    const isPast = date < todayStr;
                    const used = cap?.usedSlots ?? 0;
                    return (
                      <button
                        type="button"
                        key={date}
                        onClick={() => !isPast && startEdit(date)}
                        disabled={isPast}
                        className={`flex min-h-[60px] cursor-pointer appearance-none flex-col items-center rounded-[14px] border-0 px-0 py-1.5 tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-45 ${
                          editing === date
                            ? 'bg-(--tab-on) text-(--tab-on-text)'
                            : isToday
                              ? 'bg-(--nav-on) text-(--nav-on-text)'
                              : 'bg-transparent text-foreground enabled:hover:bg-(--color-surface-muted)'
                        }`}
                      >
                        <span className="text-xs">{parseInt(date.split('-')[2], 10)}</span>
                        <span className={cap ? 'text-base font-bold' : 'text-base opacity-70'}>
                          {cap ? cap.totalCap : '—'}
                        </span>
                        {used > 0 && <span className="text-xs">{used}↑</span>}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </WorkCard>

          {/* 편집 패널 */}
          {editing && (
            <WorkCard title={`${editing} 슬롯 설정`}>
              {/* 칸과 "개"를 한 줄에 둔다(칸이 카드 밖으로 넘치지 않게 minWidth 0). */}
              <div className="mt-3 flex items-center gap-3">
                <input
                  type="number"
                  min="0"
                  aria-label="최대 배송 슬롯"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  className={`${FIELD_INPUT} min-w-0 flex-1 border border-solid border-input bg-background text-right text-foreground tabular-nums`}
                />
                <span className="text-sm text-muted-foreground">개</span>
              </div>
              <p className={`${HINT} mt-1.5`}>0 = 해당일 배송 불가</p>
              <div className="mt-4 flex gap-2.5">
                <Button
                  onClick={() => setEditing(null)}
                  className={`${SUB_BUTTON} flex-1`}
                  variant="outline-gray"
                >
                  취소
                </Button>
                <Button
                  onClick={() => saveCap(editing)}
                  disabled={saving}
                  className={`${SUB_BUTTON} flex-1`}
                >
                  {saving ? '저장 중...' : '저장'}
                </Button>
              </div>
            </WorkCard>
          )}
        </div>
      </div>
    </PageShell>
  );
}
