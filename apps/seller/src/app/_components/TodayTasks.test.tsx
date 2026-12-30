import type { Order, SaleRound } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type HomeReadState, TodayTasks } from './TodayTasks';

const NOTHING_TO_DO = [
  '오늘 할 일을 모두 마쳤어요',
  '주문 할 일은 없습니다.',
  '다른 할 일은 없어요',
];
const ready: HomeReadState = { hasLoaded: true, error: null, onRetry: () => {} };
const loading: HomeReadState = { ...ready, hasLoaded: false };
const failed: HomeReadState = { ...loading, error: '서버 오류' };

function render(overrides: Partial<Parameters<typeof TodayTasks>[0]> = {}) {
  return renderToStaticMarkup(
    <TodayTasks
      orders={[]}
      ordersReady
      rounds={[]}
      issuesRead={ready}
      products={[]}
      productsError={null}
      productsTrustworthy
      openIssueCount={0}
      unreadableIssueCount={0}
      startSetupIncomplete={false}
      cardRoundId={null}
      cancellingRounds={[]}
      {...overrides}
    />,
  );
}

describe('홈의 나머지 할 일', () => {
  it('모두 읽었고 할 일이 없을 때만 모두 마쳤다고 말한다', () => {
    const html = render();
    expect(html).toContain('오늘 할 일을 모두 마쳤어요');
    expect(html).not.toContain('다시 시도');
  });

  it('주문을 읽지 못했거나 읽는 중이면 할 일이 없다고 말하지 않는다', () => {
    for (const cardRoundId of [null, 'round-1']) {
      for (const startSetupIncomplete of [true, false]) {
        const html = render({ ordersReady: false, startSetupIncomplete, cardRoundId });
        for (const text of NOTHING_TO_DO) expect(html).not.toContain(text);
      }
    }
  });

  it('운영 기록만 읽지 못하면 그 사실과 다시 시도를 보이고, 모두 마쳤다고 하지 않는다', () => {
    const html = render({ issuesRead: failed });
    expect(html).toContain('운영 기록을 확인하지 못했어요');
    expect(html).toContain('다시 시도');
    expect(html).not.toContain('모두 마쳤어요');
    expect(render({ issuesRead: loading })).not.toContain('모두 마쳤어요');
  });

  it('배송이 끝난 회차를 완료하라고 하고, 못 하는 까닭을 함께 보인다', () => {
    const round = {
      id: 'round-1',
      name: '1월 26일 배송 회차',
      status: 'CLOSED',
      cancellation: null,
      counters: { heldOrderCount: 1 },
      schedule: {
        deliveryStartAt: '2026-01-25T15:00:00.000Z',
        deliveryEndAt: '2026-01-26T00:00:00.000Z',
      },
    } as SaleRound;
    const html = render({ rounds: [round], cardRoundId: 'round-2' });
    expect(html).toContain('href="/sale-rounds/round-1"');
    expect(html).toContain('1월 26일 회차 완료하기');
    expect(html).toContain('보류 1건을 먼저 끝내야 해요');
    expect(render({ rounds: [round], cardRoundId: 'round-1' })).not.toContain('회차 완료하기');
  });

  it('다시 읽다 실패하면 이전에 읽은 할 일은 남기고 알린다', () => {
    const html = render({
      orders: [{ id: 'o1', status: 'ACCEPTED', requestedDeliveryDate: null } as Order],
      issuesRead: { ...ready, error: '서버 오류' },
      openIssueCount: 2,
    });
    expect(html).toContain('신규 주문 1건 처리하기');
    expect(html).toContain('운영 확인 2건 보기');
    expect(html).toContain('이전에 읽은 내용을 보여 줘요');
  });

  it('형식이 깨진 운영 기록이 있으면 할 일로 보인다', () => {
    expect(render({ unreadableIssueCount: 1 })).toContain('읽지 못한 운영 기록 1건 확인');
  });
});
