import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SALE_ROUND_ITEM_NOTE_MAX_LENGTH, type SaleRoundItem } from '@greenhub/shared';
import { CreateSaleRoundDto } from './dto/sale-round.dto';
import { roundNoteField, toPublicSaleRoundItem } from './sale-rounds.service';

// 이번 회차 한마디(상품 등록·상세페이지 개편 T1): 입력 계약과 공개 응답.

const schedule = {
  orderOpenAt: '2027-01-03T10:00:00+09:00',
  orderCloseAt: '2027-01-11T00:00:00+09:00',
  auctionAt: '2027-01-11T07:00:00+09:00',
  deliveryStartAt: '2027-01-12T00:00:00+09:00',
  deliveryEndAt: '2027-01-12T09:00:00+09:00',
};

function roundInput(roundNote: unknown) {
  return {
    name: '1월 12일 배송 회차',
    schedule,
    deliveryRegion: { label: '경기도 이천시', postalCodePrefixes: ['173'] },
    limits: { maxDeliveryAddresses: 30, maxItemQuantity: 3 },
    items: [{ productId: 'product-1', roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0, roundNote }],
  };
}

async function itemErrors(roundNote: unknown) {
  const errors = await validate(plainToInstance(CreateSaleRoundDto, roundInput(roundNote)));
  return errors.filter((error) => error.property === 'items');
}

describe('회차 품목 한마디 입력 계약', () => {
  it('한마디 없이도, 상한 길이까지도 받는다', async () => {
    expect(await itemErrors(undefined)).toHaveLength(0);
    expect(await itemErrors('가'.repeat(SALE_ROUND_ITEM_NOTE_MAX_LENGTH))).toHaveLength(0);
  });

  it.each([
    ['상한보다 긴', '가'.repeat(SALE_ROUND_ITEM_NOTE_MAX_LENGTH + 1)],
    ['문자가 아닌', 42],
  ])('%s 한마디를 거부한다', async (_label, roundNote) => {
    expect(await itemErrors(roundNote)).not.toHaveLength(0);
  });
});

describe('roundNoteField', () => {
  it('앞뒤 공백을 걷고 글이 남을 때만 키를 만든다', () => {
    expect(roundNoteField('  넉넉히 준비했어요 ')).toEqual({ roundNote: '넉넉히 준비했어요' });
    expect(roundNoteField('   ')).toEqual({});
    expect(roundNoteField('')).toEqual({});
    expect(roundNoteField(undefined)).toEqual({});
    expect(roundNoteField(7)).toEqual({});
  });
});

describe('공개 회차 품목의 한마디', () => {
  const item = {
    id: 'item-1',
    roundId: 'round-1',
    storeId: 'store-1',
    productId: 'product-1',
    productNameSnapshot: '만천홍 호접란 2대',
    productImageUrlSnapshot: null,
    roundPrice: 12000,
    saleLimitQuantity: 5,
    reservedQuantity: 0,
    orderedQuantity: 0,
    displayOrder: 0,
    status: 'ACTIVE',
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
  } as SaleRoundItem;

  it('저장된 한마디를 공개 응답에 담는다', () => {
    expect(toPublicSaleRoundItem({ ...item, roundNote: '설 앞이라 넉넉히' }).roundNote).toBe('설 앞이라 넉넉히');
  });

  it('한마디가 없는 기존 품목은 키가 없다', () => {
    expect(Object.prototype.hasOwnProperty.call(toPublicSaleRoundItem(item), 'roundNote')).toBe(false);
  });
});
