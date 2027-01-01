'use client';

import { type Order, type OrderItemSnapshot, readTagTexts } from '@greenhub/shared';
import { isFeatureOn } from '@/lib/features';
import { Row } from './OrderRow';

// ① 외형 유지(UI 교체 P4): Mantine Paper(radius lg = 16px, p md; 그림자는 ② D2로 걷음)·Stack·Text(p, 여백 0, 줄 높이 1.55)와 같은 값.
const TEXT = 'm-0 p-0 text-base font-normal';

// 팔도감 벤치마킹 비교 기능의 주문 정보: 포장할 때 볼 옵션(축하 토퍼 등), 문구 택, 포장 라벨 문구, 선물 카드.
// 값이 없는 주문(기존 주문)에서는 아무것도 그리지 않는다.
// 문구 택과 포장 라벨은 주문서에 값이 있으면 토글과 상관없이 보인다(손님이 넣은 문구를 빠뜨리지 않게).
// 선물 주문이면 보내는 분 이름이 라벨 문구다.
// 문구 택의 화분 번호(2/3)는 받는 집 라벨·택 문구 CSV와 같게, 택이 없는 화분까지 주문 전체에서 센다.

const countPots = (items: readonly OrderItemSnapshot[]) =>
  items.reduce((sum, { quantity }) => sum + quantity, 0);

export function OrderBenchmarkSection({ order }: { order: Order }) {
  const optionLines = isFeatureOn('option-sheet')
    ? (order.orderItems ?? []).filter((item) => (item.selectedOptions?.length ?? 0) > 0)
    : [];
  const gift = isFeatureOn('gift') ? order.gift : null;
  const packageLabel = order.packageLabel?.trim() || null;
  const items = order.orderItems ?? [];
  const potCount = countPots(items);
  const tagLines = items
    .map((item, index) => ({
      item,
      tagTexts: readTagTexts(item.tagTexts),
      potsBefore: countPots(items.slice(0, index)),
    }))
    .filter(({ tagTexts }) => tagTexts.length > 0);
  if (optionLines.length === 0 && tagLines.length === 0 && !gift && !packageLabel) return null;

  const label = {
    fontWeight: 'var(--fw-bold)',
    fontSize: 'var(--font-size-sm)',
    color: 'var(--color-text-secondary)',
  } as const;

  return (
    <div className="block rounded-card bg-card p-[18px]">
      <div className="flex flex-col gap-1.5">
        {optionLines.length > 0 && (
          <>
            <p className={TEXT} style={label}>
              포장 옵션
            </p>
            {optionLines.map((item) => (
              <div
                key={`${item.productId}-${item.roundItemId ?? ''}`}
                className="flex flex-col gap-0.5"
              >
                <Row
                  label={item.productName}
                  value={(item.selectedOptions ?? [])
                    .map((option) => option.choiceLabel)
                    .join(' · ')}
                  highlight
                />
                {(item.selectedOptions ?? [])
                  .filter((option) => option.text)
                  .map((option) => (
                    // 2026-10-30 전 주문의 상품별 문구(라벨·토퍼). 손님이 쓴 그대로 출력한다.
                    <p
                      className={TEXT}
                      key={option.choiceId}
                      style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
                    >
                      {option.choiceLabel} 문구: “{option.text}”
                    </p>
                  ))}
              </div>
            ))}
          </>
        )}
        {tagLines.length > 0 && (
          <>
            <p className={`${TEXT} ${optionLines.length > 0 ? 'mt-2.5' : 'mt-0'}`} style={label}>
              문구 택 (화분마다 하나씩 달아 주세요)
            </p>
            {tagLines.map(({ item, tagTexts, potsBefore }) => (
              <div
                key={`${item.productId}-${item.roundItemId ?? ''}`}
                className="flex flex-col gap-0.5"
              >
                <p className={TEXT} style={{ fontSize: 'var(--font-size-sm)' }}>
                  {item.productName}
                </p>
                {tagTexts.map(({ main, sub }, index) => {
                  const pot = `화분 ${potsBefore + index + 1}/${potCount}`;
                  return (
                    <div key={pot} className="flex flex-col gap-0.5">
                      <Row label={`${pot} 큰 줄`} value={main} bold />
                      {sub && <Row label={`${pot} 작은 줄`} value={sub} highlight />}
                    </div>
                  );
                })}
              </div>
            ))}
          </>
        )}
        {packageLabel && (
          <>
            <p
              className={`${TEXT} ${optionLines.length > 0 || tagLines.length > 0 ? 'mt-2.5' : 'mt-0'}`}
              style={label}
            >
              포장 라벨 (화분 포장 겉면에 붙여 주세요)
            </p>
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
            >
              “{packageLabel}”
            </p>
          </>
        )}
        {gift && (
          <>
            <p
              className={`${TEXT} ${optionLines.length > 0 || tagLines.length > 0 || packageLabel ? 'mt-2.5' : 'mt-0'}`}
              style={label}
            >
              선물 (카드는 포장에 넣어 주세요)
            </p>
            <Row label="받는 분" value={gift.recipientName} />
            {gift.recipientPhone && <Row label="받는 분 연락처" value={gift.recipientPhone} />}
            <Row label="보내는 분" value={gift.senderName} />
            {gift.cardMessage && (
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', whiteSpace: 'pre-wrap' }}
              >
                카드 문구: “{gift.cardMessage}”
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
