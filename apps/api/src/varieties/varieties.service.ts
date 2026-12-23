import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { toFirestoreData } from '../common/firestore/firestore-data';
import { FirestoreService } from '../firestore/firestore.service';
import { CreateVarietyDto } from './dto/create-variety.dto';
import { UpdateVarietyDto } from './dto/update-variety.dto';

/** 품종 목록 한 번에 돌려주는 최대 건수(참조 데이터라 수백 건 이내를 전제로 한다). */
export const VARIETIES_LIST_LIMIT = 500;

@Injectable()
export class VarietiesService {
  private readonly logger = new Logger(VarietiesService.name);

  constructor(private readonly firestore: FirestoreService) {}

  async findAll(category?: string) {
    try {
      let ref = this.firestore.collection('varieties') as any;
      if (category) {
        ref = ref.where('category', '==', category);
      }
      const ordered = ref.orderBy('subCategory').orderBy('name');
      const snap = await ordered.limit(VARIETIES_LIST_LIMIT).get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (e: unknown) {
      this.logger.error(
        `품종 목록 조회 실패 (category=${category ?? 'all'}): ${e instanceof Error ? e.message : String(e)}`,
      );
      throw new InternalServerErrorException('품종 목록을 불러오지 못했습니다.');
    }
  }

  async findOne(id: string) {
    const doc = await this.firestore.collection('varieties').doc(id).get();
    if (!doc.exists) throw new NotFoundException(`품종을 찾을 수 없습니다: ${id}`);
    return { id: doc.id, ...doc.data() };
  }

  async create(dto: CreateVarietyDto) {
    const id = randomUUID();
    const now = new Date().toISOString();
    // 도감 칸 같은 중첩 DTO 인스턴스와 보내지 않은 선택 칸(undefined)은 Firestore가 받지 않으므로 일반 객체로 바꾼다.
    const data = { ...toFirestoreData(dto), notes: dto.notes ?? '', createdAt: now };
    await this.firestore.collection('varieties').doc(id).set(data);
    return { id, ...data };
  }

  async update(id: string, dto: UpdateVarietyDto) {
    const doc = await this.firestore.collection('varieties').doc(id).get();
    if (!doc.exists) throw new NotFoundException(`품종을 찾을 수 없습니다: ${id}`);
    const changes = toFirestoreData(dto) as Record<string, unknown>;
    await this.firestore
      .collection('varieties')
      .doc(id)
      .update(changes);
    return { id, ...doc.data(), ...changes };
  }
}
