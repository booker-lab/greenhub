/**
 * 상품 판매 중지 전 확인. 판매 중지는 상품 화면만 숨기고 회차 판매는 멈추지 않으므로,
 * 판매 예정·판매 중 회차에 든 상품이면 결과를 먼저 알린다.
 * vitest에서 `@/` alias 없이 직접 검증할 수 있도록 요청 함수를 받는다.
 */

const SELLING_STATUSES: readonly unknown[] = ['SCHEDULED', 'OPEN'];

type RoundSummary = { id: string; name: string; status: unknown };
type RoundDetail = { items: { productId: string }[] };

/** 이 상품이 든 판매 예정·판매 중 회차 이름. 확인하지 못하면 null이다. */
export async function findRoundsSelling(
  get: (path: string) => Promise<unknown>,
  storeId: string,
  productId: string,
): Promise<string[] | null> {
  const basePath = `/stores/${encodeURIComponent(storeId)}/sale-rounds`;
  try {
    const list = (await get(basePath)) as { items: RoundSummary[] };
    const selling = list.items.filter((round) => SELLING_STATUSES.includes(round.status));
    const details = await Promise.all(
      selling.map((round) => get(`${basePath}/${encodeURIComponent(round.id)}`)),
    );
    return selling
      .filter((_, index) =>
        (details[index] as RoundDetail).items.some((item) => item.productId === productId),
      )
      .map((round) => round.name);
  } catch {
    return null;
  }
}

/** 확인창에 쓸 말. 회차에 들지 않은 상품은 묻지 않으므로 null이다. */
export function stopSellingNotice(
  roundNames: readonly string[] | null,
): { title: string; message: string } | null {
  if (roundNames === null) {
    return {
      title: '회차를 확인하지 못했어요',
      message:
        '이 상품이 판매 예정이거나 판매 중인 회차에 들어 있는지 확인하지 못했어요.\n들어 있다면 판매 중지해도 회차 판매는 계속되고 상품 화면만 안 보여요.',
    };
  }
  if (roundNames.length === 0) return null;
  return {
    title: '회차에 든 상품이에요',
    message: `${roundNames.map((name) => `"${name}"`).join(', ')}에 들어 있어요.\n판매 중지해도 회차 판매는 계속되고 상품 화면만 안 보여요. 홈의 회차에는 그대로 나와 주문할 수 있어요.`,
  };
}
