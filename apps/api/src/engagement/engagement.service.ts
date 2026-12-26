import type { PartnerInquiryItem, ProductRequestItem, RestockSummaryItem } from '@greenhub/shared';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'node:crypto';
import { AlertOnJobFailure } from '../common/job-failure-alert';
import { AuditService } from '../common/audit/audit.service';
import { acquireJobLease, completeJobLease, seoulDailySlotKey } from '../common/job-lease';
import { assertStoreOwnerOrAdmin } from '../common/store-ownership';
import { FirestoreService } from '../firestore/firestore.service';
import { toSingleLineText } from '../notifications/notification-templates';
import { isPubliclyVisibleProduct } from '../products/product-visibility';
import { isArchivedStore } from '../stores/store-availability';
import type { CreatePartnerInquiryDto } from './dto/engagement.dto';

// 팔도감 벤치마킹 비교용 다음 회차 알림 신청·찾는 상품 제안·입점 문의.
// (이번 회차 찜은 서버에 두지 않고 고객 브라우저에 회차별로만 남긴다.)
// - restockSubscriptions/{productId}_{userId}: 신청만 모은다. 알림 발송은 하지 않는다(발송은 별도 승인·템플릿 필요).
// - productRequests/{id}: 상품 이름만 받는다(개인정보 없음). 공개 쓰기라 생성 180일 뒤 정기 파기(RetentionService)로 지운다.
// - partnerInquiries/{id}: 연락처를 받으므로 1년 뒤 파기 예정 시각(deleteAfter)을 두고, 매일 새벽 지난 것을 지운다.

export const PARTNER_INQUIRY_RETENTION_DAYS = 365;
const PARTNER_INQUIRY_PURGE_JOB_NAME = 'partner-inquiry-purge';
const PARTNER_INQUIRY_PURGE_LEASE_TTL_MS = 30 * 60 * 1000;

function toMillis(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  const v = value as { toMillis?: () => number; toDate?: () => Date } | null;
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  if (v && typeof v.toDate === 'function') return v.toDate().getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function toIso(value: unknown): string {
  if (typeof value === 'string') return value;
  const v = value as { toDate?: () => Date } | null;
  return v && typeof v.toDate === 'function' ? v.toDate().toISOString() : '';
}

/** 경로 구분자가 든 ID로 다른 문서를 가리키지 못하게 한다. */
function partnerInquiryDocId(id: string): string {
  if (!id || id.includes('/')) throw new NotFoundException('입점 문의를 찾을 수 없습니다.');
  return id;
}

@Injectable()
export class EngagementService {
  private readonly logger = new Logger(EngagementService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly audit: AuditService,
  ) {}

  // ── 다음 회차 알림 신청 ──
  async listMyRestock(userId: string): Promise<string[]> {
    const snap = await this.firestore
      .collection('restockSubscriptions')
      .where('userId', '==', userId)
      .get();
    return snap.docs.map((doc: any) => doc.data()['productId']);
  }

  async subscribeRestock(userId: string, productId: string): Promise<{ productId: string }> {
    const product = await this.getPublicProduct(productId);
    await this.firestore.doc(`restockSubscriptions/${productId}_${userId}`).set({
      productId,
      storeId: product['storeId'],
      userId,
      createdAt: this.firestore.Timestamp.now(),
    });
    return { productId };
  }

  async unsubscribeRestock(userId: string, productId: string): Promise<{ productId: string }> {
    await this.firestore.doc(`restockSubscriptions/${productId}_${userId}`).delete();
    return { productId };
  }

  async restockSummary(storeId: string, userId: string, role?: string): Promise<RestockSummaryItem[]> {
    await assertStoreOwnerOrAdmin(this.firestore, storeId, userId, role);
    const snap = await this.firestore
      .collection('restockSubscriptions')
      .where('storeId', '==', storeId)
      .get();
    const counts = new Map<string, number>();
    for (const doc of snap.docs) {
      const productId = doc.data()['productId'];
      counts.set(productId, (counts.get(productId) ?? 0) + 1);
    }
    const items: RestockSummaryItem[] = [];
    for (const [productId, count] of counts) {
      const product = await this.firestore.doc(`products/${productId}`).get();
      items.push({
        productId,
        productName: product.exists ? (product.data()?.['name'] ?? null) : null,
        count,
      });
    }
    return items.sort((a, b) => b.count - a.count);
  }

  // ── 찾는 상품 제안 ──
  async createProductRequest(storeId: string, rawText: string): Promise<{ id: string }> {
    const store = await this.firestore.doc(`stores/${storeId}`).get();
    // 치운(archived) 가게는 손님 화면에서 숨기므로 요청도 없는 가게처럼 받지 않는다.
    if (!store.exists || isArchivedStore(store.data())) {
      throw new NotFoundException('스토어를 찾을 수 없습니다.');
    }
    const text = toSingleLineText(rawText, 60);
    const id = randomUUID();
    await this.firestore.doc(`productRequests/${id}`).set({
      id,
      storeId,
      text,
      createdAt: this.firestore.Timestamp.now(),
    });
    return { id };
  }

  async listProductRequests(storeId: string, userId: string, role?: string): Promise<ProductRequestItem[]> {
    await assertStoreOwnerOrAdmin(this.firestore, storeId, userId, role);
    const snap = await this.firestore.collection('productRequests').where('storeId', '==', storeId).get();
    return snap.docs
      .map((doc: any) => {
        const data = doc.data();
        return { id: doc.id, text: data['text'], createdAt: toIso(data['createdAt']) };
      })
      .sort((a: ProductRequestItem, b: ProductRequestItem) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200);
  }

  // ── 입점 문의 ──
  async createPartnerInquiry(dto: CreatePartnerInquiryDto): Promise<{ id: string }> {
    const id = randomUUID();
    const now = this.firestore.Timestamp.now();
    const nowMillis = (now as { toMillis?: () => number }).toMillis?.() ?? Date.now();
    await this.firestore.doc(`partnerInquiries/${id}`).set({
      id,
      farmName: toSingleLineText(dto.farmName, 40),
      region: toSingleLineText(dto.region, 30),
      contact: toSingleLineText(dto.contact, 80),
      message: dto.message.replace(/\r\n?/g, '\n').trim().slice(0, 500),
      privacyConsentAt: now,
      createdAt: now,
      deleteAfter: new Date(nowMillis + PARTNER_INQUIRY_RETENTION_DAYS * 24 * 3600 * 1000),
    });
    return { id };
  }

  async listPartnerInquiries(): Promise<PartnerInquiryItem[]> {
    const snap = await this.firestore.collection('partnerInquiries').get();
    return snap.docs
      .map((doc: any) => {
        const data = doc.data();
        return {
          id: doc.id,
          farmName: data['farmName'],
          region: data['region'],
          contact: data['contact'],
          message: data['message'],
          createdAt: toIso(data['createdAt']),
          contactedAt: data['contactedAt'] ? toIso(data['contactedAt']) || null : null,
        };
      })
      .sort((a: PartnerInquiryItem, b: PartnerInquiryItem) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * 관리자가 입점 문의를 "연락함"으로 표시하거나 되돌린다. 행동 기록에는 문의 ID와 상태만 남긴다
   * (연락처·내용은 넣지 않는다).
   */
  async setPartnerInquiryContacted(
    id: string,
    contacted: boolean,
    actorId: string,
  ): Promise<{ id: string; contactedAt: string | null }> {
    const ref = this.firestore.doc(`partnerInquiries/${partnerInquiryDocId(id)}`);
    return this.firestore.runTransaction(async (tx: any) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new NotFoundException('입점 문의를 찾을 수 없습니다.');
      const wasContacted = Boolean(snap.data()?.['contactedAt']);
      const now = this.firestore.Timestamp.now();
      tx.update(ref, { contactedAt: contacted ? now : null, contactedBy: contacted ? actorId : null });
      await this.audit.logAdmin(
        {
          action: 'admin.partner_inquiry.contacted',
          actorId,
          targetType: 'partner_inquiry',
          targetId: id,
          before: { contacted: wasContacted },
          after: { contacted },
        },
        tx,
      );
      return { id, contactedAt: contacted ? toIso(now) || null : null };
    });
  }

  /**
   * 관리자가 입점 문의를 지운다(문의한 사람의 파기 요청 대응). 문서 삭제와 행동 기록을 같은 트랜잭션에
   * 넣어 기록 없는 삭제가 생기지 않게 한다. 기록에는 문의 ID만 남기고 연락처·내용은 넣지 않는다.
   */
  async deletePartnerInquiry(id: string, actorId: string): Promise<{ id: string }> {
    const ref = this.firestore.doc(`partnerInquiries/${partnerInquiryDocId(id)}`);
    await this.firestore.runTransaction(async (tx: any) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new NotFoundException('입점 문의를 찾을 수 없습니다.');
      tx.delete(ref);
      await this.audit.logAdmin(
        {
          action: 'admin.partner_inquiry.deleted',
          actorId,
          targetType: 'partner_inquiry',
          targetId: id,
        },
        tx,
      );
    });
    return { id };
  }

  /**
   * 파기 예정 시각(deleteAfter)이 지난 입점 문의를 지운다. deleteAfter가 없거나 읽을 수 없는 문서는
   * 건드리지 않는다(만든 쪽이 항상 넣으므로 그런 문서는 사람이 확인해야 한다).
   */
  async purgeExpiredPartnerInquiries(now: Date = new Date()): Promise<{ deleted: number; skipped: number }> {
    const snap = await this.firestore.collection('partnerInquiries').get();
    let deleted = 0;
    let skipped = 0;
    for (const doc of snap.docs as Array<{ id: string; data: () => Record<string, unknown> }>) {
      const deleteAfter = toMillis(doc.data()['deleteAfter']);
      if (deleteAfter === null) {
        skipped += 1;
        continue;
      }
      if (deleteAfter > now.getTime()) continue;
      await this.firestore.doc(`partnerInquiries/${doc.id}`).delete();
      deleted += 1;
    }
    return { deleted, skipped };
  }

  // 여러 인스턴스가 떠 있어도 하루 한 번만 돌도록 lease를 잡는다(보관 기한 삭제와 같은 방식).
  @Cron('20 3 * * *', { timeZone: 'Asia/Seoul' })
  @AlertOnJobFailure('입점 문의 파기')
  async runScheduledPartnerInquiryPurge(): Promise<void> {
    const now = new Date();
    const acquired = await acquireJobLease(this.firestore, {
      jobName: PARTNER_INQUIRY_PURGE_JOB_NAME,
      slotKey: seoulDailySlotKey(now),
      ttlMs: PARTNER_INQUIRY_PURGE_LEASE_TTL_MS,
      logger: this.logger,
    });
    if (acquired.status === 'UNAVAILABLE') throw new Error('작업 기록을 읽지 못했습니다.');
    if (acquired.status !== 'ACQUIRED') return;
    try {
      const result = await this.purgeExpiredPartnerInquiries(now);
      // 몇 건 지웠는지만 남긴다(연락처·내용은 남기지 않는다).
      this.logger.log(`[PartnerInquiryPurge] ${JSON.stringify(result)}`);
      await completeJobLease(this.firestore, acquired.lease, { succeeded: true, logger: this.logger });
    } catch (error) {
      this.logger.error(
        `[PartnerInquiryPurge] 입점 문의 파기 실패: ${error instanceof Error ? error.message : String(error)}`,
      );
      await completeJobLease(this.firestore, acquired.lease, { succeeded: false, logger: this.logger });
      throw error;
    }
  }

  private async getPublicProduct(productId: string): Promise<Record<string, unknown>> {
    const snap = await this.firestore.doc(`products/${productId}`).get();
    const data = snap.exists ? (snap.data() as Record<string, unknown>) : null;
    if (!data || !isPubliclyVisibleProduct(data)) {
      throw new NotFoundException('상품을 찾을 수 없습니다.');
    }
    return data;
  }
}
