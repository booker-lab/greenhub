import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AlertOnJobFailure } from '../common/job-failure-alert';
import { acquireJobLease, completeJobLease, seoulDailySlotKey } from '../common/job-lease';
import { FirestoreService } from '../firestore/firestore.service';
import { StorageService } from '../firestore/storage.service';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { textField } from '../common/text-field';
import { findUnrefundedPaymentInTransaction } from '../orders/_lib/unrefunded-payment';
import {
  decideRequestNoteRetention,
  hasOpenRefundClaim,
  REQUEST_NOTE_RETENTION_DAYS,
  type RequestNoteDecision,
} from './request-note-retention';

type RetentionPurpose = 'DELIVERY_PHOTO' | 'MARKETING_CONSENT' | 'LEGAL_ORDER' | 'LEGAL_DISPUTE';

type RetentionMetadata = Record<string, unknown>;

interface StorageDeletionAdapter {
  deleteObject(path: string): Promise<void>;
}

interface RetentionPolicy {
  collection: string;
  expiresAt: (basisAt: Date) => Date;
  allowedMetadata: ReadonlySet<string>;
}

interface RetentionDocumentSnapshot {
  data(): RetentionMetadata;
  ref: unknown;
}

interface RetentionQuerySnapshot {
  docs: RetentionDocumentSnapshot[];
  empty: boolean;
}

interface NotificationPurgeQuery {
  limit(count: number): { get(): Promise<RetentionQuerySnapshot> };
}

interface RetentionBatch {
  delete(ref: unknown): RetentionBatch;
  commit(): Promise<unknown>;
}

interface RetentionTransaction {
  set(ref: unknown, data: RetentionMetadata): void;
}

interface LegalHoldTransaction {
  get(refOrQuery: unknown): Promise<unknown>;
  update(ref: unknown, data: RetentionMetadata): unknown;
}

interface RequestNoteDocument {
  id: string;
  data(): RetentionMetadata;
}

interface RequestNoteQuery {
  limit(count: number): RequestNoteQuery;
  startAfter(cursor: RequestNoteDocument): RequestNoteQuery;
  get(): Promise<{ docs: RequestNoteDocument[] }>;
}

interface RequestNoteTransaction {
  get(refOrQuery: unknown): Promise<unknown>;
  update(ref: unknown, data: RetentionMetadata): unknown;
}

/** 요청사항 정리 결과. 건수만 담는다(주문 식별자·요청사항 내용 없음). */
interface RequestNoteClearResult {
  /** 요청사항이 남아 있어 읽은 주문 수 */
  scannedCount: number;
  clearedCount: number;
  /** 90일이 지났지만 취소·환불이 끝나지 않았거나 분쟁·보존 보류가 있어 남긴 수 */
  blockedCount: number;
  /** 끝난 시각을 읽을 수 없어 남긴 수 */
  unreadableCount: number;
  /** 확인하거나 지우다 실패해 다음 날 다시 볼 수 */
  failedCount: number;
}

/** 객체 삭제 결과. 이미 없는 객체(NOT_FOUND)는 삭제된 것으로 본다. */
type StorageDeleteOutcome = 'DELETED' | 'NOT_FOUND' | 'FAILED';

/** 삭제 실패 원인. 오류 메시지·경로는 담지 않고 오류 종류와 코드만 남긴다. */
interface StorageDeleteFailureCause {
  errorName: string;
  errorCode: string | null;
}

const RETENTION_BATCH_SIZE = 450;
const RETENTION_PURGE_JOB_NAME = 'retention-scheduled-purge';
const RETENTION_PURGE_LEASE_TTL_MS = 2 * 60 * 60 * 1000;
const STORAGE_DELETE_ATTEMPTS = 3;
/** 배송 사진 보관 기간. 사진을 주문에 연결한 시각 기준(배송 완료와 거의 같은 때다). */
export const DELIVERY_PHOTO_RETENTION_DAYS = 90;
/** 알림 발송 기록(`notifications`, 받는 사람 전화·본문 포함) 보관 기간. 생성 시각 기준. */
export const NOTIFICATION_RETENTION_DAYS = 90;
/** 한 번의 정기 파기에서 지우는 알림 기록 상한. 남으면 다음 날 이어서 지운다. */
const NOTIFICATION_PURGE_MAX_BATCHES = 20;
/**
 * 손님이 로그인 없이 남기는 찾는 상품 제안(`productRequests`, 상품 이름 60자만, 개인정보 없음) 보관 기간.
 * 판매자 화면은 최신 200개만 보이고 계절 상품이라 반년 지난 제안은 쓰지 않는다. 공개 쓰기라 정리하지
 * 않으면 끝없이 쌓이므로 생성 시각 기준으로 지운다(2026-11-28 야간 감사 AUTHZ-3·PERF 후속).
 */
export const PRODUCT_REQUEST_RETENTION_DAYS = 180;
const SAFE_RECORD_ID_PATTERN = /^[A-Za-z0-9:_-]{1,160}$/;
const SAFE_ERROR_TOKEN_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const SAFE_ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

const RETENTION_POLICIES: Record<RetentionPurpose, RetentionPolicy> = {
  DELIVERY_PHOTO: {
    collection: 'deliveryPhotoRecords',
    expiresAt: (basisAt) => addUtcDays(basisAt, DELIVERY_PHOTO_RETENTION_DAYS),
    allowedMetadata: new Set(['orderId', 'photoId', 'storeId', 'disputeStatus', 'legalHold']),
  },
  MARKETING_CONSENT: {
    collection: 'marketingConsentLogs',
    expiresAt: (basisAt) => addUtcYears(basisAt, 3),
    allowedMetadata: new Set([
      'orderId',
      'userId',
      'agreed',
      'policyVersion',
      'channels',
      'recordType',
    ]),
  },
  LEGAL_ORDER: {
    collection: 'legalOrderRecords',
    expiresAt: (basisAt) => addUtcYears(basisAt, 5),
    allowedMetadata: new Set([
      'orderId',
      'paymentId',
      'storeId',
      'userId',
      'recordTypes',
      'amount',
      'payMethod',
      'orderStatus',
      'paymentStatus',
      'legalHold',
    ]),
  },
  LEGAL_DISPUTE: {
    collection: 'legalDisputeRecords',
    expiresAt: (basisAt) => addUtcYears(basisAt, 3),
    allowedMetadata: new Set([
      'orderId',
      'paymentId',
      'storeId',
      'userId',
      'recordTypes',
      'amount',
      'orderStatus',
      'paymentStatus',
      'disputeStatus',
      'legalHold',
    ]),
  },
};

const RETENTION_COLLECTIONS = Object.values(RETENTION_POLICIES).map(({ collection }) => collection);

/** 보존 보류를 걸 수 있는 주문 연결 보관 기록 컬렉션(마케팅 동의 기록은 주문 분쟁 증빙이 아니다). */
const LEGAL_HOLD_COLLECTIONS = Object.values(RETENTION_POLICIES)
  .filter(({ allowedMetadata }) => allowedMetadata.has('legalHold'))
  .map(({ collection }) => collection);

function addUtcDays(value: Date, days: number): Date {
  const result = new Date(value.getTime());
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function addUtcYears(value: Date, years: number): Date {
  const result = new Date(value.getTime());
  result.setUTCFullYear(result.getUTCFullYear() + years);
  return result;
}

function safeErrorToken(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value)) return String(value);
  if (typeof value === 'string' && SAFE_ERROR_TOKEN_PATTERN.test(value)) return value;
  return null;
}

type StorageErrorShape = {
  name?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  response?: { status?: unknown } | null;
};

function describeErrorCause(error: unknown): StorageDeleteFailureCause {
  if (typeof error !== 'object' || error === null) {
    return { errorName: typeof error, errorCode: null };
  }
  const shape = error as StorageErrorShape;
  // Storage SDK 오류(ApiError)는 name이 'Error'로 남아 있어 클래스 이름을 쓴다.
  const name =
    shape.name === 'Error' || shape.name === undefined ? error.constructor?.name : shape.name;
  return {
    errorName: safeErrorToken(name) ?? 'UnknownError',
    errorCode:
      safeErrorToken(shape.code) ??
      safeErrorToken(shape.status) ??
      safeErrorToken(shape.statusCode) ??
      safeErrorToken(shape.response?.status),
  };
}

function isStorageNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const shape = error as StorageErrorShape;
  if (shape.code === 'NOT_FOUND') return true;
  return [shape.code, shape.status, shape.statusCode, shape.response?.status].some(
    (value) => value === 404 || value === '404',
  );
}

@Injectable()
export class RetentionService {
  private readonly retentionLogger = new Logger(RetentionService.name);

  constructor(
    private readonly firestore: FirestoreService,
    @Inject(StorageService)
    private readonly storage: StorageDeletionAdapter,
    private readonly issueWriter: OperationIssueWriterService,
  ) {}

  async saveRecord(input: {
    id: string;
    purpose: RetentionPurpose;
    basisAt: Date;
    storagePath?: string;
    metadata?: RetentionMetadata;
    transaction?: RetentionTransaction;
  }): Promise<RetentionMetadata> {
    const policy = RETENTION_POLICIES[input.purpose];
    this.assertRecordId(input.id);
    this.assertAllowedMetadata(policy, input.metadata ?? {});
    const expiresAt = this.firestore.Timestamp.fromDate(policy.expiresAt(input.basisAt));
    const data = {
      ...(input.metadata ?? {}),
      purpose: input.purpose,
      basisAt: this.firestore.Timestamp.fromDate(input.basisAt),
      expiresAt,
      ...(input.storagePath ? { storagePath: input.storagePath } : {}),
    };

    const ref = this.firestore.doc(`${policy.collection}/${input.id}`);
    if (input.transaction) input.transaction.set(ref, data);
    else await ref.set(data);

    return {
      id: input.id,
      purpose: input.purpose,
      collection: policy.collection,
      expiresAt,
    };
  }

  async purgeExpiredRecords(input: { now: Date }): Promise<RetentionMetadata> {
    const now = this.firestore.Timestamp.fromDate(input.now);
    const expiredSnapshots = await Promise.all(
      RETENTION_COLLECTIONS.map(async (collection) => {
        const snapshot = (await this.firestore
          .collection(collection)
          .where('expiresAt', '<=', now)
          .get()) as RetentionQuerySnapshot;
        return { collection, snapshot };
      }),
    );
    const candidates = expiredSnapshots.flatMap(({ collection, snapshot }) =>
      snapshot.docs
        .filter((document) => this.canPurge(document.data()))
        .map((document) => ({ collection, document })),
    );

    if (candidates.length === 0) {
      return { deletedCount: 0, deletedByPurpose: {} };
    }

    const deletable: typeof candidates = [];
    let failedCount = 0;
    let storageNotFoundCount = 0;
    for (const candidate of candidates) {
      const { collection, document } = candidate;
      const storagePath = document.data()['storagePath'];
      if (typeof storagePath === 'string' && storagePath.length > 0) {
        const outcome = await this.deleteStorageObject(collection, storagePath, document.data());
        if (outcome === 'FAILED') {
          failedCount += 1;
          continue;
        }
        if (outcome === 'NOT_FOUND') storageNotFoundCount += 1;
      }
      deletable.push(candidate);
    }

    const deletedByPurpose: Record<string, number> = {};
    for (let offset = 0; offset < deletable.length; offset += RETENTION_BATCH_SIZE) {
      const batch = this.createBatch();
      for (const { collection, document } of deletable.slice(
        offset,
        offset + RETENTION_BATCH_SIZE,
      )) {
        batch.delete(document.ref);
        deletedByPurpose[collection] = (deletedByPurpose[collection] ?? 0) + 1;
      }
      await batch.commit();
    }

    return {
      deletedCount: deletable.length,
      failedCount,
      storageNotFoundCount,
      deletedByPurpose,
    };
  }

  /**
   * 생성된 지 90일이 지난 알림 발송 기록을 지운다. 알림 기록은 법정 보관 대상이 아니고
   * 받는 사람 전화번호와 본문을 담으므로 보관 기록(만료일 문서)과 달리 생성 시각으로 판단한다.
   * 한 번에 450건씩 최대 20번 지우고, 남은 것은 다음 정기 파기에서 이어서 지운다.
   * 발송 중복 방지 기록(`notificationDeliveries`)은 전화·본문이 없어 지우지 않는다.
   */
  async purgeExpiredNotifications(input: { now: Date }): Promise<number> {
    return this.purgeByCreatedAt('notifications', NOTIFICATION_RETENTION_DAYS, input.now);
  }

  /**
   * 생성된 지 180일이 지난 찾는 상품 제안을 지운다. 알림 기록과 같은 방식(450건씩 최대 20번)으로,
   * 남은 것은 다음 정기 파기에서 이어서 지운다.
   */
  async purgeExpiredProductRequests(input: { now: Date }): Promise<number> {
    return this.purgeByCreatedAt('productRequests', PRODUCT_REQUEST_RETENTION_DAYS, input.now);
  }

  /** `createdAt`이 보관 기간보다 오래된 문서를 450건씩 최대 20번 지운다(단일 필드 범위 조회라 복합 색인이 필요 없다). */
  private async purgeByCreatedAt(collection: string, retentionDays: number, now: Date): Promise<number> {
    const cutoff = this.firestore.Timestamp.fromDate(addUtcDays(now, -retentionDays));
    let deleted = 0;
    for (let round = 0; round < NOTIFICATION_PURGE_MAX_BATCHES; round += 1) {
      const query = this.firestore
        .collection(collection)
        .where('createdAt', '<=', cutoff) as unknown as NotificationPurgeQuery;
      const snapshot = await query.limit(RETENTION_BATCH_SIZE).get();
      if (snapshot.empty) break;
      const batch = this.createBatch();
      for (const document of snapshot.docs) batch.delete(document.ref);
      await batch.commit();
      deleted += snapshot.docs.length;
      if (snapshot.docs.length < RETENTION_BATCH_SIZE) break;
    }
    return deleted;
  }

  /**
   * 끝난 지 90일이 지난 주문의 배송 요청사항(`orders.requestNote`)만 지운다. 다른 칸은 `updatedAt`도 바꾸지 않는다.
   * 요청사항이 남은 주문만 읽는다(단일 필드 범위 조회라 복합 색인이 필요 없다). 지운 주문과 요청사항이 없는
   * 주문은 조회에 나오지 않고, 처리 위치를 저장하지 않으므로 며칠 쉬거나 실패하거나 보류가 풀려도 다음 실행이
   * 빠짐없이 지운다.
   */
  async clearExpiredRequestNotes(input: { now: Date }): Promise<RequestNoteClearResult> {
    const cutoffMillis = addUtcDays(input.now, -REQUEST_NOTE_RETENTION_DAYS).getTime();
    const result: RequestNoteClearResult = {
      scannedCount: 0,
      clearedCount: 0,
      blockedCount: 0,
      unreadableCount: 0,
      failedCount: 0,
    };
    const count = (decision: RequestNoteDecision) => {
      if (decision === 'BLOCKED') result.blockedCount += 1;
      if (decision === 'UNREADABLE') result.unreadableCount += 1;
    };

    // 지우면서 읽으면 쪽 위치가 흔들리므로 먼저 끝까지 읽고 대상 주문 ID만 모은다.
    const dueOrderIds: string[] = [];
    const query = this.firestore
      .collection('orders')
      .where('requestNote', '>', '')
      .orderBy('requestNote') as unknown as RequestNoteQuery;
    let cursor: RequestNoteDocument | undefined;
    do {
      const page = query.limit(RETENTION_BATCH_SIZE);
      const { docs } = await (cursor ? page.startAfter(cursor) : page).get();
      for (const document of docs) {
        result.scannedCount += 1;
        const decision = decideRequestNoteRetention(document.data(), cutoffMillis);
        if (decision === 'DUE') dueOrderIds.push(document.id);
        else count(decision);
      }
      cursor = docs.length === RETENTION_BATCH_SIZE ? docs[docs.length - 1] : undefined;
    } while (cursor);

    for (const orderId of dueOrderIds) {
      try {
        const decision = await this.clearRequestNote(orderId, cutoffMillis);
        if (decision === 'DUE') result.clearedCount += 1;
        else count(decision);
      } catch (error) {
        // 한 주문의 실패가 나머지를 막지 않는다. 주문 식별자·오류 메시지는 로그에 남기지 않는다.
        result.failedCount += 1;
        const cause = describeErrorCause(error);
        this.retentionLogger.error(
          `[RequestNoteRetention] 요청사항 정리 실패: errorName=${cause.errorName} errorCode=${cause.errorCode ?? 'none'}`,
        );
      }
    }
    if (result.unreadableCount > 0) {
      this.retentionLogger.warn(
        `[RequestNoteRetention] 끝난 시각을 읽을 수 없어 요청사항을 남긴 주문: count=${result.unreadableCount}`,
      );
    }
    return result;
  }

  /**
   * 주문 하나를 트랜잭션 안에서 다시 확인하고 요청사항을 지운다(DUE를 돌려주면 지운 것이다). 조회한 뒤 배송 후
   * 환불이나 보존 보류가 시작돼도, 여기서 읽은 문서가 바뀌면 트랜잭션이 다시 실행돼 지우지 않는다.
   */
  private async clearRequestNote(
    orderId: string,
    cutoffMillis: number,
  ): Promise<RequestNoteDecision> {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    return this.firestore.runTransaction(async (rawTx) => {
      const tx = rawTx as unknown as RequestNoteTransaction;
      const orderSnap = (await tx.get(orderRef)) as {
        exists: boolean;
        data(): RetentionMetadata;
      };
      const order = orderSnap.exists ? orderSnap.data() : null;
      if (!order?.['requestNote']) return 'NOT_DUE';
      const decision = decideRequestNoteRetention(order, cutoffMillis);
      if (decision !== 'DUE') return decision;

      const paymentSnap = (await tx.get(this.firestore.doc(`payments/${orderId}`))) as {
        data(): RetentionMetadata | undefined;
      };
      const related = await Promise.all(
        ['orderCharges', ...LEGAL_HOLD_COLLECTIONS].map(
          async (collection) =>
            (await tx.get(
              this.firestore.collection(collection).where('orderId', '==', orderId),
            )) as RetentionQuerySnapshot,
        ),
      );
      const [charges, ...records] = related.map(({ docs }) => docs.map((doc) => doc.data()));
      if ([paymentSnap.data(), ...charges].some(hasOpenRefundClaim)) return 'BLOCKED';
      // 만료 기록 파기와 같은 분쟁·보존 보류 판정(canPurge)을 쓴다.
      if (records.flat().some((data) => !this.canPurge(data))) return 'BLOCKED';
      if (
        order['status'] === 'CANCELLED' &&
        (await findUnrefundedPaymentInTransaction(this.firestore, tx, orderId)) !== null
      ) {
        return 'BLOCKED';
      }

      tx.update(orderRef, { requestNote: null });
      return 'DUE';
    });
  }

  /**
   * 주문에 연결된 보관 기록(배송 사진·계약/결제·환불/분쟁)의 보존 보류를 설정하거나 해제한다.
   * 보류가 설정된 기록은 만료일이 지나도 파기하지 않는다(canPurge).
   */
  async setOrderLegalHold(input: {
    orderId: string;
    hold: boolean;
    reason: string;
    actorId: string;
  }): Promise<RetentionMetadata> {
    if (!SAFE_ORDER_ID_PATTERN.test(input.orderId)) {
      throw new BadRequestException('주문 식별자 형식이 올바르지 않습니다.');
    }
    const orderRef = this.firestore.doc(`orders/${input.orderId}`);

    return this.firestore.runTransaction(async (rawTx) => {
      const tx = rawTx as unknown as LegalHoldTransaction;
      const order = (await tx.get(orderRef)) as { exists: boolean };
      if (!order.exists) {
        throw new NotFoundException('주문을 찾을 수 없습니다.');
      }

      const snapshots = await Promise.all(
        LEGAL_HOLD_COLLECTIONS.map(async (collection) => {
          const snapshot = (await tx.get(
            this.firestore.collection(collection).where('orderId', '==', input.orderId),
          )) as RetentionQuerySnapshot;
          return { collection, snapshot };
        }),
      );

      const now = this.firestore.Timestamp.now();
      const updatedByPurpose: Record<string, number> = {};
      let updatedCount = 0;
      for (const { collection, snapshot } of snapshots) {
        for (const document of snapshot.docs) {
          tx.update(document.ref, {
            legalHold: input.hold,
            legalHoldReason: input.reason,
            legalHoldUpdatedBy: input.actorId,
            legalHoldUpdatedAt: now,
          });
          updatedByPurpose[collection] = (updatedByPurpose[collection] ?? 0) + 1;
          updatedCount += 1;
        }
      }

      // 사유 원문·주문 식별자는 로그에 남기지 않는다(기록 문서에만 저장).
      this.retentionLogger.log(
        `[RetentionLegalHold] hold=${input.hold} updatedCount=${updatedCount} actor=${input.actorId}`,
      );

      return {
        orderId: input.orderId,
        legalHold: input.hold,
        updatedCount,
        updatedByPurpose,
      };
    });
  }

  // 인스턴스가 여럿 떠 있어도(배포 겹침·복제본) 하루 한 번만 돌도록 회차 lease를 잡는다.
  // 이미 끝났거나 다른 실행 중이면 건너뛰고, 저장소를 읽지 못하면 작업 실패로 드러낸다.
  @Cron('0 3 * * *', { timeZone: 'Asia/Seoul' })
  @AlertOnJobFailure('보관 기한 파기')
  async runScheduledPurge(): Promise<RetentionMetadata> {
    const now = new Date();
    const acquired = await acquireJobLease(this.firestore, {
      jobName: RETENTION_PURGE_JOB_NAME,
      slotKey: seoulDailySlotKey(now),
      ttlMs: RETENTION_PURGE_LEASE_TTL_MS,
      logger: this.retentionLogger,
    });
    if (acquired.status === 'UNAVAILABLE') throw new Error('작업 기록을 읽지 못했습니다.');
    if (acquired.status !== 'ACQUIRED') {
      return { skipped: true, reason: acquired.status };
    }
    try {
      const records = await this.purgeExpiredRecords({ now });
      const notificationsDeletedCount = await this.purgeExpiredNotifications({ now });
      const productRequestsDeletedCount = await this.purgeExpiredProductRequests({ now });
      const requestNotes = await this.clearExpiredRequestNotes({ now });
      const result = {
        ...records,
        notificationsDeletedCount,
        productRequestsDeletedCount,
        requestNotes,
      };
      // 무엇을 몇 건 지웠는지 남긴다(문서 내용·경로는 남기지 않는다).
      this.retentionLogger.log(`[RetentionScheduler] ${JSON.stringify(result)}`);
      await completeJobLease(this.firestore, acquired.lease, {
        succeeded: true,
        logger: this.retentionLogger,
      });
      return result;
    } catch (error) {
      this.retentionLogger.error(
        `[RetentionScheduler] 보관 기한 삭제 실패: ${error instanceof Error ? error.message : String(error)}`,
      );
      // 실패한 회차는 완료로 남기지 않고 lease만 풀어 다시 시도할 수 있게 한다.
      await completeJobLease(this.firestore, acquired.lease, {
        succeeded: false,
        logger: this.retentionLogger,
      });
      throw error;
    }
  }

  private canPurge(data: RetentionMetadata): boolean {
    return data['disputeStatus'] !== 'OPEN' && data['legalHold'] !== true;
  }

  private createBatch(): RetentionBatch {
    const firestore = this.firestore as FirestoreService & {
      batch?: () => RetentionBatch;
    };
    if (typeof firestore.batch === 'function') {
      return firestore.batch();
    }
    return firestore.db.batch();
  }

  private assertRecordId(id: string): void {
    if (!SAFE_RECORD_ID_PATTERN.test(id)) {
      throw new BadRequestException('보관 기록 식별자 형식이 올바르지 않습니다.');
    }
  }

  private assertAllowedMetadata(policy: RetentionPolicy, metadata: RetentionMetadata): void {
    const rejected = Object.keys(metadata).filter((field) => !policy.allowedMetadata.has(field));
    if (rejected.length > 0) {
      throw new BadRequestException('허용되지 않은 보관 metadata 필드가 있습니다.');
    }
  }

  private async deleteStorageObject(
    collection: string,
    storagePath: string,
    data: RetentionMetadata,
  ): Promise<StorageDeleteOutcome> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= STORAGE_DELETE_ATTEMPTS; attempt += 1) {
      try {
        await this.storage.deleteObject(storagePath);
        return 'DELETED';
      } catch (error) {
        // 이미 없는 객체는 파기가 끝난 것으로 본다.
        if (isStorageNotFoundError(error)) return 'NOT_FOUND';
        lastError = error;
      }
    }

    const cause = describeErrorCause(lastError);
    // 경로에는 주문 식별자가 들어 있어 로그에는 컬렉션과 오류 종류·코드만 남긴다.
    this.retentionLogger.error(
      `[RetentionPurge] 보관 객체 삭제 최종 실패: collection=${collection} attempts=${STORAGE_DELETE_ATTEMPTS} errorName=${cause.errorName} errorCode=${cause.errorCode ?? 'none'}`,
    );

    await this.issueWriter.createOrMergeIssue({
      storeId: textField(data['storeId']),
      orderId: textField(data['orderId']),
      type: 'RETENTION_DELETE_FAILED',
      severity: 'critical',
      title: '보관 객체 삭제 최종 실패',
      message: '만료된 보관 객체를 삭제하지 못해 운영 확인이 필요합니다.',
      idempotencyKey: `retention-delete-failed:${collection}:${storagePath}`,
      latestSnapshot: {
        collection,
        failureStage: 'storage_delete',
        attempts: STORAGE_DELETE_ATTEMPTS,
        errorName: cause.errorName,
        errorCode: cause.errorCode,
      },
    });
    return 'FAILED';
  }
}
