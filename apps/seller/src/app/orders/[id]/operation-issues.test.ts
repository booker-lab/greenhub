import { describe, expect, it } from 'vitest';
import {
  countUnreadableOperationIssues,
  describeIssue,
  getAllowedOperationAction,
  ISSUE_DESCRIPTIONS,
  ISSUE_LABELS,
  issueDescription,
  issueOrderText,
  issueTitle,
  readOperationIssue,
  readOperationIssueList,
  readStoreOperationIssueList,
} from './operation-issues';

const baseIssue = {
  id: 'issue-1',
  storeId: 'store-1',
  orderId: 'order-1',
  paymentId: 'payment-1',
  type: 'AUTO_REFUND_FAILED',
  severity: 'warning',
  status: 'OPEN',
  createdAt: '2026-07-18T01:00:00.000Z',
  updatedAt: '2026-07-18T02:00:00.000Z',
  resolvedAt: null,
  latestSnapshot: {
    orderStatus: 'CANCELLED',
    paymentStatus: 'REFUND_FAILED',
    phone: '010-0000-0000',
  },
  actions: [],
};

function requireIssue(value: unknown) {
  const issue = readOperationIssue(value);
  expect(issue).not.toBeNull();
  if (!issue) throw new Error('테스트 운영 기록을 읽지 못했습니다.');
  return issue;
}

describe('주문 상세 운영 예외 계약', () => {
  it('현재 주문의 안전한 응답만 읽고 허용되지 않은 스냅샷 필드는 버린다', () => {
    const issues = readOperationIssueList(
      {
        items: [
          baseIssue,
          { ...baseIssue, id: 'issue-2', orderId: 'other-order' },
          { ...baseIssue, id: 'issue-3', status: 'UNKNOWN' },
        ],
      },
      { storeId: 'store-1', orderId: 'order-1' },
    );

    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      id: 'issue-1',
      latestSnapshot: {
        orderStatus: 'CANCELLED',
        paymentStatus: 'REFUND_FAILED',
      },
    });
    expect(issues[0]?.latestSnapshot).not.toHaveProperty('phone');
  });

  it('환불과 고객 안내의 열린 예외에만 서버 허용 조치를 연결한다', () => {
    expect(getAllowedOperationAction(requireIssue(baseIssue))).toBe('RETRY_REFUND');
    expect(
      getAllowedOperationAction(
        requireIssue({
          ...baseIssue,
          type: 'CUSTOMER_NOTICE_FAILED',
        }),
      ),
    ).toBe('RESEND_SMS');

    for (const type of ['PAYMENT_LOOKUP_FAILED', 'REDELIVERY_FAILED'] as const) {
      expect(getAllowedOperationAction(requireIssue({ ...baseIssue, type }))).toBeNull();
    }
    expect(
      getAllowedOperationAction(requireIssue({ ...baseIssue, status: 'RESOLVED' })),
    ).toBeNull();
  });

  it('성공·실패 감사 기록과 직전 재조회 상태만 검증해 보존한다', () => {
    const issue = readOperationIssue({
      ...baseIssue,
      currentState: {
        orderStatus: 'CANCELLED',
        paymentStatus: 'PAID',
        address: '경기도 이천시',
      },
      actions: [
        {
          actorId: 'seller-1',
          actionType: 'RETRY_REFUND',
          performedAt: { _seconds: 1784336400, _nanoseconds: 0 },
          status: 'SUCCEEDED',
        },
        {
          actorId: 'seller-1',
          actionType: 'RETRY_REFUND',
          performedAt: '2026-07-18T03:00:00.000Z',
          status: 'FAILED',
          failureReason: '환불 제공자 일시 오류',
        },
      ],
    });

    expect(issue?.currentState).toEqual({
      orderStatus: 'CANCELLED',
      paymentStatus: 'PAID',
    });
    expect(issue?.actions).toHaveLength(2);
    expect(issue?.actions[0]?.performedAt).toBe('2026-07-18T01:00:00.000Z');
    expect(issue?.actions[1]).toMatchObject({
      status: 'FAILED',
      failureReason: '환불 제공자 일시 오류',
    });
  });
});

describe('가게 전체 운영 기록 목록', () => {
  it('같은 가게의 기록을 열린 기록·critical 우선·최근 순으로 읽고 다른 가게 기록은 버린다', () => {
    const issues = readStoreOperationIssueList(
      {
        items: [
          {
            ...baseIssue,
            id: 'resolved',
            status: 'RESOLVED',
            updatedAt: '2026-07-19T00:00:00.000Z',
          },
          { ...baseIssue, id: 'warning-new', updatedAt: '2026-07-18T05:00:00.000Z' },
          {
            ...baseIssue,
            id: 'critical-old',
            type: 'FINALIZATION_REFUND_FAILED',
            severity: 'critical',
            updatedAt: '2026-07-18T01:00:00.000Z',
          },
          { ...baseIssue, id: 'other-store', storeId: 'store-2' },
        ],
      },
      'store-1',
    );
    expect(issues.map((issue) => issue.id)).toEqual(['critical-old', 'warning-new', 'resolved']);
  });

  it('서버가 critical로 남기는 결과 불명확 기록 유형을 걸러내지 않는다', () => {
    for (const type of [
      'FINALIZATION_REFUND_FAILED',
      'DELIVERY_PHOTO_RECONCILIATION_REQUIRED',
      'PAYMENT_CONTEXT_HELD',
      'PAYMENT_CONTEXT_REFUNDED',
    ]) {
      const issue = requireIssue({ ...baseIssue, type, severity: 'critical' });
      expect(issue.type).toBe(type);
      expect(ISSUE_LABELS[issue.type]).toBeTruthy();
      expect(getAllowedOperationAction(issue)).toBeNull();
    }
  });

  it('정산 회수 필요 기록을 읽어 이름·설명을 붙이고 정산 상태만 보존한다', () => {
    const issues = readStoreOperationIssueList(
      {
        items: [
          {
            ...baseIssue,
            id: 'recovery',
            type: 'SETTLEMENT_RECOVERY_REQUIRED',
            severity: 'critical',
            latestSnapshot: {
              settlementStatus: 'paid',
              failureStage: 'settlement_recovery',
              accountNumber: '110-123-456789',
            },
          },
        ],
      },
      'store-1',
    );

    expect(issues.map((issue) => issue.type)).toEqual(['SETTLEMENT_RECOVERY_REQUIRED']);
    expect(ISSUE_LABELS.SETTLEMENT_RECOVERY_REQUIRED).toBe('정산 회수 필요');
    expect(ISSUE_DESCRIPTIONS.SETTLEMENT_RECOVERY_REQUIRED).toContain('돌려받아야');
    expect(issues[0]?.latestSnapshot).toMatchObject({
      settlementStatus: 'paid',
      failureStage: 'settlement_recovery',
    });
    expect(issues[0]?.latestSnapshot).not.toHaveProperty('accountNumber');
    const [recovery] = issues;
    expect(recovery).toBeDefined();
    if (recovery) expect(getAllowedOperationAction(recovery)).toBeNull();
  });

  it('결제사 취소·분쟁 기록을 읽어 이름을 붙이고 결제사·정산 상태만 보존한다', () => {
    const issues = readStoreOperationIssueList(
      {
        items: [
          { ...baseIssue, id: 'warning-new', updatedAt: '2026-07-18T05:00:00.000Z' },
          {
            ...baseIssue,
            id: 'reversal',
            type: 'PROVIDER_REVERSAL_DETECTED',
            severity: 'critical',
            updatedAt: '2026-07-18T01:00:00.000Z',
            latestSnapshot: {
              orderStatus: 'ACCEPTED',
              paymentStatus: 'PAID',
              providerStatus: 'CANCELLED',
              providerEvent: 'Transaction.Cancelled',
              settlementStatus: 'confirmed',
              failureStage: 'provider_reversal',
              phone: '010-0000-0000',
            },
          },
        ],
      },
      'store-1',
    );

    expect(issues.map((issue) => issue.id)).toEqual(['reversal', 'warning-new']);
    const reversal = issues[0];
    expect(reversal?.type).toBe('PROVIDER_REVERSAL_DETECTED');
    expect(ISSUE_LABELS.PROVIDER_REVERSAL_DETECTED).toBe('결제사 취소·분쟁 확인');
    expect(ISSUE_DESCRIPTIONS.PROVIDER_REVERSAL_DETECTED).toContain('PortOne');
    expect(reversal?.latestSnapshot).toMatchObject({
      orderStatus: 'ACCEPTED',
      paymentStatus: 'PAID',
      providerStatus: 'CANCELLED',
      providerEvent: 'Transaction.Cancelled',
      settlementStatus: 'confirmed',
      failureStage: 'provider_reversal',
    });
    expect(reversal?.latestSnapshot).not.toHaveProperty('phone');
    if (reversal) expect(getAllowedOperationAction(reversal)).toBeNull();
  });

  it('취소가 환불 중에 멈춘 기록을 읽어 이름·설명을 붙이고 토큰·메모는 버린다', () => {
    const issues = readStoreOperationIssueList(
      {
        items: [
          {
            ...baseIssue,
            id: 'stalled',
            type: 'ORDER_CANCELLATION_STALLED',
            severity: 'critical',
            latestSnapshot: {
              orderStatus: 'ACCEPTED',
              paymentStatus: 'PAID',
              failureStage: 'cancellation_stalled',
              token: 'secret-token',
              memo: '비밀 메모',
            },
          },
        ],
      },
      'store-1',
    );

    expect(issues.map((issue) => issue.type)).toEqual(['ORDER_CANCELLATION_STALLED']);
    expect(ISSUE_LABELS.ORDER_CANCELLATION_STALLED).toBe('취소 환불 중단 확인');
    expect(ISSUE_DESCRIPTIONS.ORDER_CANCELLATION_STALLED).toContain('PortOne');
    // 회차 취소는 본 결제가 이미 환불됐어도 남은 재배송비를 환불하고 끝낸다.
    expect(ISSUE_DESCRIPTIONS.ORDER_CANCELLATION_STALLED).toContain(
      '본 결제가 이미 환불됐어도 남은 재배송비를 환불하고 취소를 끝냅니다',
    );
    // 본 결제와 재배송비를 모두 콘솔에서 환불했으면 세 번째에 끝난다(round-cancellation-redelivery-charge.spec.ts).
    expect(ISSUE_DESCRIPTIONS.ORDER_CANCELLATION_STALLED).toContain('실패하면 두 번까지 더 누르세요');
    expect(ISSUE_DESCRIPTIONS.ORDER_CANCELLATION_STALLED).not.toContain('누르지 말고');
    expect(issues[0]?.latestSnapshot).toMatchObject({
      orderStatus: 'ACCEPTED',
      paymentStatus: 'PAID',
      failureStage: 'cancellation_stalled',
    });
    expect(issues[0]?.latestSnapshot).not.toHaveProperty('token');
    expect(issues[0]?.latestSnapshot).not.toHaveProperty('memo');
    if (issues[0]) expect(getAllowedOperationAction(issues[0])).toBeNull();
  });

  it('모르는 종류·조치·긴급 정도의 기록과 주문이 없는 기록도 버리지 않는다', () => {
    const action = {
      actorId: 'admin-1',
      actionType: 'NEW_ACTION',
      performedAt: '2026-07-18T03:00:00.000Z',
      status: 'SUCCEEDED',
    };
    const payload = {
      items: [
        {
          ...baseIssue,
          id: 'new-type',
          type: 'NEW_TYPE',
          severity: 'critical',
          title: '결제 확정 멈춤',
          orderNumber: '20270117-000001',
          actions: [action],
        },
        { ...baseIssue, id: 'no-order', type: 'NEW_TYPE', orderId: null, severity: 'urgent' },
        { ...baseIssue, id: 'known', title: '서버 제목' },
      ],
    };
    const issues = readStoreOperationIssueList(payload, 'store-1');
    const byId = new Map(issues.map((issue) => [issue.id, issue]));

    expect(issues[0]?.id).toBe('new-type');
    expect(byId.get('new-type')).toMatchObject({
      type: 'UNKNOWN',
      severity: 'critical',
      actions: [{ actionType: 'UNKNOWN', status: 'SUCCEEDED' }],
    });
    expect(byId.get('no-order')).toMatchObject({ type: 'UNKNOWN', severity: 'warning' });
    expect(countUnreadableOperationIssues(payload, { storeId: 'store-1' })).toBe(0);

    const texts = ['new-type', 'no-order', 'known'].map((id) => {
      const issue = byId.get(id);
      if (!issue) throw new Error(id);
      if (issue.type === 'UNKNOWN') expect(getAllowedOperationAction(issue)).toBeNull();
      return [issueTitle(issue), issueOrderText(issue)];
    });
    expect(texts).toEqual([
      ['확인이 필요한 기록: 결제 확정 멈춤', '주문 20270117-000001'],
      ['확인이 필요한 기록', '연결된 주문 없음'],
      ['환불 재시도 필요', '주문 #ORDER-1'],
    ]);
  });

  it('형식이 깨진 기록은 세어서 알리고, 닫힌 기록과 다른 가게·주문의 기록은 세지 않는다', () => {
    const payload = {
      items: [
        baseIssue,
        null,
        { ...baseIssue, id: 'bad-time', updatedAt: 'x' },
        { ...baseIssue, id: 'bad-other-order', updatedAt: 'x', orderId: 'order-2' },
        { ...baseIssue, id: 'bad-closed', updatedAt: 'x', status: 'RESOLVED' },
        { ...baseIssue, id: 'bad-other-store', updatedAt: 'x', storeId: 'store-2' },
      ],
    };
    expect(readStoreOperationIssueList(payload, 'store-1')).toHaveLength(1);
    expect(countUnreadableOperationIssues(payload, { storeId: 'store-1' })).toBe(3);
    expect(
      countUnreadableOperationIssues(payload, { storeId: 'store-1', orderId: 'order-1' }),
    ).toBe(2);
  });

  it('응답 모양이 다르면 빈 목록으로 위장하지 않는다', () => {
    expect(() => readStoreOperationIssueList({ issues: [] }, 'store-1')).toThrow();
  });
});

describe('describeIssue', () => {
  it('관리자만 닫는 결제사 확인 기록은 판매자에게 콘솔 안내 대신 누가 처리하는지 알린다', () => {
    for (const type of [
      'FINALIZATION_REFUND_FAILED',
      'PROVIDER_REVERSAL_DETECTED',
      'ORDER_CANCELLATION_STALLED',
      'PAYMENT_CONTEXT_HELD',
      'PAYMENT_CONTEXT_REFUNDED',
    ] as const) {
      const seller = describeIssue(type, 'seller');
      expect(seller).not.toContain('PortOne');
      expect(seller).toContain('관리자가');
      expect(describeIssue(type, null)).toBe(seller);
    }
    expect(describeIssue('PROVIDER_REVERSAL_DETECTED', 'seller')).toContain('정산은 보류');
    expect(describeIssue('ORDER_CANCELLATION_STALLED', 'admin')).toBe(
      ISSUE_DESCRIPTIONS.ORDER_CANCELLATION_STALLED,
    );
  });

  it('관리자는 결제사 확인 안내를 그대로 본다', () => {
    expect(describeIssue('FINALIZATION_REFUND_FAILED', 'admin')).toBe(
      ISSUE_DESCRIPTIONS.FINALIZATION_REFUND_FAILED,
    );
    expect(describeIssue('PROVIDER_REVERSAL_DETECTED', 'admin')).toContain('PortOne');
  });

  it('고객 연락 실패는 서버가 준 제목·설명을 쓰고, 없으면 고정 설명을 쓴다', () => {
    const notice = { ...baseIssue, type: 'CUSTOMER_NOTICE_FAILED' };
    const unknown = requireIssue({
      ...notice,
      title: '고객 안내 확인 필요',
      message: '고객 알림을 보냈는지 확인할 수 없어요.',
    });
    expect(issueTitle(unknown)).toBe('고객 안내 확인 필요');
    expect(issueDescription(unknown, 'seller')).toBe('고객 알림을 보냈는지 확인할 수 없어요.');

    const legacy = requireIssue(notice);
    expect(issueTitle(legacy)).toBe('고객 연락 실패');
    expect(issueDescription(legacy, 'seller')).toBe(ISSUE_DESCRIPTIONS.CUSTOMER_NOTICE_FAILED);

    // 다른 종류의 서버 제목·본문은 화면 문구를 바꾸지 않는다.
    const refund = requireIssue({ ...baseIssue, title: '내부 제목', message: '내부 본문' });
    expect(issueTitle(refund)).toBe('환불 재시도 필요');
    expect(issueDescription(refund, 'seller')).toBe(ISSUE_DESCRIPTIONS.AUTO_REFUND_FAILED);
  });

  it('판매자 문장이 따로 없는 기록은 역할과 관계없이 같은 문장이다', () => {
    expect(describeIssue('AUTO_REFUND_FAILED', 'seller')).toBe(
      ISSUE_DESCRIPTIONS.AUTO_REFUND_FAILED,
    );
    expect(describeIssue('AUTO_REFUND_FAILED', 'admin')).toBe(
      ISSUE_DESCRIPTIONS.AUTO_REFUND_FAILED,
    );
  });
});
