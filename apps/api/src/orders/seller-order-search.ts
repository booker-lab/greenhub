import { matchesSellerPhoneSearch, normalizeSellerPhoneSearch } from './seller-order-read-model';

type OrderRecord = Record<string, any>;

/** 판매자 주문 검색어(전화·주소)의 길이. 한 글자는 맞는 주문이 너무 많아 받지 않는다. */
export const SELLER_ORDER_SEARCH_MIN_LENGTH = 2;
export const SELLER_ORDER_SEARCH_MAX_LENGTH = 50;

const PHONE_CHARACTERS = /^[\d\s\-+().]+$/;

/**
 * 판매자 주문 검색: 전화번호나 배송 주소가 맞는지 보는 함수를 만든다. 검색어가 짧거나 길면 null(검색 거부)이다.
 * 전화는 숫자만 견주는 기존 전화 검색과 같고, 숫자 4자리부터 본다.
 */
export function sellerOrderSearchMatcher(raw: unknown): ((order: OrderRecord) => boolean) | null {
  if (typeof raw !== 'string') return null;
  const query = raw.trim();
  const length = query.replace(/\s/g, '').length;
  if (length < SELLER_ORDER_SEARCH_MIN_LENGTH || query.length > SELLER_ORDER_SEARCH_MAX_LENGTH) {
    return null;
  }
  const phoneDigits = PHONE_CHARACTERS.test(query) ? normalizeSellerPhoneSearch(query) : null;
  const matchesAddress = addressMatcher(query);
  return (order) =>
    (phoneDigits !== null && matchesSellerPhoneSearch(order, phoneDigits)) || matchesAddress(order);
}

/**
 * 주소는 띄어쓰기와 대소문자를 무시하고 견준다. 숫자로 시작하는 검색어는 다른 숫자의 중간부터 맞지 않는다
 * ("302호"는 "1302호"와 다르다). 상세 주소를 "101-302"처럼 적은 주문도 "302호"·"101동 302호"로 찾는다.
 */
function addressMatcher(query: string): (order: OrderRecord) => boolean {
  const written = new RegExp(startBoundary(query) + loosePattern(query), 'i');
  const unit = unitNumber(query);
  // "302호"가 "302동 101호"의 동과 맞지 않게 뒤에 숫자나 "-"가 이어지면 세지 않는다.
  const unitPattern =
    /\d\s*호$/.test(query) && /^[\d-]+$/.test(unit)
      ? new RegExp(`(?<!\\d)${unit}(?![\\d-])`)
      : null;
  return (order) => {
    const address = textOf(order['deliveryAddress']?.['address']);
    const detail = textOf(order['deliveryAddress']?.['addressDetail']);
    return written.test(`${address} ${detail}`) || (unitPattern?.test(unitNumber(detail)) ?? false);
  };
}

const startBoundary = (query: string) => (/^\d/.test(query) ? '(?<!\\d)' : '');

/** 글자 사이의 띄어쓰기는 있어도 없어도 맞는다. 숫자 사이는 붙여야 "20 302"와 "2030"이 섞이지 않는다. */
function loosePattern(query: string): string {
  const characters = [...query.replace(/\s+/g, ' ')];
  return characters
    .map((character, index) => {
      if (character === ' ') return '\\s*';
      const next = characters[index + 1];
      // 띄어쓰기 자리는 글자와 글자 사이에 하나만 둔다.
      const joined =
        next === undefined || next === ' ' || (/\d/.test(character) && /\d/.test(next));
      return character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (joined ? '' : '\\s*');
    })
    .join('');
}

/** 동·호수를 "101-302" 꼴로 맞춘다. */
function unitNumber(value: string): string {
  return value
    .replace(/(\d)\s*동\s*-?\s*(?=\d)/g, '$1-')
    .replace(/(\d)\s*호/g, '$1')
    .trim();
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
