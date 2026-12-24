import type { AdminOrderRow, AdminOrderSearchResult } from '@greenhub/shared';
import { Injectable } from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import { normalizeKoreanMobilePhone } from '../orders/_lib/korean-mobile-phone';
import {
  matchesSellerPhoneSearch,
  normalizeSellerPhoneSearch,
} from '../orders/seller-order-read-model';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';
import { isoOrNull } from './_lib/iso-or-null';
import { readStoreNames, toAdminOrderRow } from './admin-lists';

type OrderRecord = Record<string, any>;
type OrderDoc = { id: string; data(): OrderRecord };

/**
 * 일부만 맞는 주문을 찾으려고 훑는 최근 주문 수. Firestore에는 부분 검색이 없어 훑은 만큼 읽기 비용이 든다.
 * 검색 한 번이 약 500건 읽기라 하루 100번 찾아도 5만 건이다.
 */
export const ADMIN_ORDER_SEARCH_SCAN_LIMIT = 500;
export const ADMIN_ORDER_SEARCH_RESULT_LIMIT = 50;

/** 주문번호는 `YYYYMMDD-000123` 모양이다. 하이픈 없이 적어도 같은 번호로 본다. */
const ORDER_NUMBER_DIGITS = 14;
const DIGIT_QUERY_PATTERN = /^[\d\s\-+().]+$/;

interface OrderSearchTerms {
  name: string;
  /** 숫자로만 된 검색어의 숫자. 주문번호 끝자리로 쓴다. */
  digits: string | null;
  fullOrderNumber: string | null;
  /** 저장 형식(010-1234-5678)으로 맞춘 온전한 휴대폰 번호 */
  fullPhone: string | null;
  phoneDigits: string | null;
}

export function parseOrderSearchQuery(raw: string): OrderSearchTerms {
  const query = raw.trim();
  const digits = DIGIT_QUERY_PATTERN.test(query) ? query.replace(/\D/g, '') : '';
  const fullPhone = digits ? normalizeKoreanMobilePhone(query) : null;
  return {
    name: normalizeName(query),
    digits: digits || null,
    fullOrderNumber:
      digits.length === ORDER_NUMBER_DIGITS ? `${digits.slice(0, 8)}-${digits.slice(8)}` : null,
    fullPhone,
    // +82로 적은 번호도 저장된 010 번호와 맞도록 온전한 번호는 저장 형식의 숫자로 비교한다.
    phoneDigits: digits ? normalizeSellerPhoneSearch(fullPhone ?? query) : null,
  };
}

function normalizeName(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function matchesOrder(order: OrderRecord, terms: OrderSearchTerms): boolean {
  const orderNumber = order['orderNumber'];
  if (
    terms.digits &&
    typeof orderNumber === 'string' &&
    orderNumber.replace(/\D/g, '').endsWith(terms.digits)
  ) {
    return true;
  }
  const buyerName = order['buyerName'];
  if (typeof buyerName === 'string' && normalizeName(buyerName).includes(terms.name)) return true;
  return terms.phoneDigits !== null && matchesSellerPhoneSearch(order, terms.phoneDigits);
}

/**
 * 어드민 주문 검색. 정확히 맞는 주문은 기간과 상관없이 찾고, 일부만 맞는 주문은 최근 주문 안에서만 찾는다.
 * 같음 조건 하나 또는 createdAt 정렬만 써서 복합 색인이 필요 없다. 검색어는 로그에 남기지 않는다.
 */
@Injectable()
export class AdminOrderSearchService {
  constructor(private readonly firestore: FirestoreService) {}

  async search(query: string): Promise<AdminOrderSearchResult> {
    const terms = parseOrderSearchQuery(query);
    if (terms.fullOrderNumber) {
      // 온전한 주문번호는 이 조회 하나로 있는지 없는지 정해지므로 최근 주문을 훑지 않는다.
      const docs = await this.readEqual('orderNumber', [terms.fullOrderNumber]);
      return this.toResult(docs, false, { count: 0, oldest: null, truncated: false });
    }

    const [exactGroups, recentSnap] = await Promise.all([
      Promise.all(this.exactReads(query.trim(), terms)),
      this.firestore
        .collection('orders')
        .orderBy('createdAt', 'desc')
        .limit(ADMIN_ORDER_SEARCH_SCAN_LIMIT + 1)
        .get(),
    ]);
    const recent = (recentSnap.docs as OrderDoc[]).slice(0, ADMIN_ORDER_SEARCH_SCAN_LIMIT);
    const matched = new Map<string, OrderDoc>();
    // 전화 조회는 가입 전화(buyerPhone)로도 찾으므로 판매자 조회와 같은 규칙으로 다시 거른다.
    for (const doc of [...exactGroups.flat(), ...recent]) {
      if (matchesOrder(doc.data(), terms)) matched.set(doc.id, doc);
    }
    return this.toResult(
      [...matched.values()],
      exactGroups.some((docs) => docs.length > ADMIN_ORDER_SEARCH_RESULT_LIMIT),
      {
        count: recent.length,
        oldest: isoOrNull(recent.at(-1)?.data()['createdAt']),
        truncated: recentSnap.docs.length > ADMIN_ORDER_SEARCH_SCAN_LIMIT,
      },
    );
  }

  private exactReads(query: string, terms: OrderSearchTerms): Array<Promise<OrderDoc[]>> {
    if (!terms.fullPhone) return terms.digits ? [] : [this.readEqual('buyerName', [query])];
    // 가입 전화는 하이픈 없이 저장된 값도 있다.
    const phones = [terms.fullPhone, terms.fullPhone.replace(/\D/g, '')];
    return [this.readEqual('deliveryPhone', phones), this.readEqual('buyerPhone', phones)];
  }

  private async readEqual(field: string, values: string[]): Promise<OrderDoc[]> {
    const snap = await this.firestore
      .collection('orders')
      .where(field, 'in', values)
      .limit(ADMIN_ORDER_SEARCH_RESULT_LIMIT + 1)
      .get();
    return snap.docs;
  }

  private async toResult(
    docs: OrderDoc[],
    exactOverflow: boolean,
    scan: { count: number; oldest: string | null; truncated: boolean },
  ): Promise<AdminOrderSearchResult> {
    const createdAt = (order: OrderRecord) => timestampMillis(order['createdAt']) || 0;
    const orders = docs
      .map((doc) => ({ ...doc.data(), id: doc.id }))
      .sort((a, b) => createdAt(b) - createdAt(a));
    const shown = orders.slice(0, ADMIN_ORDER_SEARCH_RESULT_LIMIT);
    const storeNames = await readStoreNames(
      this.firestore,
      shown.map((order) => order['storeId']),
    );
    return {
      orders: shown.map(
        (order) =>
          ({
            ...toAdminOrderRow(order, storeNames),
            createdAt: isoOrNull(order['createdAt']),
          }) as unknown as AdminOrderRow,
      ),
      moreMatches: exactOverflow || orders.length > shown.length,
      searchedCount: scan.count,
      oldestSearchedAt: scan.oldest,
      truncated: scan.truncated,
    };
  }
}
