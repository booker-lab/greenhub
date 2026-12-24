// 꽃 소개 구역의 제목. 상품 이름 끝소리에 맞춰 "은/는"을 고른다.

const HANGUL_START = 0xac00;
const HANGUL_END = 0xd7a3;
// 영문 뒤 숫자는 영어로 읽는다(K9 케이나인, V3 브이쓰리). 받침이 있는 것은 1(원)·7(세븐)·9(나인)이다.
const FINAL_AFTER_LATIN = /[a-z][-\s]?[179]$/i;
const LATIN_NUMBER = /[a-z][-\s]?\d$/i;

/** 예: "만천홍은 이런 꽃이에요", "K9은 이런 꽃이에요". 끝소리를 알 수 없는 이름은 "Big Lip, 이런 꽃이에요". */
export function flowerTopicTitle(name: string): string {
  const text = name.trim();
  const last = text.charCodeAt(text.length - 1);
  if (last >= HANGUL_START && last <= HANGUL_END) {
    return `${text}${(last - HANGUL_START) % 28 > 0 ? '은' : '는'} 이런 꽃이에요`;
  }
  if (LATIN_NUMBER.test(text)) {
    return `${text}${FINAL_AFTER_LATIN.test(text) ? '은' : '는'} 이런 꽃이에요`;
  }
  return text ? `${text}, 이런 꽃이에요` : '이런 꽃이에요';
}
