/**
 * API의 class-validator `MaxLength`가 쓰는 validator.js `isLength`와 같은 방식으로 글자 수를 센다.
 * UTF-16 코드 단위(`string.length`)에서 서로게이트 쌍(이모지 등)을 하나로 세고,
 * FE0E/FE0F가 앞 글자에 붙은 표현 조합도 하나로 센다.
 */
export declare function textLength(value: string): number;
//# sourceMappingURL=text-length.d.ts.map