'use client';

import { Check, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { Button, ButtonLink } from '../../components/Button';
import { TodoButton, TodoCard, type TodoCardItem } from '../../components/TodoCard';
import {
  type PurchaseProgress,
  type PurchaseProgressLine,
  readBoughtInput,
} from '../../lib/purchase-progress';
import { MAX_BOUGHT } from '../../lib/round-work';
import { formatDayTime, formatWeekday, TODAY_STAGE_STEP, TODAY_STEPS } from '../../lib/today-stage';

const n = (value: number) => value.toLocaleString();

/** 초록 카드 안의 보조 버튼. 주요 버튼(연두)과 겨루지 않게 면을 옅게 둔다. */
const SOFT = 'rounded-[14px] bg-white/12 text-white hover:bg-white/20 focus-visible:outline-white';

/**
 * 한 품목에 산 개수를 적는 줄. 경매장에서 한 손으로 누르도록 버튼을 52px로 둔다.
 * 숫자는 칸을 떠나거나 Enter를 누를 때 적는다("12"를 치는 도중의 "1"로 남은 개수가 바뀌지 않게).
 */
function BoughtRow({
  line,
  onBought,
}: {
  line: PurchaseProgressLine;
  onBought: (count: number | null) => void;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  const bought = line.bought ?? 0;
  const enough = line.missing === 0;
  const commit = () => {
    if (typing === null) return;
    const next = readBoughtInput(typing);
    if (next !== undefined) onBought(next);
    setTyping(null);
  };

  return (
    <div className="flex items-center gap-2">
      <Button
        className={`size-13 shrink-0 p-0 ${SOFT}`}
        aria-label={`${line.productName} 하나 빼기`}
        onClick={() => onBought(Math.max(0, bought - 1))}
        disabled={bought === 0}
      >
        <Minus className="size-6" aria-hidden />
      </Button>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={`${line.productName} 산 개수`}
        className="h-13 w-16 min-w-0 shrink-0 appearance-none rounded-[14px] border-0 bg-white p-0 text-center text-[21px] font-bold text-[#14201a] tabular-nums outline-offset-2 placeholder:text-[#5f6f66] focus-visible:outline-2 focus-visible:outline-white"
        placeholder="0"
        value={typing ?? line.bought ?? ''}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setTyping(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <Button
        className={`size-13 shrink-0 p-0 ${SOFT}`}
        aria-label={`${line.productName} 하나 더하기`}
        onClick={() => onBought(Math.min(MAX_BOUGHT, bought + 1))}
      >
        <Plus className="size-6" aria-hidden />
      </Button>
      <Button
        className={`h-13 min-w-0 flex-1 px-2 ${SOFT}`}
        aria-label={`${line.productName} 다 샀어요`}
        aria-pressed={enough}
        // 더 산 개수를 줄이지 않는다.
        onClick={() => {
          if (!enough) onBought(line.needed);
        }}
      >
        {enough && <Check className="size-5" aria-hidden />}다 샀어요
      </Button>
    </div>
  );
}

const surplusText = (line: PurchaseProgressLine) =>
  line.surplus > 0 ? `${n(line.surplus)}개 남아요` : null;

/**
 * 마감한 회차의 꽃 사기와 포장(work-app-convenience-plan.md Q57·Q66).
 * 적기 전 → 산 꽃을 적는 중 → 다 샀으면 포장이 앞에 나온다. 적는 동안에는 다 사도 줄을 그대로 두어,
 * 이어 누르던 손가락 아래로 다른 버튼이 들어오지 않게 한다.
 */
export function PurchaseCard({
  auctionAt,
  deliveryStartAt,
  beforeAuction,
  progress,
  images,
  unsaved,
  failed,
  onRetry,
  onBought,
  packAction,
  otherAction,
  shortageHref,
}: {
  auctionAt: string;
  deliveryStartAt: string;
  beforeAuction: boolean;
  /** 품목별 산 꽃. 상품별 수량을 아직 받지 못했으면 null. */
  progress: PurchaseProgress | null;
  /** 상품 ID → 사진 주소. */
  images: Readonly<Record<string, string | null>>;
  /** 이 기기에 저장하지 못했다. */
  unsaved: boolean;
  /** 상품별 수량을 받지 못했다. */
  failed: boolean;
  onRetry: () => void;
  onBought: (productId: string, count: number | null) => void;
  /** 다 샀을 때의 큰 버튼. */
  packAction?: ReactNode;
  /** 다 사기 전에도 갈 수 있는 다음 길. */
  otherAction?: ReactNode;
  /** 그 꽃이 든 주문을 보는 주소. */
  shortageHref: (productId: string) => string;
}) {
  const [entering, setEntering] = useState(false);
  const common = { steps: TODAY_STEPS };

  if (!progress) {
    return (
      <TodoCard
        {...common}
        step={TODAY_STAGE_STEP.AUCTION}
        title="경매에서 살 꽃"
        action={
          <div className="flex flex-col gap-2">
            {failed && <TodoButton onClick={onRetry}>다시 불러오기</TodoButton>}
            {otherAction}
          </div>
        }
      >
        {failed ? '품목을 불러오지 못했어요.' : '품목을 불러오는 중이에요…'}
      </TodoCard>
    );
  }

  const { lines, needed, missing, recorded, done } = progress;
  const item = (line: PurchaseProgressLine, value: string, note: string | null): TodoCardItem => ({
    id: line.productId,
    name: line.productName,
    imageUrl: images[line.productId] ?? null,
    value,
    note,
  });

  if (done && !entering) {
    return (
      <TodoCard
        {...common}
        step={TODAY_STAGE_STEP.PREPARE}
        title={`포장할 꽃 ${n(needed)}개`}
        items={lines.map((line) => item(line, `${n(line.needed)}개`, surplusText(line)))}
        action={
          <div className="flex flex-col gap-2">
            {packAction}
            <Button className={`h-12 w-full ${SOFT}`} onClick={() => setEntering(true)}>
              산 꽃 고치기
            </Button>
          </div>
        }
      >
        {formatDayTime(deliveryStartAt)}부터 배송해요
      </TodoCard>
    );
  }

  if (!entering && !recorded) {
    return (
      <TodoCard
        {...common}
        step={TODAY_STAGE_STEP.AUCTION}
        title={`${beforeAuction ? `${formatWeekday(auctionAt)} ` : ''}경매에서 살 꽃 ${n(needed)}개`}
        items={lines.map((line) => item(line, `${n(line.needed)}개`, null))}
        action={
          <div className="flex flex-col gap-2">
            <TodoButton onClick={() => setEntering(true)}>산 꽃 적기</TodoButton>
            {otherAction}
          </div>
        }
      />
    );
  }

  return (
    <TodoCard
      {...common}
      step={done ? TODAY_STAGE_STEP.PREPARE : TODAY_STAGE_STEP.AUCTION}
      title={done ? '꽃을 다 샀어요' : `더 살 꽃 ${n(missing)}개`}
      items={lines.map((line) => ({
        ...item(
          line,
          line.missing > 0 ? `${n(line.missing)}개 더` : (surplusText(line) ?? '다 샀어요'),
          `주문 ${n(line.needed)}개`,
        ),
        control: (
          <>
            <BoughtRow line={line} onBought={(count) => onBought(line.productId, count)} />
            {line.missing > 0 && (
              <ButtonLink
                variant="ghost"
                className="mt-1 h-11 px-1 text-sm text-(--todo-sub) underline underline-offset-4 hover:bg-white/10 hover:text-white focus-visible:outline-white"
                aria-label={`${line.productName}, 이 꽃을 구할 수 없어요`}
                render={<Link href={shortageHref(line.productId)} />}
              >
                이 꽃을 구할 수 없어요
              </ButtonLink>
            )}
          </>
        ),
      }))}
      hint={
        unsaved ? '이 기기에 저장하지 못했어요. 화면을 닫으면 적은 개수가 사라져요.' : undefined
      }
      action={
        <div className="flex flex-col gap-2">
          {done && packAction}
          {!done && otherAction}
        </div>
      }
    />
  );
}
