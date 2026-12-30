import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryAdminOrdersDto } from '../admin/dto/admin.dto';
import { CreateReviewDto } from '../engagement/dto/engagement.dto';
import { ListOperationIssuesQueryDto } from '../operations/dto/list-operation-issues.dto';
import { CreateOrderDto } from '../orders/dto/create-order.dto';
import { QueryStoreOrdersDto } from '../orders/dto/query-orders.dto';
import { CopySaleRoundDto, CreateSaleRoundDto } from '../sale-rounds/dto/sale-round.dto';
import { QuerySettlementsDto } from '../settlements/dto/query-settlements.dto';

// 본문·쿼리로 받는 문서 ID는 경로와 같은 규칙(document-id.ts) 하나를 쓴다.

/** 저장소가 만들거나 시드로 넣은 ID의 모양. */
const REAL_IDS = [
  'Zk3v9QpLx0aBcDeFgHiJ',
  '80189070-2c3d-45f2-bc11-68a870b13951',
  '80189070-2c3d-45f2-bc11-68a870b13951_9d1c7a52-1a2b-4c3d-8e9f-0123456789ab',
  '0123456789abcdef0123456789abcdef',
  'e2e-normal-product-001',
  '_a_',
  '__a',
  'a__',
  'a'.repeat(128),
];
const NOT_DOCUMENT_IDS = ['__a__', '____', 'a/b', '..', '', 'a'.repeat(129)];

type Dto = new () => object;
const FIELDS: Array<[string, Dto, (id: string) => Record<string, unknown>, string]> = [
  ['주문 상품', CreateOrderDto, (id) => ({ productId: id }), 'productId'],
  ['주문 회차', CreateOrderDto, (id) => ({ roundId: id }), 'roundId'],
  ['주문 거점', CreateOrderDto, (id) => ({ hubId: id }), 'hubId'],
  [
    '주문 회차 상품',
    CreateOrderDto,
    (id) => ({ roundItems: [{ roundItemId: id, quantity: 1 }] }),
    'roundItems',
  ],
  [
    '확인한 주문',
    CreateOrderDto,
    (id) => ({ acknowledgedOrders: [{ orderId: id, paymentState: 'paid' }] }),
    'acknowledgedOrders',
  ],
  ['후기 상품', CreateReviewDto, (id) => ({ productId: id }), 'productId'],
  ['매장 주문 회차', QueryStoreOrdersDto, (id) => ({ roundId: id }), 'roundId'],
  ['매장 주문 이어받기', QueryStoreOrdersDto, (id) => ({ cursor: id }), 'cursor'],
  ['매장 주문 고객', QueryStoreOrdersDto, (id) => ({ userId: id }), 'userId'],
  ['관리자 주문 매장', QueryAdminOrdersDto, (id) => ({ storeId: id }), 'storeId'],
  ['관리자 주문 이어받기', QueryAdminOrdersDto, (id) => ({ cursor: id }), 'cursor'],
  ['운영 기록 주문', ListOperationIssuesQueryDto, (id) => ({ orderId: id }), 'orderId'],
  ['정산 이어받기', QuerySettlementsDto, (id) => ({ cursor: id }), 'cursor'],
  [
    '회차에 담는 상품',
    CreateSaleRoundDto,
    (id) => ({
      items: [{ productId: id, roundPrice: 1000, saleLimitQuantity: 1, displayOrder: 0 }],
    }),
    'items',
  ],
  ['복사할 회차', CopySaleRoundDto, (id) => ({ sourceRoundId: id }), 'sourceRoundId'],
];

describe('본문·쿼리의 문서 ID', () => {
  it.each(FIELDS)(
    '%s: 실제로 쓰는 ID는 받고 문서 ID가 될 수 없는 값은 거절한다',
    async (_n, dto, body, field) => {
      const refused = async (id: string) =>
        (await validate(plainToInstance(dto, body(id)))).some(({ property }) => property === field);
      for (const id of REAL_IDS) expect([id, await refused(id)]).toEqual([id, false]);
      for (const id of NOT_DOCUMENT_IDS) expect([id, await refused(id)]).toEqual([id, true]);
    },
  );
});
