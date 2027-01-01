import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import { OPS_ALERT_LINKS, orderAlertLink } from '../ops-alerts/ops-alert-links';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { textField } from '../common/text-field';

export type OperationIssueRecord = Record<string, unknown> & {
  id: string;
  status: string;
  actions?: Record<string, unknown>[];
};

export type CreateOperationIssueInput = Record<string, unknown> & {
  idempotencyKey: string;
  latestSnapshot?: Record<string, unknown>;
};

export type CreateOperationIssueOptions = {
  /**
   * 사람이 닫은(OPEN이 아닌) 기록에 같은 키가 다시 오면 상태는 그대로 두고 최신 상태 정보만 합친다.
   * 같은 사건의 재전송(결제사 웹훅 재전송 등)처럼 "다시 생긴 원인"이 아닌 경우에 쓴다.
   * 기본값(false)은 지금처럼 다시 연다(같은 원인이 다시 생긴 경우).
   */
  keepClosed?: boolean;
  /** 자동 알림을 끈다. 알림이 나갔는지까지 확인해야 하는 호출자가 `alertIssue`로 직접 보낸다. */
  skipAlert?: boolean;
  /** 원인이 같아 기록이 잇따라 열릴 수 있으면 함께 쓸 알림 키. 같은 키는 30분에 한 번만 보낸다. */
  alertDedupeKey?: string;
  /** 확인 조건을 쓰는 호출은 `ConditionalOperationIssueOptions`로 받는다(결과가 null일 수 있다). */
  precondition?: never;
};

export type ConditionalOperationIssueOptions = Omit<CreateOperationIssueOptions, 'precondition'> & {
  /**
   * 기록과 같은 트랜잭션에서 쓰기 전에 확인한다. false면 아무것도 쓰지 않고 알리지 않으며 null을 돌려준다.
   * 트랜잭션이 재시도되면 다시 불리므로 부수 효과 없이 `tx`로 읽기만 한다.
   */
  precondition: (tx: OperationIssueTransaction) => Promise<boolean>;
};

export type OperationIssueTransaction = {
  get: (ref: ReturnType<FirestoreService['doc']>) => Promise<{ exists: boolean; data(): unknown }>;
  set: (ref: ReturnType<FirestoreService['doc']>, data: Record<string, unknown>) => void;
};

export type StagedOperationIssue = {
  issue: OperationIssueRecord;
  /** 새로 열렸거나 해결 뒤 다시 열렸다. */
  opened: boolean;
  write: () => void;
};

/** idempotencyKey로 정해지는 운영 기록 문서 ID. 기록 존재 여부를 먼저 볼 때도 같은 값을 쓴다. */
export function operationIssueId(idempotencyKey: string) {
  return createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32);
}

@Injectable()
export class OperationIssueWriterService {
  constructor(
    @Inject(FirestoreService)
    private readonly firestore: FirestoreService,
    @Optional() private readonly opsAlerts?: OpsAlertService,
  ) {}

  async createOrMergeIssue(
    input: CreateOperationIssueInput,
    transaction?: OperationIssueTransaction,
    options?: CreateOperationIssueOptions,
  ): Promise<OperationIssueRecord>;
  async createOrMergeIssue(
    input: CreateOperationIssueInput,
    transaction: OperationIssueTransaction | undefined,
    options: ConditionalOperationIssueOptions,
  ): Promise<OperationIssueRecord | null>;
  async createOrMergeIssue(
    input: CreateOperationIssueInput,
    transaction?: OperationIssueTransaction,
    options: CreateOperationIssueOptions | ConditionalOperationIssueOptions = {},
  ): Promise<OperationIssueRecord | null> {
    let staged: StagedOperationIssue | null = null;
    let skipped = false;

    const write = async (tx: OperationIssueTransaction) => {
      // 재시도되면 앞 시도의 결과를 남기지 않는다.
      staged = null;
      skipped = options.precondition ? !(await options.precondition(tx)) : false;
      if (skipped) return;
      staged = await this.stageIssue(input, tx, { keepClosed: options.keepClosed });
      staged.write();
    };

    if (transaction) await write(transaction);
    else await this.firestore.runTransaction(write);
    if (skipped) return null;
    const saved = staged as StagedOperationIssue | null;
    if (!saved) throw new Error('운영 예외 저장 결과를 확인할 수 없습니다.');
    // 호출자 트랜잭션 안의 기록은 커밋 여부를 여기서 알 수 없어 보내지 않는다. 그런 호출은 stageIssue를 쓰고
    // 커밋 뒤에 alertIfOpened를 부른다.
    if (!transaction && !options.skipAlert) this.alertIfOpened(saved, options.alertDedupeKey);
    return saved.issue;
  }

  /**
   * 호출자 트랜잭션에서 기록을 읽고 쓸 내용을 정한다. 읽기만 하므로, 호출자는 자기 읽기를 모두 끝낸 뒤 `write()`를
   * 부르고 커밋된 시도의 결과를 `alertIfOpened`에 넘긴다.
   */
  async stageIssue(
    input: CreateOperationIssueInput,
    tx: OperationIssueTransaction,
    options: { keepClosed?: boolean } = {},
  ): Promise<StagedOperationIssue> {
    const issueId = operationIssueId(input.idempotencyKey);
    const issueRef = this.firestore.doc(`operationIssues/${issueId}`);
    const existingSnap = await tx.get(issueRef);
    const now = this.firestore.Timestamp.now();
    const stage = (issue: OperationIssueRecord, opened: boolean): StagedOperationIssue => ({
      issue,
      opened,
      write: () => tx.set(issueRef, issue),
    });
    if (!existingSnap.exists) {
      return stage(
        {
          ...input,
          id: issueId,
          status: 'OPEN',
          actions: [],
          resolvedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        true,
      );
    }

    const existing = existingSnap.data() as OperationIssueRecord;
    const latestSnapshot = {
      ...this.snapshot(existing.latestSnapshot),
      ...this.snapshot(input.latestSnapshot),
    };
    if (options.keepClosed && existing.status !== 'OPEN') {
      // 닫힌 기록은 다시 열지 않고 알리지도 않는다. 상태·해결 경위는 그대로 둔다.
      return stage({ ...existing, latestSnapshot, updatedAt: now }, false);
    }
    return stage(
      {
        ...existing,
        ...input,
        id: issueId,
        status: 'OPEN',
        latestSnapshot,
        actions: existing.actions ?? [],
        resolvedAt: null,
        // 사람이 닫았던 경위는 다시 열린 기록의 것이 아니다. 이력은 resolutionHistory에 남는다.
        resolution: null,
        createdAt: existing.createdAt ?? now,
        updatedAt: now,
      },
      existing.status !== 'OPEN',
    );
  }

  /**
   * 새로 열린(또는 해결 뒤 다시 열린) 기록만 알린다. 같은 기록이 매분 합쳐질 때는 보내지 않는다.
   * 커밋된 뒤에만 부른다. 전송을 기다리지 않는다.
   * @param dedupeKey 원인이 같아 기록이 잇따라 열릴 수 있으면 함께 쓸 키를 준다. 같은 키는 30분에 한 번만 보낸다.
   */
  alertIfOpened(
    staged: Pick<StagedOperationIssue, 'issue' | 'opened'> | null | undefined,
    dedupeKey?: string,
  ): void {
    if (staged?.opened) void this.sendAlert(staged.issue, dedupeKey ?? `issue:${staged.issue.id}`);
  }

  /** 운영 알림이 설정돼 있는지. 꺼진 환경에서 전송을 기다리며 다시 시도하지 않게 먼저 본다. */
  get alertsEnabled(): boolean {
    return this.opsAlerts?.enabled ?? false;
  }

  /** 운영 기록 한 건을 알리고 실제로 나갔는지 돌려준다. 실패하면 호출자가 간격을 두고 다시 부른다. */
  async alertIssue(issue: OperationIssueRecord): Promise<boolean> {
    return this.sendAlert(issue);
  }

  private async sendAlert(issue: OperationIssueRecord, dedupeKey?: string): Promise<boolean> {
    if (!this.opsAlerts?.enabled) return false;
    const severity = issue['severity'];
    if (severity !== 'critical' && severity !== 'warning') return false;
    const title = typeof issue['title'] === 'string' ? issue['title'] : '운영 확인 필요';
    const message = typeof issue['message'] === 'string' ? issue['message'] : null;
    return this.opsAlerts.send({
      level: severity,
      title: `운영 확인: ${title}`,
      links: [orderAlertLink(issue['orderId'], OPS_ALERT_LINKS.operations)],
      lines: [
        ...(message ? [message] : []),
        `유형 ${textField(issue['type'], '-')}`,
        '판매자 앱 > 홈 "운영 확인"에서 보고 주문 화면에서 처리하세요.',
      ],
      ...(dedupeKey ? { dedupeKey } : {}),
    });
  }

  private snapshot(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  }
}
