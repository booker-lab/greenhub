// 꽃 소개 구역의 제목. 상품 이름 끝소리에 맞춰 "은/는"을 고른다.
import { hasFinalConsonant } from '@/lib/korean-particle';

/** 예: "만천홍은 이런 꽃이에요", "K9은 이런 꽃이에요". 끝소리를 알 수 없는 이름은 "Big Lip, 이런 꽃이에요". */
export function flowerTopicTitle(name: string): string {
  const text = name.trim();
  const final = hasFinalConsonant(text);
  if (final === null) return text ? `${text}, 이런 꽃이에요` : '이런 꽃이에요';
  return `${text}${final ? '은' : '는'} 이런 꽃이에요`;
}
