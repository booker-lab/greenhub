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

/** 시·도 이름은 "경기"처럼 줄여 쓰기도 한다. 뒤에 시·군·구가 이어질 때만 빼고 견준다. */
const LEADING_PROVINCE =
  /^(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|[가-힣]{2,3}[남북])(?:특별시|광역시|특별자치시|특별자치도|도)? (?=[가-힣]+[시군구](?: |$))/;

/**
 * 주소는 띄어쓰기와 대소문자를 무시하고 견준다. 숫자로 시작하는 검색어는 다른 숫자의 중간부터 맞지 않는다
 * ("302호"는 "1302호"와 다르다). 동·호수는 "101동 302호"·"101-302"·"101 302" 가운데 어떻게 적어도 서로 찾는다.
 */
function addressMatcher(query: string): (order: OrderRecord) => boolean {
  const words = normalizeSpaces(query).replace(LEADING_PROVINCE, '');
  if (words.replace(/ /g, '').length < SELLER_ORDER_SEARCH_MIN_LENGTH) return () => false;
  const written = new RegExp(startBoundary(words) + loosePattern(words), 'i');
  const unit = unitNumber(words);
  // 동과 호수가 모두 있으면 주소 전체에서, "302호"처럼 호수만 있으면 상세 주소에서 찾는다.
  const wholeUnit = /\d-\d/.test(unit);
  const unitPattern =
    wholeUnit || (/\d ?호$/.test(words) && /^\d+$/.test(unit))
      ? // "302호"가 "302동 101호"의 동과 맞지 않게 뒤에 숫자나 "-", "동"이 이어지면 세지 않는다.
        new RegExp(`${startBoundary(unit)}${loosePattern(unit)}(?![\\d-]| ?동)`, 'i')
      : null;
  return (order) => {
    const address = normalizeSpaces(textOf(order['deliveryAddress']?.['address']));
    const detail = normalizeSpaces(textOf(order['deliveryAddress']?.['addressDetail']));
    if (written.test(`${address} ${detail}`)) return true;
    if (!unitPattern) return false;
    const detailUnit = unitNumber(detail);
    return unitPattern.test(wholeUnit ? `${address} ${detailUnit}` : detailUnit);
  };
}

/** 쉼표와 이어진 띄어쓰기를 띄어쓰기 하나로 맞춘다. 견주는 두 쪽이 모두 이 모양이라 비교가 글자 수만큼만 걸린다. */
const normalizeSpaces = (value: string) => value.replace(/[\s,]+/g, ' ').trim();

const startBoundary = (query: string) => (/^\d/.test(query) ? '(?<!\\d)' : '');

/**
 * 글자 사이의 띄어쓰기는 있어도 없어도 맞는다. 숫자 사이는 붙여야 "20 302"와 "2030"이 섞이지 않는다.
 * 띄어쓰기 자리는 글자와 글자 사이에 하나만 둔다.
 */
function loosePattern(query: string): string {
  const characters = [...query];
  let pattern = '';
  characters.forEach((character, index) => {
    if (character === ' ') return;
    const previous = characters[index - 1];
    const attached = previous === undefined || (/\d/.test(previous) && /\d/.test(character));
    pattern += (attached ? '' : ' ?') + character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return pattern;
}

/** 동·호수를 "101-302" 꼴로 맞춘다. 숫자 두 개만 띄어 쓴 "101 302"도 같은 꼴로 본다. */
function unitNumber(value: string): string {
  return value
    .replace(/(\d) ?동 ?-? ?(?=\d)/g, '$1-')
    .replace(/(\d) ?호/g, '$1')
    .replace(/(\d) ?- ?(?=\d)/g, '$1-')
    .replace(/^(\d+) (\d+)$/, '$1-$2')
    .trim();
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
