import { createRoundPaymentWorld } from '../../test/helpers/round-payment-world';
import { SaleRoundsService } from './sale-rounds.service';

// 주문을 받기 시작한 회차는 첫 예약이 저장값을 OPEN으로 바꾼다. 그 뒤로는 일정도 고칠 수 없다.

const FUTURE = {
  orderOpenAt: '2098-01-01T00:00:00.000Z',
  orderCloseAt: '2098-01-02T00:00:00.000Z',
  auctionAt: '2098-01-03T00:00:00.000Z',
  deliveryStartAt: '2098-01-04T00:00:00.000Z',
  deliveryEndAt: '2098-01-04T09:00:00.000Z',
  timezone: 'Asia/Seoul',
};

function setup() {
  const world = createRoundPaymentWorld();
  // 시작 시각은 지났지만 아직 주문이 없어 저장값이 SCHEDULED인 회차.
  world.occ.seed('saleRounds/r', { ...world.occ.getData('saleRounds/r'), status: 'SCHEDULED' });
  const rounds = new SaleRoundsService(world.firestore, {} as never);
  const edit = (dto: object) => rounds.updateRound('s', 'r', 'seller', 'seller', dto);
  const items = [{ productId: 'p', roundPrice: 12000, saleLimitQuantity: 10, displayOrder: 0 }];
  return { world, edit, items, postpone: () => edit({ schedule: FUTURE }) };
}

describe('주문을 받기 시작한 회차의 일정 수정', () => {
  it('주문이 한 건도 없으면 시작을 미룰 수 있고, 미룬 뒤에는 상품도 고칠 수 있다', async () => {
    const { world, edit, items, postpone } = setup();
    await expect(edit({ items })).rejects.toMatchObject({ status: 409 });
    await postpone();
    await edit({ items });
    expect(world.occ.listData('saleRoundItems/')).toMatchObject([{ roundPrice: 12000 }]);
  });

  it.each([
    ['결제 대기 예약이 있으면', async (world: Setup['world']) => void (await world.placeOrder())],
    ['결제한 주문이 있으면', async (world: Setup['world']) => void (await world.placePaidOrder())],
    [
      '결제하지 않고 취소한 주문만 있어도',
      async (world: Setup['world']) => {
        const orderId = await world.placeOrder();
        await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
      },
    ],
  ])('%s 시작을 미룰 수 없다', async (_label, order) => {
    const { world, edit, items, postpone } = setup();
    await order(world);
    const before = world.occ.getData('saleRounds/r');
    expect(before).toMatchObject({ status: 'OPEN' });
    await expect(postpone()).rejects.toMatchObject({ status: 409 });
    await expect(edit({ schedule: FUTURE, items })).rejects.toMatchObject({ status: 409 });
    expect(world.occ.getData('saleRounds/r')).toEqual(before);
  });
});

type Setup = ReturnType<typeof setup>;
