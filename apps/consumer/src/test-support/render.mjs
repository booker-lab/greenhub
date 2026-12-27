import { createSourceLoader } from './load-source.mjs';

// 화면 부품을 실제 코드로 그려 상태 변화까지 보는 작은 렌더러. 브라우저 없이 함수 부품의 상태·effect를 돌리고,
// 문자열 이름의 요소를 순서대로 모은다. 배치와 색은 보지 않는다(그것은 브라우저 확인이 맡는다).

const Fragment = Symbol('Fragment');
const passThrough = ({ children }) => children;

export function createRenderer(stubs = {}) {
  let current = null;
  const slot = (create) => {
    const { slots } = current;
    const index = current.at++;
    if (!(index in slots)) slots[index] = create();
    return slots[index];
  };
  const effect = (run, deps) => {
    const own = slot(() => ({ deps: null, cleanup: null }));
    if (own.deps && deps && deps.every((dep, i) => Object.is(dep, own.deps[i]))) return;
    own.deps = deps ?? null;
    current.root.effects.push(() => {
      own.cleanup?.();
      own.cleanup = run();
    });
  };
  const react = {
    Fragment,
    Suspense: passThrough,
    // 이미 풀린 값만 받는다(화면의 params).
    use: (value) => value,
    useCallback: (callback) => callback,
    useEffect: effect,
    useLayoutEffect: effect,
    useId: () => slot(() => ({ id: `id-${++current.root.ids}` })).id,
    useMemo: (create) => create(),
    useRef: (initial) => slot(() => ({ current: initial })),
    // 저장소가 바뀌어도 스스로 다시 그리지 않는다. 시험이 update로 다시 그린다.
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useState: (initial) => {
      const own = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      const { root } = current;
      const set = (next) => {
        const value = typeof next === 'function' ? next(own.value) : next;
        if (Object.is(value, own.value)) return;
        own.value = value;
        root.dirty = true;
      };
      return [own.value, set];
    },
  };
  const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
  const load = createSourceLoader({
    react,
    'react/jsx-runtime': { Fragment, jsx, jsxs: jsx },
    ...stubs,
  });

  function mount(component, firstProps) {
    const root = { ids: 0, effects: [], dirty: false, states: new Map() };
    let props = firstProps;
    let nodes = [];
    function walk(node, path) {
      if (node === null || node === undefined || typeof node === 'boolean') return '';
      if (Array.isArray(node)) {
        return node.map((child, i) => walk(child, `${path}/${child?.key ?? i}`)).join('');
      }
      if (typeof node !== 'object') return String(node);
      if (typeof node.type === 'function') {
        const id = `${path}<${node.type.name}`;
        if (!root.states.has(id)) root.states.set(id, []);
        const outer = current;
        current = { root, slots: root.states.get(id), at: 0 };
        const output = node.type(node.props);
        current = outer;
        return walk(output, id);
      }
      if (node.type === Fragment) {
        // key가 바뀐 묶음은 새로 뜬 것이라 안의 상태를 잇지 않는다.
        return walk(node.props.children, node.key === undefined ? path : `${path}#${node.key}`);
      }
      const entry = { type: node.type, props: node.props, text: '' };
      nodes.push(entry);
      entry.text = walk(node.props.children, `${path}<${node.type}`);
      return entry.text;
    }
    function render() {
      for (let pass = 0; pass < 10; pass += 1) {
        root.dirty = false;
        nodes = [];
        walk(jsx(component, props), '');
        for (const run of root.effects.splice(0)) run();
        if (!root.dirty) return nodes;
      }
      throw new Error('다시 그리기가 끝나지 않아요');
    }
    return {
      nodes: () => (root.dirty ? render() : nodes),
      update: (next) => {
        props = { ...props, ...next };
        return render();
      },
      start: render,
    };
  }
  return { load, mount };
}
