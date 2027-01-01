// 시험 전용. DOM 없이 훅과 컴포넌트 함수의 동작을 보려고 React 훅을 최소 구현으로 바꾼다.
// `vi.mock('react', async (original) => ({ ...(await original()), ...harness.react }))`로 쓴다.
// 상태가 바뀌면 다음 render에서 새 값을 돌려주고, effect는 의존성이 바뀐 render 뒤에만 선언 순서대로 돈다.
type Effect = { ran?: boolean; deps?: readonly unknown[]; cleanup?: unknown };

const sameDeps = (a?: readonly unknown[], b?: readonly unknown[]) =>
  a !== undefined &&
  b !== undefined &&
  a.length === b.length &&
  a.every((value, index) => Object.is(value, b[index]));

export function createHookHarness() {
  let slots: unknown[] = [];
  let cursor = 0;
  let pending: Array<() => void> = [];

  const slot = <T>(create: () => T): T => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = create();
    return slots[index] as T;
  };
  const memo = <T>(create: () => T, deps: readonly unknown[]): T => {
    const index = cursor++;
    const previous = slots[index] as { deps: readonly unknown[]; value: T } | undefined;
    if (previous && sameDeps(previous.deps, deps)) return previous.value;
    const value = create();
    slots[index] = { deps, value };
    return value;
  };

  return {
    reset() {
      slots = [];
    },
    /** 화면을 떠날 때처럼 남은 effect를 정리한다. */
    unmount() {
      for (const state of slots as Array<Effect | undefined>) {
        if (typeof state?.cleanup === 'function') state.cleanup();
      }
      slots = [];
    },
    /** 한 번 그린 뒤 의존성이 바뀐 effect를 돌린다. 상태를 바꿨으면 다시 불러야 새 값이 보인다. */
    render<T>(fn: () => T): T {
      cursor = 0;
      pending = [];
      const result = fn();
      for (const run of pending) run();
      return result;
    },
    react: {
      useState<T>(initial: T | (() => T)) {
        const state = slot(() => {
          const created = {
            value: typeof initial === 'function' ? (initial as () => T)() : initial,
            set: (next: T | ((current: T) => T)) => {
              created.value =
                typeof next === 'function' ? (next as (current: T) => T)(created.value) : next;
            },
          };
          return created;
        });
        return [state.value, state.set] as const;
      },
      useRef: <T>(initial: T) => slot(() => ({ current: initial })),
      useId: () => slot(() => `id-${cursor}`),
      useMemo: memo,
      useCallback: <T>(callback: T, deps: readonly unknown[]) => memo(() => callback, deps),
      useEffect(effect: () => unknown, deps?: readonly unknown[]) {
        const state = slot<Effect>(() => ({}));
        if (state.ran && sameDeps(state.deps, deps)) return;
        state.deps = deps;
        state.ran = true;
        pending.push(() => {
          if (typeof state.cleanup === 'function') state.cleanup();
          state.cleanup = effect();
        });
      },
    },
  };
}
