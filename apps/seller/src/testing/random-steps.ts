// 시험 전용. 씨앗을 고정한 무작위 순서로 화면을 움직여, 사람이 떠올리지 못한 순서를 찾는다.

export type Random = ReturnType<typeof createRandom>;

/** 씨앗이 같으면 늘 같은 순서를 만든다(mulberry32). */
export function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (probability: number) => next() < probability,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
    /** 가장 오래된 것이나 아무 것 하나를 꺼낸다. */
    take: <T>(items: T[]): T | undefined => items.splice(Math.floor(next() * items.length), 1)[0],
  };
}

/** 기다리던 일을 모두 이어서 돌린다. */
export const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** 손으로 끝내는 약속 */
export function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/**
 * 사람이 쓴 글이 말없이 사라지는지 지켜본다. 화면의 코드를 믿지 않고, 칸마다 사람이 마지막으로 쓴 글과
 * 불러오기가 덮은 글을 따로 적어 둔다.
 */
export class HumanText {
  /** 사람이 쓴 뒤 아직 저장하지 않은 글 */
  readonly written = new Map<string, string>();
  /** 그 가운데 불러오기가 덮어 되돌리기로만 살릴 수 있는 칸 */
  readonly covered = new Set<string>();

  write(field: string, text: string) {
    this.written.set(field, text);
    this.covered.delete(field);
  }

  /** 불러오기가 이 칸을 바꿨다. */
  cover(field: string) {
    if (this.written.has(field)) this.covered.add(field);
  }

  /** 저장·나가기·초기화처럼 사람이 놓아준 때 */
  release() {
    this.written.clear();
    this.covered.clear();
  }

  /** 지금 화면에서 사라진 글. 덮인 칸은 되돌릴 때 따로 본다. */
  lost(shown: Record<string, string>): string[] {
    return [...this.written]
      .filter(([field, text]) => !this.covered.has(field) && shown[field] !== text)
      .map(([field, text]) => `${field}: '${text}' → '${shown[field]}'`);
  }

  /**
   * 되돌리기를 눌렀다. 덮인 글은 돌아와야 한다. 불러온 뒤 사람이 다시 쓴 칸은 불러오기 앞의 값으로 가도
   * 사람이 고른 일이라 놓아준다. 돌아오지 않은 칸을 알려 준다.
   */
  undone(shown: Record<string, string>): string[] {
    const missing = [...this.covered]
      .filter((field) => shown[field] !== this.written.get(field))
      .map((field) => `${field}: '${this.written.get(field)}' 대신 '${shown[field]}'`);
    this.covered.clear();
    for (const [field, text] of this.written) {
      if (shown[field] !== text) this.written.delete(field);
    }
    return missing;
  }
}
