'use client';

import { useEffect, useState } from 'react';
import { formatTimeLeft, timeLeftTickDelay } from '@/lib/round-countdown';
import type { RoundDeadline } from '@/lib/round-deadline';

// 마감 띠(ui-redesign-plan.md §3.1): 왼쪽에 무엇이 언제인지, 오른쪽에 남은 시간. 문구는 lib/round-deadline이 정한다.
// 서버 렌더와 첫 화면이 어긋나지 않게 남은 시간은 마운트 뒤에만 센다.
export default function DeadlineStrip({ deadline }: { deadline: RoundDeadline }) {
  const { label, countdownAt, detail, note, closed } = deadline;
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!countdownAt) return;
    const targetMs = Date.parse(countdownAt);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      const delay = timeLeftTickDelay(targetMs - current);
      if (delay !== null) timer = setTimeout(tick, delay);
    };
    tick();
    return () => clearTimeout(timer);
  }, [countdownAt]);

  const timeLeft =
    countdownAt && now !== null ? formatTimeLeft(Date.parse(countdownAt) - now) : null;

  return (
    <div
      className="flex min-h-[52px] flex-row flex-wrap items-center justify-between gap-x-2 px-4 py-3.5 leading-[1.5]"
      style={{
        // 마감 뒤에는 주문할 수 없으므로 초록 대신 보조 면으로 가라앉힌다.
        background: closed ? 'var(--secondary)' : 'var(--color-deadline)',
        borderRadius: 'var(--radius)',
        color: closed ? 'var(--color-text)' : 'var(--color-deadline-on)',
        // 숫자가 바뀌어도 폭이 흔들리지 않게 자리를 맞춘다.
        fontVariantNumeric: 'tabular-nums',
        fontWeight: 'var(--fw-bold)',
      }}
    >
      {/* 장바구니처럼 마감과 도착을 두 줄로 쓰는 문구는 줄바꿈(\n)을 그대로 보인다. */}
      <span className="whitespace-pre-line">{label}</span>
      {countdownAt && (
        // 마운트 전에도 한 줄 자리를 잡아 둔다.
        <span className="ml-auto text-end">{timeLeft ?? '\u00a0'}</span>
      )}
      {detail && <span className="ml-auto text-end">{detail}</span>}
      {note && <span className="basis-full text-sm font-normal">{note}</span>}
    </div>
  );
}
