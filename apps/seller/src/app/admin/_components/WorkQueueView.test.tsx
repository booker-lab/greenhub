import type { AdminWorkQueue } from '@greenhub/shared';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkQueueView } from './WorkQueueView';
import { cancellation, held, issue, morning, ok, queueOf } from './workQueue.fixture';

const UNAVAILABLE = { status: 'unavailable' } as const;
const html = (
  queue: AdminWorkQueue | null,
  props: Partial<ComponentProps<typeof WorkQueueView>> = {},
) =>
  renderToStaticMarkup(
    <WorkQueueView
      queue={queue}
      loading={false}
      error={null}
      ownStoreId={null}
      onRetry={() => {}}
      onSearch={() => {}}
      onResolve={() => {}}
      {...props}
    />,
  );
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('처리할 일 화면', () => {
  it('할 일이 있는 첫 묶음 하나만 초록 카드다', () => {
    const page = html(morning());
    expect(count(page, 'bg-(--todo) ')).toBe(1);
    expect(page.indexOf('bg-(--todo) ')).toBeLessThan(page.indexOf('이체할 돈'));
    expect(page).toContain('지금 없는 것: 멈춘 회차 취소 · 긴급 운영 기록 · 기사 승인');
    expect(page).not.toContain('지금 처리할 일이 없습니다');
  });

  it('줄마다 버튼 이름에 대상을 붙인다', () => {
    expect(html(morning())).toContain('aria-label="20261223-000012 환불할 주문 열기"');
  });

  it('할 일이 하나도 없으면 없다고 쓴다', () => {
    const page = html(queueOf());
    expect(page).toContain('지금 처리할 일이 없습니다');
    expect(count(page, 'bg-(--todo) ')).toBe(0);
    expect(page).not.toContain('읽지 못했습니다');
  });

  it('읽지 못한 묶음은 0건이 아니라 읽지 못함과 다시 시도로 보인다', () => {
    const page = html({ ...morning(), heldOrders: UNAVAILABLE });
    expect(page).toContain('배송 보류: 읽지 못했습니다');
    expect(page).toContain('다시 시도');
    expect(page).not.toContain('배송 보류 0건');
    expect(page).not.toMatch(/지금 없는 것:[^<]*배송 보류/);
    // 읽은 것이 모두 0이어도 "없습니다"라고 단정하지 않는다.
    const none = html(queueOf({ heldOrders: UNAVAILABLE }));
    expect(none).not.toContain('지금 처리할 일이 없습니다');
    expect(none).toContain('읽은 것 중에는 처리할 일이 없습니다');
  });

  it('조회 전체가 실패하면 빈 화면과 구분하고, 읽어 둔 것이 있으면 언제 것인지 밝힌다', () => {
    const failed = html(null, { error: '처리할 일 조회 중 오류 발생' });
    expect(failed).toContain('할 일이 없다는 뜻이 아닙니다');
    expect(failed).toContain('다시 조회');
    const stale = html(morning(), { error: '처리할 일 조회 중 오류 발생' });
    expect(stale).toContain('새로 읽지 못했습니다');
    expect(stale).toContain('에 읽은 내용입니다');
    expect(stale).toContain('이체할 돈');
    expect(html(null, { loading: true })).toContain('불러오는 중');
  });

  it('운영 기록 줄에서 바로 닫기를 연다(버튼 이름에 무엇을 닫는지 붙인다)', () => {
    const page = html(queueOf({ openIssues: ok([issue()]) }));
    expect(page).toContain('aria-label="환불 재시도 필요 해결로 닫기"');
    expect(page).toContain('해결로 닫기…');
    expect(html(queueOf({ openIssues: ok([issue({ storeId: '' })]) }))).not.toContain(
      '해결로 닫기…',
    );
  });

  it('줄이 많으면 세 줄만 먼저 보이고 나머지는 펼친다', () => {
    const items = Array.from({ length: 5 }, (_, i) =>
      held({ orderId: `h${i}`, orderNumber: `20261221-00001${i}` }),
    );
    const page = html(queueOf({ heldOrders: ok(items) }));
    expect(count(page, '<li')).toBe(3);
    expect(page).toContain('2건 더 보기');
    // 세 줄만 보이는 동안에는 "20건까지만 보입니다"라고 하지 않는다.
    expect(html(queueOf({ heldOrders: ok(items, { count: 31, more: true }) }))).not.toContain(
      '까지만 보입니다',
    );
  });

  it('갈 곳이 없으면 버튼 없이 할 일을 적는다', () => {
    const page = html(
      queueOf({
        stalledCancellations: ok([
          cancellation({ orderNumber: null, storeId: '', orderStatus: 'CANCELLED' }),
        ]),
      }),
    );
    expect(page).toContain('기술 담당자에게 알리세요');
    expect(page).not.toContain('<a ');
    expect(page).not.toContain('<button');
  });
});
