// 며칠 동안의 일을 몇십 ms에 돌리는 가상 시계. jest 가짜 시계는 타이머마다 실제 매크로태스크를 여러 번 기다려,
// 타이머 수천 개를 쓰는 무작위 순서 시험에는 느리다. 설치하면 Date와 타이머를 바꾸고, restore()로 되돌린다.

type Task = { at: number; id: number; run: () => void; every?: number };

export function installVirtualClock(startAt: number) {
  const real = {
    Date: globalThis.Date,
    setTimeout: globalThis.setTimeout,
    setInterval: globalThis.setInterval,
    clearTimeout: globalThis.clearTimeout,
    clearInterval: globalThis.clearInterval,
  };
  const yieldToPromises = globalThis.setImmediate;
  const settle = () => new Promise<void>((resolve) => yieldToPromises(() => resolve()));
  let now = startAt;
  let lastId = 0;
  const tasks = new Map<number, Task>();

  const add = (run: () => void, ms = 0, every?: number) => {
    lastId += 1;
    tasks.set(lastId, { at: now + Math.max(0, ms), id: lastId, run, every });
    return lastId;
  };
  const remove = (id: unknown) => {
    if (typeof id === 'number') tasks.delete(id);
  };
  const nextDue = (until: number): Task | null => {
    let due: Task | null = null;
    for (const task of tasks.values()) {
      if (task.at > until) continue;
      if (!due || task.at < due.at || (task.at === due.at && task.id < due.id)) due = task;
    }
    return due;
  };

  class VirtualDate extends real.Date {
    constructor(...args: unknown[]) {
      super(...((args.length > 0 ? args : [now]) as [number]));
    }
    static override now() {
      return now;
    }
  }
  Object.assign(globalThis, {
    Date: VirtualDate,
    setTimeout: (run: () => void, ms?: number) => add(run, ms),
    setInterval: (run: () => void, ms: number) => add(run, ms, ms),
    clearTimeout: remove,
    clearInterval: remove,
  });

  return {
    /** 시계를 돌리며 그 사이의 타이머를 시각 순서대로 실행한다. */
    async advance(ms: number) {
      const until = now + ms;
      await settle();
      for (let task = nextDue(until); task; task = nextDue(until)) {
        now = task.at;
        tasks.delete(task.id);
        if (task.every) tasks.set(task.id, { ...task, at: now + task.every });
        task.run();
        await settle();
      }
      now = until;
    },
    restore() {
      tasks.clear();
      Object.assign(globalThis, real);
    },
  };
}

/** 씨앗이 같으면 늘 같은 값을 내는 난수(mulberry32). */
export function seededRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
    chance: (probability: number) => next() < probability,
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)],
  };
}
