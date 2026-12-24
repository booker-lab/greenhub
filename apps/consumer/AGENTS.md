# 학습된 지식과 다른 Next.js 버전

이 버전은 API, 관례, 파일 구조에 호환성 변경이 있을 수 있다. 코드를 작성하기 전에 `node_modules/next/dist/docs/`에서 대상 API와 직접 관련된 가이드만 확인하고 사용 중단 안내를 따른다.

## 디자인 시스템 글꼴 크기 예외

다음 항목은 최소 15px 규칙의 공식 예외다. 명시적인 디자인 개편 Task가 아니라면 크기를 변경하지 않는다.

| 컴포넌트 | 값 | 이유 |
|---|---:|---|
| `BottomNav` 장바구니 개수 배지 | `fontSize: 10` | 아이콘 위 16px 원 안의 숫자 |
| `ProductTopBar` 장바구니 개수 배지 | `fontSize: 10` | 아이콘 위 16px 원 안의 숫자 |
| `mypage/_client.tsx` 주문 줄 상태(점 + 글자, `StatusDot`) | 13 | 굵은 상태 표시(디자인 기준 §3·§5) |
| `ProductActions.tsx` 카운트다운 뱃지 | `fontSize: 13` | 타이머 표시 |
| `RoundTile.tsx`·`ProductCard.tsx` 도감 라벨, `RoundTile.tsx` "n개 남음" | `--font-size-xs`(13) | 도감 라벨 13px·굵은 보조 정보(디자인 기준 §3) |
| `BusinessInfoFooter.tsx` 고객센터 안내·사업자 정보·저작권 | `fontSize: 13` | 법정 고지 footer 관례(본문이 아닌 보조 정보) |
