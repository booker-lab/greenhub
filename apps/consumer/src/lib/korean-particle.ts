// 이름 끝소리에 맞는 조사를 고른다.

const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
// 영문 뒤 숫자는 영어로 읽는다(K9 케이나인, V3 브이쓰리). 받침이 있는 것은 1(원)·7(세븐)·9(나인)이다.
const FINAL_AFTER_LATIN = /[a-z][-\s]?[179]$/i;
const LATIN_NUMBER = /[a-z][-\s]?\d$/i;

/** 이름 끝소리에 받침이 있는지. 끝소리를 알 수 없는 이름("Big Lip")은 null. */
export function hasFinalConsonant(name: string): boolean | null {
  const text = name.trim();
  const last = text.charCodeAt(text.length - 1);
  if (last >= HANGUL_START && last <= HANGUL_END) return (last - HANGUL_START) % 28 > 0;
  return LATIN_NUMBER.test(text) ? FINAL_AFTER_LATIN.test(text) : null;
}

/** 예: "만천홍을 담았어요", "V3를 담았어요". 끝소리를 알 수 없는 이름은 "Big Lip, 장바구니에 담았어요". */
export function addedToCartMessage(name: string): string {
  const text = name.trim();
  const final = hasFinalConsonant(text);
  if (final === null) return text ? `${text}, 장바구니에 담았어요` : '장바구니에 담았어요';
  return `${text}${final ? '을' : '를'} 담았어요`;
}
