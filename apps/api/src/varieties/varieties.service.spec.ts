import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { InternalServerErrorException, Logger } from '@nestjs/common';
import { VARIETIES_LIST_LIMIT, VarietiesService } from './varieties.service';
import { CreateVarietyDto } from './dto/create-variety.dto';
import { UpdateVarietyDto } from './dto/update-variety.dto';

describe('VarietiesService.update', () => {
  it('mutable 품종 속성을 PATCH하고 기존 필드도 함께 갱신한다', async () => {
    const update = jest.fn().mockResolvedValue(undefined);
    const existing = {
      name: '기존 품종',
      flowerSize: 'small',
      plantSize: 'medium',
      availableStemTypes: ['외대'],
      notes: '기존 메모',
    };
    const document = {
      get: jest.fn().mockResolvedValue({ exists: true, data: () => existing }),
      update,
    };
    const collection = { doc: jest.fn().mockReturnValue(document) };
    const firestore = { collection: jest.fn().mockReturnValue(collection) };
    const service = new VarietiesService(firestore as never);
    const dto = plainToInstance(UpdateVarietyDto, {
      flowerSize: 'large',
      plantSize: 'small',
      availableStemTypes: ['쌍대', '3대'],
      notes: '새 메모',
    });

    const result = await service.update('variety-1', dto);

    expect(update).toHaveBeenCalledWith({
      flowerSize: 'large',
      plantSize: 'small',
      availableStemTypes: ['쌍대', '3대'],
      notes: '새 메모',
    });
    expect(result).toMatchObject({
      flowerSize: 'large',
      plantSize: 'small',
      availableStemTypes: ['쌍대', '3대'],
      notes: '새 메모',
    });
  });

  it('생략한 필드는 기존 값을 유지한다', async () => {
    const update = jest.fn().mockResolvedValue(undefined);
    const existing = {
      name: '기존 품종',
      flowerSize: 'small',
      plantSize: 'medium',
      availableStemTypes: ['외대'],
      notes: '기존 메모',
    };
    const document = {
      get: jest.fn().mockResolvedValue({ exists: true, data: () => existing }),
      update,
    };
    const collection = { doc: jest.fn().mockReturnValue(document) };
    const firestore = { collection: jest.fn().mockReturnValue(collection) };
    const service = new VarietiesService(firestore as never);

    const result = await service.update(
      'variety-1',
      plainToInstance(UpdateVarietyDto, { notes: '새 메모' }),
    );

    expect(update).toHaveBeenCalledWith({ notes: '새 메모' });
    expect(result).toMatchObject({
      flowerSize: 'small',
      plantSize: 'medium',
      availableStemTypes: ['외대'],
      notes: '새 메모',
    });
  });
});

describe('VarietiesService 도감 칸 저장', () => {
  function makeFirestore(existing: Record<string, unknown>) {
    const update = jest.fn().mockResolvedValue(undefined);
    const set = jest.fn().mockResolvedValue(undefined);
    const document = {
      get: jest.fn().mockResolvedValue({ exists: true, data: () => existing }),
      update,
      set,
    };
    const collection = { doc: jest.fn().mockReturnValue(document) };
    return { firestore: { collection: jest.fn().mockReturnValue(collection) }, update, set };
  }

  it('수정은 키우는 법을 DTO 인스턴스가 아닌 일반 객체로, 보내지 않은 칸 없이 쓴다', async () => {
    const { firestore, update } = makeFirestore({ name: '만천홍' });
    const service = new VarietiesService(firestore as never);

    await service.update(
      'variety-1',
      plainToInstance(UpdateVarietyDto, {
        intro: '진분홍 호접란',
        careGuide: { watering: '7~10일에 한 번' },
        occasions: ['parents'],
      }),
    );

    const written = update.mock.calls[0][0];
    expect(written).toEqual({
      intro: '진분홍 호접란',
      careGuide: { watering: '7~10일에 한 번' },
      occasions: ['parents'],
    });
    expect(Object.getPrototypeOf(written.careGuide)).toBe(Object.prototype);
  });

  it('생성은 도감 칸 없이도 기존처럼 저장한다(undefined 키 없음)', async () => {
    const { firestore, set } = makeFirestore({});
    const service = new VarietiesService(firestore as never);

    await service.create(
      plainToInstance(CreateVarietyDto, {
        name: '새 품종',
        category: 'orchid',
        subCategory: 'phalaenopsis',
        flowerSize: 'small',
        plantSize: 'medium',
        availableStemTypes: ['외대'],
        hasFragrance: false,
        fragranceLevel: 'none',
        bloomDuration: '60~90일',
        careLevel: 'easy',
        typicalColors: ['화이트'],
      }),
    );

    const written = set.mock.calls[0][0];
    expect(Object.values(written)).not.toContain(undefined);
    expect(written).toMatchObject({ name: '새 품종', notes: '' });
    expect(written).not.toHaveProperty('careGuide');
  });
});

describe('VarietiesService.findAll', () => {
  function makeQuery(get: jest.Mock) {
    const query: Record<string, jest.Mock> = {};
    query.where = jest.fn().mockReturnValue(query);
    query.orderBy = jest.fn().mockReturnValue(query);
    query.limit = jest.fn().mockReturnValue(query);
    query.get = get;
    return query;
  }

  it('정렬된 품종 목록을 상한 건수까지만 읽는다', async () => {
    const get = jest.fn().mockResolvedValue({
      docs: [{ id: 'variety-1', data: () => ({ name: '품종' }) }],
    });
    const query = makeQuery(get);
    const firestore = { collection: jest.fn().mockReturnValue(query) };
    const service = new VarietiesService(firestore as never);

    await expect(service.findAll('orchid')).resolves.toEqual([{ id: 'variety-1', name: '품종' }]);
    expect(query.where).toHaveBeenCalledWith('category', '==', 'orchid');
    expect(query.limit).toHaveBeenCalledWith(VARIETIES_LIST_LIMIT);
  });

  it('조회 오류를 빈 목록으로 숨기지 않고 일반 5xx 오류로 전파한다', async () => {
    const get = jest.fn().mockRejectedValue(new Error('FAILED_PRECONDITION: index missing'));
    const firestore = { collection: jest.fn().mockReturnValue(makeQuery(get)) };
    const service = new VarietiesService(firestore as never);
    const logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    try {
      const result = service.findAll();
      await expect(result).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(result).rejects.toThrow('품종 목록을 불러오지 못했습니다.');
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('index missing'));
    } finally {
      logError.mockRestore();
    }
  });
});
