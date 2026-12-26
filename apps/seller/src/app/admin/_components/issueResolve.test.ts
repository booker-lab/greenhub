import { readFileSync } from 'node:fs';
import type { OperationIssueType } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_ONLY_MANUAL_RESOLVE_TYPES,
  MANUAL_RESOLVE_MEMO_MAX_LENGTH,
} from '../../operations/manual-resolve';
import { ISSUE_LABELS, isKnownIssueType } from '../../orders/[id]/operation-issues';
import {
  buildIssueResolveRequest,
  describeIssueResolve,
  describeResolveFailure,
  type IssueResolveTarget,
  readIssueResolveTarget,
  wasClosedByOther,
} from './issueResolve';
import { buildWorkQueueSections } from './workQueue';
import { cancellation, issue, OTHER, OWN, ok, queueOf } from './workQueue.fixture';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const serverDto = read('../../../../../api/src/operations/dto/resolve-operation-issue.dto.ts');
const serverController = read('../../../../../api/src/operations/operations.controller.ts');
const ALL_TYPES: OperationIssueType[] = Object.keys(ISSUE_LABELS).filter(isKnownIssueType);
const target = (extra: Partial<IssueResolveTarget> = {}): IssueResolveTarget => ({
  id: 'issue-1',
  storeId: OTHER,
  storeName: '새싹 농원',
  type: 'AUTO_REFUND_FAILED',
  orderNumber: null,
  updatedAt: '2026-12-23T00:10:00.000Z',
  refundStillStalled: false,
  ...extra,
});

describe('서버 판정과 대조', () => {
  it('관리자만 닫는 종류와 메모 길이가 서버와 같다', () => {
    const block = serverDto.slice(serverDto.indexOf('new Set<OperationIssueType>(['));
    const serverTypes = [...block.slice(0, block.indexOf('])')).matchAll(/'([A-Z_]+)'/g)].map(
      (match) => match[1],
    );
    expect(serverTypes.length).toBeGreaterThan(0);
    expect(new Set(serverTypes)).toEqual(new Set(ADMIN_ONLY_MANUAL_RESOLVE_TYPES));
    expect(serverDto).toContain(
      `OPERATION_ISSUE_RESOLVE_MEMO_MAX_LENGTH = ${MANUAL_RESOLVE_MEMO_MAX_LENGTH};`,
    );
  });

  it('이미 있는 닫기 주소로 메모만 한 줄로 보낸다', () => {
    expect(serverController).toContain("@Controller('stores/:storeId/operation-issues')");
    expect(serverController).toContain("@Post(':issueId/resolve')");
    expect(buildIssueResolveRequest({ storeId: 's/1', id: 'i:2' }, ' 환불 확인\n완료 ')).toEqual({
      path: '/stores/s%2F1/operation-issues/i%3A2/resolve',
      init: { method: 'POST', body: '{"memo":"환불 확인 완료"}' },
    });
  });

  it('비었거나 너무 긴 메모는 보내지 않는다', () => {
    const ids = { storeId: 's', id: 'i' };
    expect(buildIssueResolveRequest(ids, ' \n ')).toBeNull();
    expect(buildIssueResolveRequest(ids, '가'.repeat(201))).toBeNull();
    expect(buildIssueResolveRequest(ids, '가'.repeat(200))).not.toBeNull();
  });
});

describe('닫을 수 있는 기록', () => {
  it('이 화면이 아는 종류는 모두 관리자가 닫을 수 있다', () => {
    for (const type of ALL_TYPES) {
      expect(readIssueResolveTarget(issue({ type }), null, false)).toMatchObject({ type });
    }
  });

  it('서버가 찾을 수 없거나 이 화면이 모르는 기록에는 닫기를 주지 않는다', () => {
    // 가게가 비면 가게 범위 주소를 만들 수 없어 서버가 404로 거절한다(BACKLOG CHARGE-REFUND-ISSUE-ROUTING).
    expect(readIssueResolveTarget(issue({ storeId: '' }), null, false)).toBeNull();
    for (const type of ['NEW_SERVER_TYPE', 'UNKNOWN'] as string[]) {
      const row = issue({ type: type as OperationIssueType });
      expect(readIssueResolveTarget(row, null, false)).toBeNull();
    }
  });
});

describe('확인창 내용', () => {
  it.each([...ADMIN_ONLY_MANUAL_RESOLVE_TYPES])(
    '%s: 돈이 걸린 기록은 확인할 것과 확인 체크, 닫으면 안 되는 경우를 적는다',
    (type) => {
      const view = describeIssueResolve(target({ type: type as OperationIssueType }));
      expect(view.checks.length).toBeGreaterThan(0);
      expect(view.checkLabel).not.toBeNull();
      expect(view.stop).toContain('닫지 마세요');
    },
  );

  it('나머지 기록은 메모만 받고 설명은 그대로 보인다', () => {
    for (const type of ALL_TYPES.filter((key) => !ADMIN_ONLY_MANUAL_RESOLVE_TYPES.has(key))) {
      const view = describeIssueResolve(target({ type }));
      expect(view.checkLabel).toBeNull();
      expect(view.checks).toEqual([]);
    }
  });

  it('닫으면 돈이 어떻게 되는지 밝힌다', () => {
    const reversal = describeIssueResolve(target({ type: 'PROVIDER_REVERSAL_DETECTED' }));
    expect(reversal.checks.join(' ')).toContain('지급 막음이 풀립니다');
    const recovery = describeIssueResolve(target({ type: 'SETTLEMENT_RECOVERY_REQUIRED' }));
    expect(recovery.checks.join(' ')).toContain('돌려받았는지');
  });

  it('같은 주문의 환불이 아직 멈춰 있으면 그 사실을 먼저 알린다', () => {
    const stopped = describeIssueResolve(
      target({ type: 'ORDER_CANCELLATION_STALLED', refundStillStalled: true }),
    );
    expect(stopped.stop).toContain("아직 '멈춘 취소·환불'에 있습니다");
    expect(describeIssueResolve(target()).stop).not.toContain('아직');
  });

  it('무엇을 닫는지 기록·가게·주문번호를 보이고, 모르는 주문번호는 지어내지 않는다', () => {
    expect(describeIssueResolve(target({ orderNumber: '20261223-000012' })).facts).toEqual([
      { label: '가게', value: '새싹 농원' },
      { label: '주문번호', value: '20261223-000012' },
      { label: '마지막 기록', value: '2026-12-23 09:10' },
    ]);
    expect(describeIssueResolve(target({ storeName: null })).facts.map((row) => row.label)).toEqual(
      ['가게', '마지막 기록'],
    );
  });
});

describe('닫지 못했거나 결과를 모를 때', () => {
  it('거절은 서버 이유를 그대로, 모름은 다시 눌러도 되는 까닭과 함께 창 안에 쓴다', () => {
    expect(
      describeResolveFailure({
        kind: 'rejected',
        status: 409,
        message: '진행 중인 조치가 있습니다.',
      }),
    ).toBe('닫지 못했습니다. 진행 중인 조치가 있습니다.');
    const unknown = describeResolveFailure({ kind: 'unknown', message: '입력은 그대로 있어요.' });
    expect(unknown).toContain('닫혔는지 확인하지 못했습니다');
    expect(unknown).toContain('두 번 닫히지 않습니다');
    expect(describeResolveFailure({ kind: 'confirmed', reconciled: true })).toBeNull();
  });
});

describe('이미 닫힌 기록', () => {
  it('서버는 이미 닫힌 기록을 그대로 돌려주므로, 남은 메모가 내 것이 아니면 알린다', () => {
    expect(wasClosedByOther({ resolution: { memo: '환불 확인' } }, ' 환불\n확인 ')).toBe(false);
    expect(wasClosedByOther({ resolution: { memo: '다른 메모' } }, '환불 확인')).toBe(true);
    // 자동으로 해결된 기록에는 사람의 메모가 없다.
    expect(wasClosedByOther({ resolution: null }, '환불 확인')).toBe(true);
    expect(wasClosedByOther({}, '환불 확인')).toBe(false);
    expect(wasClosedByOther(null, '환불 확인')).toBe(false);
  });
});

describe('처리할 일의 운영 기록 줄', () => {
  const rowsOf = (row: ReturnType<typeof issue>, own: string | null, stalled = false) =>
    buildWorkQueueSections(
      queueOf({
        openIssues: ok([row]),
        stalledCancellations: ok(stalled ? [cancellation({ orderId: 'order-i' })] : []),
      }),
      own,
    ).flatMap((item) =>
      item.state === 'ok' && (item.key === 'criticalIssues' || item.key === 'otherIssues')
        ? item.rows
        : [],
    );

  it('순수 관리자·다른 가게·자기 가게 모두 닫을 수 있고 "화면이 없다"고 하지 않는다', () => {
    for (const [storeId, own] of [
      [OTHER, null],
      [OTHER, OWN],
      [OWN, OWN],
    ] as const) {
      const [row] = rowsOf(issue({ storeId }), own);
      expect(row.resolve).toMatchObject({ id: 'issue-1', storeId });
      expect(row.note ?? '').not.toContain('닫는 화면');
    }
  });

  it('닫을 수 없는 기록에는 버튼 대신 할 일을 적는다', () => {
    const [row] = rowsOf(issue({ storeId: '' }), null);
    expect(row.resolve).toBeUndefined();
    expect(row.note).toContain('기술 담당자');
  });

  it('같은 주문이 멈춘 취소·환불에 있으면 확인창에 넘긴다', () => {
    expect(rowsOf(issue(), null, true)[0].resolve?.refundStillStalled).toBe(true);
    expect(rowsOf(issue(), null)[0].resolve?.refundStillStalled).toBe(false);
  });
});

describe('배선', () => {
  it('환불과 같은 방식으로 한 번만 보내고, 끝나면 처리할 일을 다시 읽는다', () => {
    const hook = read('./useIssueResolve.tsx');
    expect(hook).toContain('if (!target || !request || inFlightRef.current) return;');
    expect(hook).toContain('describeAdminCommandOutcome(outcome,');
    // "해결로 닫기" 옆에 그만두는 "닫기"를 두면 헷갈린다.
    expect(hook).toContain('closeLabel="취소"');
    expect(hook).toContain('void reload();');
    expect(hook).toContain('loading={submitting}');
    const command = read('../../../hooks/useAdmin.issues.ts');
    expect(command).toContain('runAdminCommandWithBody(token, path, init, reload)');
    expect(read('../_client.tsx')).toContain('useIssueResolve({ reload })');
  });
});
