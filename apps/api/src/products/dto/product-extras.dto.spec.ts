import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProductDto } from './create-product.dto';
import { findProductOptionIdConflict } from './product-extras.dto';
import { UpdateProductDto } from './update-product.dto';

const validProduct = {
  name: '호접란 빅립',
  images: [],
  price: 30000,
  category: 'orchid',
  saleType: 'normal',
  deliverySize: 'medium',
};

const extras = {
  size: { heightCm: 60, widthCm: 40, potDiameterCm: 15, bloomCount: 18 },
  light: 'medium',
  placements: ['living', 'office'],
  careGuide: {
    watering: '겉흙이 마르면 일주일에 한 번',
    light: '직사광선을 피한 밝은 곳',
    temperature: '18~25도',
    repotting: '꽃이 지고 난 뒤 1~2년마다',
  },
  options: [
    {
      id: 'pot',
      name: '화분',
      choices: [
        { id: 'basic', label: '기본 화분', priceDelta: 0 },
        { id: 'ceramic', label: '도자기 화분', priceDelta: 8000 },
      ],
    },
    {
      id: 'topper',
      name: '축하 토퍼',
      choices: [
        { id: 'none', label: '토퍼 없음', priceDelta: 0 },
        { id: 'opening', label: '祝 開業', priceDelta: 5000 },
      ],
    },
  ],
  guaranteed: true,
  aliases: ['팔레놉시스', 'phalaenopsis'],
  notice: {
    itemName: '호접란 빅립',
    origin: '국내산(경기도 이천)',
    producer: '디어 오키드',
    certification: '해당 없음',
    csPhone: '010-0000-0000',
  },
  pickCriteria: ['꽃대 2대, 곧게 선 것', '봉오리가 절반 넘게 남은 것'],
};

describe('상품 추가 정보(벤치마킹 비교) 계약', () => {
  it('추가 정보 전체를 상품 등록·수정에서 허용한다', async () => {
    expect(await validate(plainToInstance(CreateProductDto, { ...validProduct, ...extras }))).toHaveLength(0);
    expect(await validate(plainToInstance(UpdateProductDto, extras))).toHaveLength(0);
  });

  it('추가 정보가 없어도 기존 상품 입력은 그대로 통과한다', async () => {
    expect(await validate(plainToInstance(CreateProductDto, validProduct))).toHaveLength(0);
  });

  it.each([
    ['모르는 빛 조건', { light: 'dark' }],
    ['모르는 놓을 곳', { placements: ['garage'] }],
    ['음수 옵션 금액', { options: [{ id: 'pot', name: '화분', choices: [{ id: 'a', label: 'A', priceDelta: -1 }] }] }],
    ['선택지 없는 옵션 묶음', { options: [{ id: 'pot', name: '화분', choices: [] }] }],
    ['id 형식이 틀린 옵션', { options: [{ id: 'p o t', name: '화분', choices: [{ id: 'a', label: 'A', priceDelta: 0 }] }] }],
    ['0cm 키', { size: { heightCm: 0 } }],
    ['너무 긴 관리 안내', { careGuide: { ...extras.careGuide, watering: '가'.repeat(121) } }],
    ['객체가 아닌 고시 정보', { notice: '국내산' }],
    ['문자가 아닌 고시 항목', { notice: { origin: 82 } }],
    ['너무 긴 품명', { notice: { itemName: '가'.repeat(61) } }],
    ['너무 긴 원산지', { notice: { origin: '가'.repeat(41) } }],
    ['너무 긴 생산자', { notice: { producer: '가'.repeat(41) } }],
    ['너무 긴 인증·허가 사항', { notice: { certification: '가'.repeat(101) } }],
    ['너무 긴 상담 전화', { notice: { csPhone: '0'.repeat(21) } }],
    ['너무 많은 고르는 기준', { pickCriteria: Array.from({ length: 9 }, (_, i) => `기준 ${i}`) }],
    ['너무 긴 고르는 기준', { pickCriteria: ['가'.repeat(41)] }],
    ['빈 고르는 기준', { pickCriteria: [''] }],
    ['공백만 있는 고르는 기준', { pickCriteria: ['   '] }],
    ['문자가 아닌 고르는 기준', { pickCriteria: [3] }],
  ])('%s을 거부한다', async (_label, patch) => {
    expect(await validate(plainToInstance(UpdateProductDto, patch))).not.toHaveLength(0);
  });

  it('고시 정보는 일부 항목만 보내거나 비워 보내도 된다(빈 칸은 화면이 기본값으로 채운다)', async () => {
    expect(await validate(plainToInstance(UpdateProductDto, { notice: { origin: '국내산' } }))).toHaveLength(0);
    expect(await validate(plainToInstance(UpdateProductDto, { notice: {} }))).toHaveLength(0);
  });

  it('고시 정보 안의 모르는 항목은 실제 파이프 옵션(whitelist)에서 거부한다', async () => {
    const errors = await validate(plainToInstance(UpdateProductDto, { notice: { maker: '누군가' } }), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((error) => error.property)).toContain('notice');
  });

  it('정상가(listPrice)는 더 이상 받지 않는다 — 할인 표시는 지난 회차 가격으로 서버가 계산한다', async () => {
    const errors = await validate(plainToInstance(UpdateProductDto, { listPrice: 39000 }), {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((error) => error.property)).toContain('listPrice');
  });

  it('선택지의 문구 입력 여부(needsText)는 더 이상 받지 않는다 — 자유 문구는 주문의 포장 라벨로 받는다', async () => {
    const errors = await validate(
      plainToInstance(UpdateProductDto, {
        options: [{ id: 'topper', name: '축하 토퍼', choices: [{ id: 'a', label: 'A', priceDelta: 0, needsText: true }] }],
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors.map((error) => error.property)).toContain('options');
  });

  it.each([
    [true, 0],
    [false, 0],
    [undefined, 0],
    [null, 1],
    ['true', 1],
    [1, 1],
  ])('선택지의 문구 받기(asksTagText)는 참·거짓만 받는다(%p)', async (asksTagText, errorCount) => {
    const errors = await validate(
      plainToInstance(UpdateProductDto, {
        options: [{ id: 'tag', name: '문구 택', choices: [{ id: 'a', label: 'A', priceDelta: 0, asksTagText }] }],
      }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors).toHaveLength(errorCount);
  });

  it('옵션 묶음·선택지 id 중복을 찾는다', () => {
    expect(findProductOptionIdConflict(extras.options)).toBeNull();
    expect(
      findProductOptionIdConflict([
        { id: 'pot', choices: [{ id: 'a' }] },
        { id: 'pot', choices: [{ id: 'b' }] },
      ]),
    ).toContain('pot');
    expect(findProductOptionIdConflict([{ id: 'pot', choices: [{ id: 'a' }, { id: 'a' }] }])).toContain(
      'pot/a',
    );
  });
});
