import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AlertOnJobFailure } from '../common/job-failure-alert';
import { toFirestoreData } from '../common/firestore/firestore-data';
import { FirestoreService } from '../firestore/firestore.service';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OPS_ALERT_LINKS, orderAlertLink } from '../ops-alerts/ops-alert-links';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { PaymentsService } from '../payments/payments.service';
import { AligoClient, normalizeAligoRecipientPhone, type ProviderOutcome } from './aligo.client';
import { newAlimtalkResultCheck } from './alimtalk-result-check';
import {
  NOTIFICATION_DELIVERY_PROCESSING_LEASE_TTL_MS,
  notificationDeliveryLeaseExpiryMillis,
  notificationTimestampMillis,
} from './notification-delivery-lease';
import type { ApiNotificationTemplateCode } from './notification-templates';
import { textField } from '../common/text-field';

export type NotificationTemplateCode = ApiNotificationTemplateCode;

export type NotificationDeliveryStatus = 'PROCESSING' | 'SENT' | 'FAILED' | 'NEEDS_VERIFY';

/**
 * 멱등 키로 본 발송 상태. RETRY는 알리고에 닿지 않은 것이 확실해 다시 보낼 것, UNVERIFIED는 보내는 중이거나
 * 보냈는지 모르는 것, CLOSED는 보냈거나 실패로 끝나 사람에게 넘어간 것이다.
 */
export type NotificationDeliveryState = 'NONE' | 'RETRY' | 'UNVERIFIED' | 'CLOSED';

export { NOTIFICATION_DELIVERY_PROCESSING_LEASE_TTL_MS };

// legacy 공동구매 확정·취소 처리 lease. 같은 상품을 cron 중복 실행·조기 확정 트리거가
// 동시에 처리하지 않도록 처리 전에 트랜잭션으로 잡고, 성공하면 isProcessed로 닫는다.
// 처리 중 프로세스가 죽으면 만료 뒤 다음 실행이 다시 잡는다(하위 단계는 주문 트랜잭션·
// 환불 claim·알림 멱등 키로 반복해도 결과가 같다).
export const GROUP_BUY_PROCESSING_LEASE_TTL_MS = 5 * 60 * 1000;

const PROVIDER_OUTCOMES: readonly ProviderOutcome[] = ['ACCEPTED', 'REJECTED', 'UNKNOWN'];

function normalizeProviderOutcome(value: unknown, fallbackSuccess: boolean): ProviderOutcome {
  if (typeof value === 'string' && (PROVIDER_OUTCOMES as readonly string[]).includes(value)) {
    return value as ProviderOutcome;
  }
  return fallbackSuccess ? 'ACCEPTED' : 'REJECTED';
}

// provider 결과의 오류 분류를 알림 기록용 문자열로 정규화한다. 없으면 null.
function readProviderErrorClassification(raw: Record<string, unknown>): {
  errorClass: string | null;
  permanentErrorReason: string | null;
} {
  return {
    errorClass: normalizeNullableString(raw.errorClass),
    permanentErrorReason: normalizeNullableString(raw.permanentErrorReason),
  };
}

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// 알리고 계정·연결 수준 오류(모든 발송이 막힘)와 운영자가 할 일.
const ALIGO_ACCOUNT_FAILURE_GUIDE: Record<string, { title: string; action: string }> = {
  PROVIDER_UNREACHABLE: {
    title: '알리고 연결 실패',
    action: '고정 IP 중계 서버(Fixie)의 상태와 사용량, 알리고 장애를 확인하세요.',
  },
  INSUFFICIENT_BALANCE: { title: '알리고 잔액 부족', action: '알리고 관리자에서 충전하세요.' },
  UNAUTHORIZED_IP: {
    title: '알리고 허용 IP 아님',
    action: '서버 송신 IP(Fixie 프록시)가 알리고 허용 IP에 등록돼 있는지 확인하세요.',
  },
  AUTH_FAILED: { title: '알리고 인증 실패', action: 'ALIGO API 키·사용자 ID 설정을 확인하세요.' },
  SENDER_NOT_REGISTERED: {
    title: '발신번호 미등록',
    action: 'ALIGO_SENDER_PHONE이 알리고에 승인된 발신번호인지 확인하세요.',
  },
};

const RESEND_UNAVAILABLE_MESSAGE =
  '보낸 기록이 없어 문자로 다시 보낼 수 없어요. 전화로 알려 주세요.';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(FirestoreService)
    private readonly firestore: FirestoreService,
    @Inject(AligoClient)
    private readonly aligo: AligoClient,
    @Inject(forwardRef(() => PaymentsService))
    private readonly payments: PaymentsService,
    @Inject(OperationIssueWriterService)
    private readonly issueWriter: OperationIssueWriterService,
    @Optional() private readonly opsAlerts?: OpsAlertService,
  ) {}

  async getUserNotifications(userId: string) {
    // 최신 50건만 서버에서 읽는다(복합 인덱스 notifications: userId ASC, createdAt DESC 필요).
    // 알림 기록은 logNotification만 쓰고 항상 createdAt(Timestamp)을 넣는다.
    const snap = await this.firestore
      .collection('notifications')
      .where('userId', '==', userId)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();

    const items = snap.docs.map((d) => d.data());

    // total은 기존과 같이 반환한 건수(최대 50)다. 전체 알림 수가 아니다.
    return { items, total: items.length };
  }

  async updatePreferences(
    userId: string,
    preferences: Partial<Record<'alimtalk' | 'sms', boolean>>,
  ) {
    const ref = this.firestore.doc(`users/${userId}`);
    const current = await ref.get();
    const currentPreferences =
      (current.data()?.['notificationPreferences'] as Record<string, boolean> | undefined) ?? {};
    // 보내지 않은 채널(undefined)은 빼서 기존 설정을 그대로 둬요.
    const nextPreferences = {
      ...currentPreferences,
      ...toFirestoreData(preferences),
    };
    await ref.update({
      notificationPreferences: nextPreferences,
      updatedAt: this.firestore.Timestamp.now(),
    });
    const snap = await ref.get();
    return snap.data()!['notificationPreferences'] ?? {};
  }

  /**
   * @param options.retryUnreached 부른 쪽이 같은 멱등 키로 다시 부를 때만 켠다. 알리고에 닿지 않은 실패를 운영
   *   기록 없이 `RETRY`로 남긴다(기록을 열면 사람이 보낸 문자와 다음 자동 발송이 겹친다).
   */
  async sendToUser(
    userId: string,
    templateCode: NotificationTemplateCode,
    variables: Record<string, string>,
    orderId?: string,
    idempotencyKey?: string,
    options: { retryUnreached?: boolean } = {},
  ) {
    let leaseId: string | null = null;
    if (idempotencyKey) {
      leaseId = await this.claimNotificationDelivery({
        idempotencyKey,
        orderId: orderId ?? null,
        templateCode,
        userId,
      });
      if (!leaseId) {
        return;
      }
    }

    let observedOutcome: ProviderOutcome | null = null;
    let observedReceipt: string | null = null;
    let observedAttemptId: string | null = null;
    let unverifiedReported = false;
    // 보냈는지 알 수 없는 알림은 다시 보내지 않으므로 사람이 확인하게 남긴다. 한 번만 한다.
    const reportUnverified = async (notificationId: string | null) => {
      if (unverifiedReported) return;
      unverifiedReported = true;
      await this.reportUnverifiedNotice(orderId ?? null, templateCode, notificationId);
    };

    try {
      const orderSnap = orderId ? await this.firestore.doc(`orders/${orderId}`).get() : null;
      const userSnap = await this.firestore.doc(`users/${userId}`).get();
      const order = orderSnap?.exists ? orderSnap.data()! : null;
      const user = userSnap.exists ? userSnap.data()! : null;
      const phone = this.resolveRecipientPhone(userId, order, user);

      if (!phone) {
        if (orderId) {
          await this.createCustomerNoticeFailedIssue(orderId, templateCode, null);
        }
        await this.finishNotificationDelivery(idempotencyKey, 'FAILED', leaseId, {
          outcome: 'REJECTED',
          attemptId: null,
          providerReceipt: null,
        });
        return;
      }

      const raw = (await this.aligo.sendAlimtalk(phone, templateCode, variables)) as Record<
        string,
        unknown
      >;
      const fallbackSuccess = (raw as { success?: unknown })['success'] === true;
      const outcome = normalizeProviderOutcome(
        (raw as { outcome?: unknown })['outcome'],
        fallbackSuccess,
      );
      const providerReceipt =
        normalizeNullableString((raw as { providerReceipt?: unknown })['providerReceipt']);
      const attemptId =
        normalizeNullableString((raw as { attemptId?: unknown })['attemptId']) ?? randomUUID();
      const needsVerify =
        typeof (raw as { needsVerify?: unknown })['needsVerify'] === 'boolean'
          ? ((raw as { needsVerify?: boolean })['needsVerify'] as boolean)
          : outcome === 'UNKNOWN';
      const channel =
        ((raw as { channel?: unknown })['channel'] as string | null) ?? 'alimtalk';
      const message = textField((raw as { message?: unknown })['message']);
      const alimtalkAttempts = Number((raw as { alimtalkAttempts?: unknown })['alimtalkAttempts'] ?? 0);
      const smsAttempts = Number((raw as { smsAttempts?: unknown })['smsAttempts'] ?? 0);
      const errorMessage =
        typeof (raw as { errorMessage?: unknown })['errorMessage'] === 'string'
          ? ((raw as { errorMessage?: string })['errorMessage'] as string)
          : null;
      const classification = readProviderErrorClassification(raw);
      observedOutcome = outcome;
      observedReceipt = providerReceipt;
      observedAttemptId = attemptId;

      if (idempotencyKey && leaseId) {
        await this.recordDeliveryAttempt(idempotencyKey, leaseId, {
          outcome,
          providerReceipt,
          attemptId,
        });
      }

      if (raw['providerUnreachable'] === true && idempotencyKey && options.retryUnreached) {
        await this.finishNotificationDelivery(idempotencyKey, 'FAILED', leaseId, {
          outcome,
          providerReceipt,
          attemptId,
          retryUnreached: true,
        });
        await this.alertAccountLevelFailure('PROVIDER_UNREACHABLE', true);
        return;
      }

      const notificationStatus =
        outcome === 'ACCEPTED' ? 'sent' : outcome === 'UNKNOWN' ? 'pending' : 'failed';
      const notificationId = await this.logNotification({
        userId,
        orderId: orderId ?? null,
        channel,
        templateCode,
        variables,
        message,
        phone,
        status: notificationStatus,
        attemptCount: alimtalkAttempts + smsAttempts,
        errorMessage,
        ...classification,
        attemptId,
        providerReceipt,
        providerOutcome: outcome,
        needsVerify,
        idempotencyKey: idempotencyKey ?? null,
      });

      if (outcome === 'UNKNOWN') {
        await this.finishNotificationDelivery(idempotencyKey, 'NEEDS_VERIFY', leaseId, {
          outcome,
          providerReceipt,
          attemptId,
        });
        await reportUnverified(notificationId);
        return;
      }

      if (outcome === 'ACCEPTED') {
        await this.finishNotificationDelivery(idempotencyKey, 'SENT', leaseId, {
          outcome,
          providerReceipt,
          attemptId,
        });
        return;
      }

      await this.alertAccountLevelFailure(
        raw['providerUnreachable'] === true
          ? 'PROVIDER_UNREACHABLE'
          : classification.permanentErrorReason,
      );
      if (orderId) {
        await this.createCustomerNoticeFailedIssue(orderId, templateCode, notificationId);
      }
      await this.finishNotificationDelivery(idempotencyKey, 'FAILED', leaseId, {
        outcome,
        providerReceipt,
        attemptId,
      });
    } catch (error) {
      if (observedOutcome === 'ACCEPTED') {
        await this.finishNotificationDelivery(idempotencyKey, 'SENT', leaseId, {
          outcome: 'ACCEPTED',
          providerReceipt: observedReceipt,
          attemptId: observedAttemptId,
        }).catch(() => undefined);
        throw error;
      }
      if (observedOutcome === 'UNKNOWN') {
        await this.finishNotificationDelivery(idempotencyKey, 'NEEDS_VERIFY', leaseId, {
          outcome: 'UNKNOWN',
          providerReceipt: observedReceipt,
          attemptId: observedAttemptId,
        }).catch(() => undefined);
        await reportUnverified(null);
        throw error;
      }
      await this.finishNotificationDelivery(idempotencyKey, 'FAILED', leaseId).catch(
        () => undefined,
      );
      throw error;
    }
  }

  async readDeliveryState(idempotencyKey: string): Promise<NotificationDeliveryState> {
    const snap = await this.firestore
      .doc(`notificationDeliveries/${this.notificationDeliveryId(idempotencyKey)}`)
      .get();
    if (!snap.exists) return 'NONE';
    const delivery = snap.data()!;
    if (delivery['status'] === 'NEEDS_VERIFY' || delivery['status'] === 'PROCESSING') {
      return 'UNVERIFIED';
    }
    return delivery['status'] === 'FAILED' && delivery['retryUnreached'] === true
      ? 'RETRY'
      : 'CLOSED';
  }

  async resendSms(issue: Record<string, unknown>) {
    const snapshot = (issue['latestSnapshot'] as Record<string, unknown> | undefined) ?? {};
    const notificationId = snapshot['notificationId'];
    if (typeof notificationId !== 'string') {
      throw new ConflictException(RESEND_UNAVAILABLE_MESSAGE);
    }
    const notificationSnap = await this.firestore.doc(`notifications/${notificationId}`).get();
    if (!notificationSnap.exists) {
      throw new ConflictException(RESEND_UNAVAILABLE_MESSAGE);
    }
    const notification = notificationSnap.data()!;
    const phone = notification['phone'];
    const templateCode = notification['templateCode'];
    const variables = notification['variables'];
    if (
      typeof phone !== 'string' ||
      typeof templateCode !== 'string' ||
      !variables ||
      typeof variables !== 'object'
    ) {
      throw new ConflictException(RESEND_UNAVAILABLE_MESSAGE);
    }

    const raw = (await this.aligo.sendSms(
      phone,
      templateCode as NotificationTemplateCode,
      variables as Record<string, string>,
    )) as unknown as Record<string, unknown>;
    const fallbackSuccess = (raw as { success?: unknown })['success'] === true;
    const outcome = normalizeProviderOutcome(
      (raw as { outcome?: unknown })['outcome'],
      fallbackSuccess,
    );
    const providerReceipt = normalizeNullableString(
      (raw as { providerReceipt?: unknown })['providerReceipt'],
    );
    const attemptId =
      normalizeNullableString((raw as { attemptId?: unknown })['attemptId']) ?? randomUUID();
    const needsVerify =
      typeof (raw as { needsVerify?: unknown })['needsVerify'] === 'boolean'
        ? ((raw as { needsVerify?: boolean })['needsVerify'] as boolean)
        : outcome === 'UNKNOWN';
    const message = textField((raw as { message?: unknown })['message']);
    const smsAttempts = Number((raw as { smsAttempts?: unknown })['smsAttempts'] ?? 1);
    const errorMessage =
      typeof (raw as { errorMessage?: unknown })['errorMessage'] === 'string'
        ? ((raw as { errorMessage?: string })['errorMessage'] as string)
        : null;
    const classification = readProviderErrorClassification(raw);
    const originIdempotencyKey =
      typeof notification['idempotencyKey'] === 'string'
        ? notification['idempotencyKey']
        : null;
    await this.logNotification({
      userId: String(notification['userId']),
      orderId: (notification['orderId'] as string | null) ?? null,
      channel: outcome === 'ACCEPTED' ? 'sms' : 'sms',
      templateCode,
      variables: variables as Record<string, string>,
      message,
      phone,
      status: outcome === 'ACCEPTED' ? 'sent' : outcome === 'UNKNOWN' ? 'pending' : 'failed',
      attemptCount: smsAttempts,
      errorMessage,
      ...classification,
      attemptId,
      providerReceipt,
      providerOutcome: outcome,
      needsVerify,
      idempotencyKey: originIdempotencyKey,
      resendOfNotificationId: notificationId,
    });
    if (outcome === 'UNKNOWN') {
      throw new Error(
        errorMessage ??
          '문자 재발송 접수 여부를 확인할 수 없습니다. blind 재시도 없이 수동 확인이 필요합니다.',
      );
    }
    if (outcome !== 'ACCEPTED') {
      throw new Error(errorMessage ?? '문자 재발송에 실패했습니다.');
    }
    return {
      success: true,
      outcome,
      channel: 'sms' as const,
      message,
      alimtalkAttempts: 0,
      smsAttempts,
      providerReceipt,
      attemptId,
      needsVerify: false,
      errorMessage: undefined,
    };
  }

  async sendToGroupParticipants(
    productId: string,
    templateCode: NotificationTemplateCode,
    variables: Record<string, string>,
    idempotencyScope?: string,
  ) {
    const snap = await this.firestore
      .collection('orders')
      .where('productId', '==', productId)
      .get();

    // PENDING·CANCELLED·REVIEWED·CLOSED_UNDELIVERED(종료 상태) 제외 — CONFIRMED 이후 상태(PREPARING 등)도 포함
    // LEGACY-CONSUMER-CANCEL: exclusive cancellation ownership을 가진 RECRUITING 주문은
    // group broadcast(확정/미달 취소 등)에서 제외해 claim 무시 last-write-wins와 중복 알림을 방지한다.
    const terminalStatuses = ['PENDING', 'CANCELLED', 'REVIEWED', 'CLOSED_UNDELIVERED'];
    const promises = snap.docs
      .filter((doc) => !terminalStatuses.includes(doc.data()['status'] as string))
      .filter((doc) => !this.isLegacyCancellationOwned(doc.data() as Record<string, unknown>))
      .map((doc) =>
        this.sendToUser(
          doc.data()['userId'],
          templateCode,
          variables,
          doc.id,
          idempotencyScope ? `${idempotencyScope}:${doc.id}` : undefined,
        ),
      );
    await Promise.all(promises);
  }

  // 판매자(storeId 기준 ownerId 조회)에게 알림 발송
  async sendToStoreOwner(
    storeId: string,
    templateCode: NotificationTemplateCode,
    variables: Record<string, string>,
    orderId?: string,
    idempotencyKey?: string,
  ) {
    const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
    if (!storeSnap.exists) return;

    const ownerId = storeSnap.data()!['ownerId'] as string | undefined;
    if (!ownerId) return;

    await this.sendToUser(ownerId, templateCode, variables, orderId, idempotencyKey);
  }

  // ── 선착순 마감: targetQuantity 도달 시 즉시 확정 ──
  async processGroupBuyEarlyConfirm(productId: string) {
    await this.processGroupBuyWithLease(productId, (gc) => this.confirmGroupBuy(productId, gc));
  }

  // ── 스케줄러: 공동구매 자동 확정·취소 (매 1분) ──
  // isProcessed: true인 항목은 쿼리에서 제외하고, 처리 직전 트랜잭션 lease로 중복 처리를 막는다.
  @Cron(CronExpression.EVERY_MINUTE)
  @AlertOnJobFailure('공동구매 마감')
  async processGroupBuyDeadlines() {
    const now = new Date();

    const expiredSnap = await this.firestore
      .collection('groupProductConfig')
      .where('recruitDeadline', '<=', this.firestore.Timestamp.fromDate(now))
      .where('isProcessed', '==', false)
      .get();

    const promises = expiredSnap.docs.map(async (gcDoc) => {
      const productId = (gcDoc.data()['productId'] as string | undefined) ?? gcDoc.id;
      // 확정·취소 판단은 lease를 잡은 트랜잭션의 최신 값으로 한다.
      await this.processGroupBuyWithLease(productId, async (gc) => {
        if ((gc['currentQuantity'] as number) >= (gc['minQuantity'] as number)) {
          await this.confirmGroupBuy(productId, gc);
        } else {
          await this.cancelGroupBuyLack(productId, gc);
        }
      });
    });

    await Promise.all(promises);
  }

  // ── 스케줄러: 마감 2시간 전 알림 (매 10분) ──
  @Cron('*/10 * * * *')
  @AlertOnJobFailure('공동구매 마감 임박 안내')
  async notifyDeadlineSoon() {
    const in2h = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const in2h10 = new Date(Date.now() + 2 * 60 * 60 * 1000 + 10 * 60 * 1000);

    const snap = await this.firestore
      .collection('groupProductConfig')
      .where('recruitDeadline', '>=', this.firestore.Timestamp.fromDate(in2h))
      .where('recruitDeadline', '<=', this.firestore.Timestamp.fromDate(in2h10))
      .where('isProcessed', '==', false)
      .get();

    for (const doc of snap.docs) {
      const gc = doc.data();
      const productSnap = await this.firestore.doc(`products/${gc['productId']}`).get();
      const productName = productSnap.data()?.['name'] ?? '';

      // cron 중복 실행에도 참여 주문당 1회만 보낸다.
      await this.sendToGroupParticipants(
        gc['productId'],
        'GROUP_DEADLINE_SOON',
        {
          productName,
          currentQuantity: String(gc['currentQuantity']),
          minQuantity: String(gc['minQuantity']),
          remaining: String((gc['minQuantity'] as number) - (gc['currentQuantity'] as number)),
        },
        `group-deadline-soon:${gc['productId']}`,
      );
    }
  }

  // ────────────────────────────────────────────────────────────
  // Private helpers
  // ────────────────────────────────────────────────────────────

  /**
   * groupProductConfig 1건의 처리 권한을 트랜잭션으로 잡은 뒤 work를 실행한다. 이미 처리됐거나
   * 다른 실행이 유효한 lease를 가지고 있으면 아무것도 하지 않는다. 성공하면 같은 lease를 가진
   * 경우에만 isProcessed를 기록하고, 실패하면 lease를 풀어 다음 실행이 다시 처리하게 한다.
   */
  private async processGroupBuyWithLease(
    productId: string,
    work: (gc: Record<string, unknown>) => Promise<void>,
  ): Promise<void> {
    const claim = await this.claimGroupBuyProcessing(productId);
    if (!claim) return;
    try {
      await work(claim.gc);
    } catch (error) {
      await this.finishGroupBuyProcessing(productId, claim.leaseId, false).catch(() => undefined);
      throw error;
    }
    await this.finishGroupBuyProcessing(productId, claim.leaseId, true);
  }

  private async claimGroupBuyProcessing(
    productId: string,
  ): Promise<{ leaseId: string; gc: Record<string, unknown> } | null> {
    const ref = this.firestore.doc(`groupProductConfig/${productId}`);
    const leaseId = randomUUID();
    // 커밋된 시도의 반환값만으로 결정한다(재시도된 트랜잭션의 중간 판단이 새지 않게).
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return null;
      const gc = snapshot.data() as Record<string, unknown>;
      if (gc['isProcessed'] === true) return null;
      const lease = gc['processingLease'] as
        | { id?: unknown; expiresAt?: unknown }
        | null
        | undefined;
      if (
        lease &&
        typeof lease.id === 'string' &&
        typeof lease.expiresAt === 'number' &&
        lease.expiresAt > Date.now()
      ) {
        return null;
      }
      transaction.update(ref, {
        processingLease: {
          id: leaseId,
          expiresAt: Date.now() + GROUP_BUY_PROCESSING_LEASE_TTL_MS,
        },
      });
      return { leaseId, gc };
    });
  }

  private async finishGroupBuyProcessing(
    productId: string,
    leaseId: string,
    succeeded: boolean,
  ): Promise<void> {
    const ref = this.firestore.doc(`groupProductConfig/${productId}`);
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return;
      const lease = (snapshot.data() as Record<string, unknown>)['processingLease'] as
        | { id?: unknown }
        | null
        | undefined;
      if (lease?.id !== leaseId) return;
      transaction.update(
        ref,
        succeeded ? { isProcessed: true, processingLease: null } : { processingLease: null },
      );
    });
  }

  private isLegacyCancellationOwned(order: Record<string, unknown> | null | undefined) {
    const status = (order?.['cancellation'] as Record<string, unknown> | undefined)?.[
      'status'
    ] as string | undefined;
    return (
      status === 'REFUNDING' ||
      status === 'LOCAL_PENDING' ||
      status === 'LOCAL_FAILED' ||
      status === 'REFUND_FAILED'
    );
  }

  private async confirmGroupBuy(productId: string, gc: Record<string, unknown>) {
    const ordersSnap = await this.firestore
      .collection('orders')
      .where('productId', '==', productId)
      .where('status', '==', 'RECRUITING')
      .get();

    if (ordersSnap.empty) return;

    const now = this.firestore.Timestamp.now();
    // LEGACY-CONSUMER-CANCEL: consumer cancellation claim을 무시하고 CONFIRMED로 덮어쓰지 않는다.
    // snapshot 사전 필터 + transaction fresh 재확인으로 race loser overwrite를 차단한다.
    await Promise.all(
      ordersSnap.docs.map(async (d) => {
        if (this.isLegacyCancellationOwned(d.data())) return;
        await this.firestore.runTransaction(async (tx) => {
          const fresh = await tx.get(d.ref);
          if (!fresh.exists) return;
          const freshOrder = fresh.data() as Record<string, unknown>;
          if (freshOrder['status'] !== 'RECRUITING') return;
          if (this.isLegacyCancellationOwned(freshOrder)) return;
          tx.update(d.ref, { status: 'CONFIRMED', updatedAt: now });
        });
      }),
    );

    const productSnap = await this.firestore.doc(`products/${productId}`).get();
    const productName = productSnap.data()?.['name'] ?? '';
    const storeId = productSnap.data()?.['storeId'] as string | undefined;

    // 소비자 전체 알림 — 재처리·중복 실행에도 참여 주문당 1회
    await this.sendToGroupParticipants(
      productId,
      'GROUP_CONFIRMED',
      {
        productName,
        minQuantity: String(gc['minQuantity']),
        groupDeliveryDate: String(gc['groupDeliveryDate']),
      },
      `group-buy:${productId}:GROUP_CONFIRMED`,
    );

    // 판매자 알림
    if (storeId) {
      await this.sendToStoreOwner(
        storeId,
        'SELLER_GROUP_CONFIRMED',
        {
          productName,
          currentQuantity: String(gc['currentQuantity']),
        },
        undefined,
        `group-buy:${productId}:SELLER_GROUP_CONFIRMED`,
      );
    }
  }

  private async cancelGroupBuyLack(productId: string, gc: Record<string, unknown>) {
    const ordersSnap = await this.firestore
      .collection('orders')
      .where('productId', '==', productId)
      .where('status', '==', 'RECRUITING')
      .get();

    if (ordersSnap.empty) return;

    const reason = '목표 수량 미달성으로 취소';
    const now = this.firestore.Timestamp.now();

    // LEGACY-CONSUMER-CANCEL: consumer가 exclusive ownership을 획득한 주문은
    // system refund/status 대상에서 제외한다. payment claim이 PortOne 중복을 막지만
    // status last-write-wins와 cancelReason 덮어쓰기를 transaction으로 차단한다.
    const candidates = ordersSnap.docs.filter(
      (doc) => !this.isLegacyCancellationOwned(doc.data() as Record<string, unknown>),
    );
    if (candidates.length === 0) return;

    // LEGACY-GROUP-CANCEL-NOTIFICATION: 상태 변경 전에 취소 대상 participant snapshot을
    // 확정한다. CANCELLED 전환 뒤에는 sendToGroupParticipants의 terminal filtering에
    // 걸려 사라지므로, consumer 알림 recipient 집합을 상태 변경 전에 보존한다.
    const cancellationTargets = candidates.map((doc) => ({
      orderId: doc.id,
      userId: doc.data()['userId'] as string,
    }));

    await Promise.all(
      candidates.map((doc) => this.payments.processRefundByOrderId(doc.id, reason)),
    );

    const cancelledOrderIds = new Set<string>();
    await Promise.all(
      candidates.map(async (d) => {
        // 충돌로 버려진 시도의 판단은 쓰지 않는다. 커밋된 콜백이 돌려준 값만 따른다.
        const cancelled = await this.firestore.runTransaction(async (tx): Promise<boolean> => {
          const fresh = await tx.get(d.ref);
          if (!fresh.exists) return false;
          const freshOrder = fresh.data() as Record<string, unknown>;
          // 취소를 저장한 뒤 답을 잃고 다시 도는 중이면 이미 미달로 취소돼 있다. 다른 서버가 같은 까닭으로 취소했어도
          // 안내의 멱등 키가 같아 한 번만 간다.
          if (freshOrder['status'] === 'CANCELLED' && freshOrder['cancelReason'] === reason) return true;
          if (freshOrder['status'] !== 'RECRUITING') return false;
          if (this.isLegacyCancellationOwned(freshOrder)) return false;
          tx.update(d.ref, { status: 'CANCELLED', cancelReason: reason, updatedAt: now });
          return true;
        });
        if (cancelled) cancelledOrderIds.add(d.id);
      }),
    );

    const productSnap = await this.firestore.doc(`products/${productId}`).get();
    const productName = productSnap.data()?.['name'] ?? '';
    const storeId = productSnap.data()?.['storeId'] as string | undefined;

    // 소비자 알림 — 취소 대상 participant snapshot을 기준으로 consumer GROUP_CANCELLED_LACK를
    // 정확히 1회 전달한다. sendToGroupParticipants의 terminal filtering은 다른 template에
    // 그대로 유지한다.
    await this.sendToExplicitParticipants(
      cancellationTargets.filter((target) => cancelledOrderIds.has(target.orderId)),
      'GROUP_CANCELLED_LACK',
      { productName },
      `group-buy:${productId}:GROUP_CANCELLED_LACK`,
    );

    // 판매자 알림
    if (storeId) {
      await this.sendToStoreOwner(
        storeId,
        'SELLER_GROUP_CANCELLED_LACK',
        {
          productName,
          currentQuantity: String(gc['currentQuantity']),
          minQuantity: String(gc['minQuantity']),
        },
        undefined,
        `group-buy:${productId}:SELLER_GROUP_CANCELLED_LACK`,
      );
    }
  }

  // 취소 대상 participant snapshot 등 명시적 recipient 집합에 직접 전달한다.
  // sendToGroupParticipants의 terminal filtering은 다른 template에 그대로 유지하고,
  // 취소 알림만 snapshot 기준으로 우회 전달하기 위해 사용한다.
  private async sendToExplicitParticipants(
    recipients: readonly { userId: string; orderId: string }[],
    templateCode: NotificationTemplateCode,
    variables: Record<string, string>,
    idempotencyScope?: string,
  ) {
    await Promise.all(
      recipients.map((recipient) =>
        this.sendToUser(
          recipient.userId,
          templateCode,
          variables,
          recipient.orderId,
          idempotencyScope ? `${idempotencyScope}:${recipient.orderId}` : undefined,
        ),
      ),
    );
  }

  private async logNotification(data: {
    userId: string;
    orderId: string | null;
    channel: string;
    templateCode: string;
    variables: Record<string, string>;
    message: string;
    phone: string;
    status: string;
    attemptCount: number;
    errorMessage: string | null;
    errorClass?: string | null;
    permanentErrorReason?: string | null;
    attemptId?: string | null;
    providerReceipt?: string | null;
    providerOutcome?: ProviderOutcome | null;
    needsVerify?: boolean;
    idempotencyKey?: string | null;
    resendOfNotificationId?: string | null;
  }) {
    const id = randomUUID();
    await this.firestore.doc(`notifications/${id}`).set({
      id,
      ...data,
      errorClass: data.errorClass ?? null,
      permanentErrorReason: data.permanentErrorReason ?? null,
      attemptId: data.attemptId ?? null,
      providerReceipt: data.providerReceipt ?? null,
      providerOutcome: data.providerOutcome ?? null,
      needsVerify: data.needsVerify ?? false,
      idempotencyKey: data.idempotencyKey ?? null,
      resendOfNotificationId: data.resendOfNotificationId ?? null,
      // 접수는 전달이 아니다. 실제 결과는 NoticeWatchService가 나중에 조회해 여기에 적는다.
      resultCheck: newAlimtalkResultCheck({
        accepted: data.providerOutcome === 'ACCEPTED',
        channel: data.channel,
        providerReceipt: data.providerReceipt ?? null,
        nowMs: Date.now(),
      }),
      fcmToken: null,
      sentAt: data.status === 'sent' ? this.firestore.Timestamp.now() : null,
      createdAt: this.firestore.Timestamp.now(),
    });
    return id;
  }

  private async claimNotificationDelivery(input: {
    idempotencyKey: string;
    orderId: string | null;
    templateCode: NotificationTemplateCode;
    userId: string;
  }): Promise<string | null> {
    const ref = this.firestore.doc(
      `notificationDeliveries/${this.notificationDeliveryId(input.idempotencyKey)}`,
    );
    const leaseId = randomUUID();
    // 다른 서버와 겹쳐 버려진 시도는 소유를 얻지 못했다. 커밋된 콜백이 돌려준 값만 따른다.
    return this.firestore.runTransaction(async (transaction): Promise<string | null> => {
      const snapshot = await transaction.get(ref);
      const data = snapshot.exists
        ? (snapshot.data() as Record<string, unknown>)
        : null;
      const status = (data?.['status'] as string | null | undefined) ?? null;
      // SENT is provider-accepted terminal (not device DELIVERED). Never re-dispatch.
      if (status === 'SENT') return null;
      // NEEDS_VERIFY requires manual verification. Lease expiry alone must not
      // trigger blind provider redispatch.
      if (status === 'NEEDS_VERIFY') return null;
      if (data?.['needsVerify'] === true) return null;
      // ACCEPTED observed but SENT finalize not yet durable (e.g. crash between
      // receipt record and SENT finish). Do not blind-resend; wait for manual
      // verification instead of treating as retryable.
      if (data?.['lastOutcome'] === 'ACCEPTED') return null;
      const now = this.firestore.Timestamp.now();
      const nowMillis = notificationTimestampMillis(now);
      if (!Number.isFinite(nowMillis)) return null;
      if (status === 'PROCESSING') {
        const expiryMillis = notificationDeliveryLeaseExpiryMillis(data);
        // Active lease blocks reclaim. Expired lease (or legacy doc without a
        // parseable expiry, treated as expired to avoid a permanent lock) may
        // be reclaimed with a fresh lease identity.
        if (Number.isFinite(expiryMillis) && expiryMillis > nowMillis) {
          // 저장한 뒤 답을 잃고 다시 도는 중이면 방금 이 호출이 맡은 기록이다.
          return data?.['leaseId'] === leaseId ? leaseId : null;
        }
      }
      const leaseExpiresAt = new Date(
        nowMillis + NOTIFICATION_DELIVERY_PROCESSING_LEASE_TTL_MS,
      ).toISOString();
      const previousAttempt = typeof data?.['attempt'] === 'number' ? data['attempt'] : 0;
      transaction.set(
        ref,
        {
          idempotencyKey: input.idempotencyKey,
          orderId: input.orderId,
          templateCode: input.templateCode,
          userId: input.userId,
          status: 'PROCESSING',
          leaseId,
          leaseExpiresAt,
          attempt: previousAttempt + 1,
          lastAttemptId: null,
          providerReceipt: null,
          lastOutcome: null,
          needsVerify: false,
          updatedAt: now,
          createdAt: snapshot.exists ? (data?.['createdAt'] ?? now) : now,
        },
        { merge: true },
      );
      return leaseId;
    });
  }

  private async recordDeliveryAttempt(
    idempotencyKey: string | undefined,
    leaseId: string | null | undefined,
    detail: {
      outcome: ProviderOutcome;
      providerReceipt: string | null;
      attemptId: string | null;
    },
  ): Promise<boolean> {
    if (!idempotencyKey) return false;
    if (typeof leaseId !== 'string' || leaseId.length === 0) return false;
    const ref = this.firestore.doc(
      `notificationDeliveries/${this.notificationDeliveryId(idempotencyKey)}`,
    );
    let recorded = false;
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return;
      const data = snapshot.data() as Record<string, unknown>;
      if (data?.['status'] !== 'PROCESSING') return;
      if (data?.['leaseId'] !== leaseId) return;
      transaction.set(
        ref,
        {
          lastAttemptId: detail.attemptId,
          providerReceipt: detail.providerReceipt,
          lastOutcome: detail.outcome,
          needsVerify: detail.outcome === 'UNKNOWN',
          updatedAt: this.firestore.Timestamp.now(),
        },
        { merge: true },
      );
      recorded = true;
    });
    return recorded;
  }

  private async finishNotificationDelivery(
    idempotencyKey: string | undefined,
    status: 'SENT' | 'FAILED' | 'NEEDS_VERIFY',
    leaseId?: string | null,
    detail?: {
      outcome?: ProviderOutcome | null;
      providerReceipt?: string | null;
      attemptId?: string | null;
      retryUnreached?: boolean;
    },
  ): Promise<void> {
    if (!idempotencyKey) return;
    if (typeof leaseId !== 'string' || leaseId.length === 0) return;
    const ref = this.firestore.doc(
      `notificationDeliveries/${this.notificationDeliveryId(idempotencyKey)}`,
    );
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return;
      const data = snapshot.data() as Record<string, unknown>;
      if (data?.['status'] !== 'PROCESSING') return;
      if (data?.['leaseId'] !== leaseId) return;
      const now = this.firestore.Timestamp.now();
      const patch: Record<string, unknown> = {
        status,
        updatedAt: now,
        completedAt: status === 'SENT' ? now : null,
        needsVerify: status === 'NEEDS_VERIFY',
        retryUnreached: detail?.retryUnreached === true,
      };
      if (detail) {
        patch['lastAttemptId'] = detail.attemptId ?? null;
        patch['providerReceipt'] = detail.providerReceipt ?? null;
        patch['lastOutcome'] =
          detail.outcome ?? (status === 'SENT' ? 'ACCEPTED' : status === 'NEEDS_VERIFY' ? 'UNKNOWN' : 'REJECTED');
      } else if (data?.['lastOutcome'] == null) {
        patch['lastOutcome'] =
          status === 'SENT' ? 'ACCEPTED' : status === 'NEEDS_VERIFY' ? 'UNKNOWN' : 'REJECTED';
      }
      transaction.set(ref, patch, { merge: true });
    });
  }

  private notificationDeliveryId(idempotencyKey: string): string {
    return createHash('sha256').update(idempotencyKey).digest('hex');
  }

  // 알리고 계정 문제는 모든 고객 알림을 막으므로 주문 단위 기록과 별도로 바로 알린다.
  private async alertAccountLevelFailure(reason: string | null | undefined, willRetry = false) {
    if (!reason || !this.opsAlerts?.enabled) return;
    const guide = ALIGO_ACCOUNT_FAILURE_GUIDE[reason];
    if (!guide) return;
    await this.opsAlerts.send({
      level: 'critical',
      title: `알림톡 발송 막힘: ${guide.title}`,
      lines: [
        guide.action,
        '고객 알림이 모두 실패하고 있을 수 있습니다.',
        ...(willRetry ? ['이 안내는 10분마다 다시 보내요. 계속 안 되면 운영 확인에 올려요.'] : []),
      ],
      links: [OPS_ALERT_LINKS.operations],
      dedupeKey: `aligo-account:${reason}`,
      dedupeWindowMs: 60 * 60_000,
    });
  }

  private async createCustomerNoticeFailedIssue(
    orderId: string,
    templateCode: NotificationTemplateCode,
    notificationId: string | null,
  ) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    const order = orderSnap.exists ? orderSnap.data()! : {};
    await this.issueWriter.createOrMergeIssue({
      storeId: (order['storeId'] as string | undefined) ?? '',
      orderId,
      paymentId: null,
      type: 'CUSTOMER_NOTICE_FAILED',
      status: 'OPEN',
      severity: 'warning',
      title: '고객 안내 최종 실패',
      message: notificationId
        ? '알림톡과 문자가 모두 실패했어요. 문자로 다시 보내거나 전화로 알려 주세요.'
        : '안내를 받을 휴대폰 번호가 없어 보내지 못했어요. 주문과 고객 정보를 확인해 주세요.',
      idempotencyKey: `customer-notice-failed:${orderId}:${templateCode}`,
      latestSnapshot: {
        orderStatus: order['status'] ?? null,
        templateCode,
        notificationId,
        failureStage: 'sms_fallback',
      },
    });
  }

  /**
   * 보냈는지 확인할 수 없는 고객 알림을 운영 기록으로 연다(기록이 열리면 텔레그램이 간다). 주문이 없거나
   * 기록을 남기지 못하면 텔레그램으로 바로 알린다. 같은 멱등 키로는 다시 시도되지 않으므로 throw하지 않는다.
   */
  async reportUnverifiedNotice(
    orderId: string | null,
    templateCode: string,
    notificationId: string | null,
  ): Promise<void> {
    if (orderId) {
      try {
        const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
        const order = orderSnap.exists ? orderSnap.data()! : {};
        await this.issueWriter.createOrMergeIssue({
          storeId: (order['storeId'] as string | undefined) ?? '',
          orderId,
          paymentId: null,
          type: 'CUSTOMER_NOTICE_FAILED',
          status: 'OPEN',
          severity: 'warning',
          title: '고객 안내 확인 필요',
          message: notificationId
            ? '고객 알림을 보냈는지 확인할 수 없어요. 알리고 전송 내역을 보고, 안 갔으면 문자로 다시 보내거나 전화로 알려 주세요.'
            : '고객 알림을 보냈는지 확인할 수 없어요. 알리고 전송 내역을 보고, 안 갔으면 전화로 알려 주세요.',
          idempotencyKey: `customer-notice-failed:${orderId}:${templateCode}`,
          latestSnapshot: {
            orderStatus: order['status'] ?? null,
            templateCode,
            notificationId,
            failureStage: 'delivery_unknown',
          },
        });
        return;
      } catch (error) {
        this.logger.error(
          `확인이 필요한 고객 알림을 기록하지 못했습니다 (orderId=${orderId}, ${templateCode}, error=${error instanceof Error ? error.name : 'unknown'})`,
        );
      }
    }
    if (!this.opsAlerts?.enabled) return;
    await this.opsAlerts.send({
      level: 'warning',
      title: '고객 안내 확인 필요',
      lines: [
        '고객 알림을 보냈는지 확인할 수 없어요.',
        `알림 ${templateCode}`,
        '알리고 전송 내역을 확인하세요.',
      ],
      links: [orderAlertLink(orderId, OPS_ALERT_LINKS.operations)],
      dedupeKey: `notice-unverified:${orderId ?? '-'}:${templateCode}`,
    });
  }

  private resolveRecipientPhone(
    userId: string,
    order: Record<string, unknown> | null,
    user: Record<string, unknown> | null,
  ): string | null {
    // 단일 휴대폰 번호로 정규화되는 값만 수신번호로 쓴다. 주문 배송 연락처가 비었거나
    // 휴대폰 형식이 아니면 주문자 본인의 프로필 연락처로 대체한다.
    if (order?.['userId'] === userId) {
      const deliveryPhone = normalizeAligoRecipientPhone(order['deliveryPhone']);
      if (deliveryPhone) return deliveryPhone;
    }
    return normalizeAligoRecipientPhone(user?.['phone']);
  }
}
