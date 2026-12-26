import type { SaleRound } from '@greenhub/shared';

// 회차 메모: 경매에서 산 개수(work-app-convenience-plan.md Q57)와 포장한 주문 체크(Q56).
//
// 이 기기(localStorage)에만 둔다. 저장하는 것은 회차·상품·주문 ID와 개수·체크, 그리고 누구의 메모인지 가릴
// 사용자 ID뿐이다. 이름·주소·전화·요청사항·라벨 문구는 저장하지 않는다. 주문 상태가 아니라 판매자의 메모이므로
// 이 값으로 주문 상태를 짐작해 보이지 않는다.

export interface RoundWork {
  /** 상품 ID → 산 개수. 적지 않은 상품은 없다. */
  readonly bought: Readonly<Record<string, number>>;
  /** 포장한 주문 ID. */
  readonly packed: readonly string[];
}

export const EMPTY_ROUND_WORK: RoundWork = { bought: {}, packed: [] };
/** 한 품목에 적을 수 있는 가장 큰 개수. */
export const MAX_BOUGHT = 9999;

const STORAGE_KEY = 'greenhub:seller:round-work';
const listeners = new Set<() => void>();
/** 저장하지 못한 값. 앱을 켜 둔 동안만 쓰고, 저장소에 옛 값이 남아 있어도 이 값이 먼저다. */
let unsaved: string | null = null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isBought = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_BOUGHT;

/** 저장할 모양만 남긴다. 그 밖의 값은 버린다. */
function toRoundWork(value: unknown): RoundWork | null {
  if (!isRecord(value) || !isRecord(value.bought) || !Array.isArray(value.packed)) return null;
  return {
    bought: Object.fromEntries(
      Object.entries(value.bought).filter((entry): entry is [string, number] => isBought(entry[1])),
    ),
    packed: [...new Set(value.packed.filter((id): id is string => typeof id === 'string'))],
  };
}

function readSaved(raw: string | null): { userId: string; rounds: Record<string, unknown> } | null {
  try {
    const saved: unknown = raw ? JSON.parse(raw) : null;
    if (!isRecord(saved) || typeof saved.userId !== 'string' || !isRecord(saved.rounds))
      return null;
    return { userId: saved.userId, rounds: saved.rounds };
  } catch {
    return null;
  }
}

/** 이 사용자의 회차별 메모. 없거나 다른 계정의 것이거나 깨졌으면 비어 있다. */
export function parseRoundWork(raw: string | null, userId: string): Record<string, RoundWork> {
  const saved = readSaved(raw);
  if (saved?.userId !== userId) return {};
  return Object.fromEntries(
    Object.entries(saved.rounds).flatMap(([roundId, value]) => {
      const work = toRoundWork(value);
      return work ? [[roundId, work]] : [];
    }),
  );
}

export function readRoundWorkSnapshot(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function subscribeRoundWork(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** 지금 메모가 저장되지 않아 앱을 닫으면 사라지는가. */
export function isRoundWorkUnsaved(): boolean {
  return unsaved !== null;
}

function notifyListeners() {
  for (const listener of [...listeners]) listener();
}

function save(userId: string, rounds: Record<string, RoundWork>) {
  if (Object.keys(rounds).length === 0) {
    clearRoundWork();
    return;
  }
  const raw = JSON.stringify({ userId, rounds });
  try {
    // 주인을 모르면 다른 계정이 썼을 때 지울 수 없으므로 이 화면에서만 쓴다.
    if (!userId) throw new Error('사용자 ID가 없습니다.');
    window.localStorage.setItem(STORAGE_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
  }
  notifyListeners();
}

/** 한 회차의 메모를 바꾼다. 그 회차에 처음 적은 것이면 true. */
export function updateRoundWork(
  userId: string,
  roundId: string,
  change: (current: RoundWork) => RoundWork,
): boolean {
  const rounds = parseRoundWork(readRoundWorkSnapshot(), userId);
  const next = toRoundWork(change(rounds[roundId] ?? EMPTY_ROUND_WORK)) ?? EMPTY_ROUND_WORK;
  save(userId, { ...rounds, [roundId]: next });
  return !(roundId in rounds);
}

/** 끝났거나 목록에 없는 회차의 메모를 지운다. 목록이 비어 있으면 아직 받지 못한 것일 수 있어 그대로 둔다. */
export function pruneRoundWork(
  userId: string,
  rounds: ReadonlyArray<Pick<SaleRound, 'id' | 'status'>>,
): void {
  if (rounds.length === 0) return;
  const active = new Set(
    rounds
      .filter((round) => round.status !== 'COMPLETED' && round.status !== 'CANCELLED')
      .map((round) => round.id),
  );
  const saved = Object.entries(parseRoundWork(readRoundWorkSnapshot(), userId));
  const kept = saved.filter(([roundId]) => active.has(roundId));
  if (kept.length < saved.length) save(userId, Object.fromEntries(kept));
}

/** 다른 계정의 메모가 남아 있으면 지운다. */
export function claimRoundWork(userId: string): void {
  const raw = readRoundWorkSnapshot();
  if (raw !== null && readSaved(raw)?.userId !== userId) clearRoundWork();
}

/** 모두 지운다(로그아웃). */
export function clearRoundWork(): void {
  unsaved = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 저장소가 막혀 있으면 지울 것도 없다.
  }
  notifyListeners();
}
