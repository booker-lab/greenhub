import type { Variety } from '@greenhub/shared';
import type { ReactElement, ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import { createRandom, deferred, HumanText, settle } from '../../../testing/random-steps';
import { DETAIL_PACKAGE_RETRY } from '../../../lib/detail-package-file';
import type { VarietyDogamForm } from './_lib';

// 도감 화면을 통째로 돌려(나가기 확인도 진짜다) 어떤 순서로 겹쳐도 지켜야 할 것을 본다.
const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  list: { items: [] as unknown[], reload: async () => {} },
  apiJson: vi.fn(),
  push: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/components/AppToaster', () => ({ notify: vi.fn() }));
vi.mock('@/components/DetailPackageFileButton', () => ({ DetailPackageFileButton: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/useLeaveGuard', () => import('../../../components/useLeaveGuard'));
vi.mock('@/hooks/useAdmin', () => ({
  useAdminList: () => ({ ...mocks.list, loading: false, error: null, token: 'token' }),
}));
vi.mock('@/lib/api', () => ({ ApiError: class extends Error {}, apiJson: mocks.apiJson }));
vi.mock('@/lib/detail-package-file', () => import('../../../lib/detail-package-file'));

const { default: AdminVarietiesClient } = await import('./_client');
const { VarietyEditor } = await import('./_components/VarietyEditor');
const { VarietiesTable } = await import('./_components/VarietiesTable');
const { VarietyPackageNotice } = await import('./_components/VarietyPackageNotice');
const { ConfirmModal } = await import('../../../components/ConfirmModal');
const { DetailPackageFileButton } = await import('@/components/DetailPackageFileButton');

const SEQUENCES = 800;
const STEPS = 24;
const FIELDS = ['intro', 'watering', 'light', 'temperature'] as const;
type Field = (typeof FIELDS)[number];
type Texts = Record<Field, string>;

type Props = Record<string, unknown> & { children?: ReactNode; action?: ReactNode };
function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.action), ...collect(element.props.children)];
}
/** 요소 안의 글. 안내가 상자 부품 안에 있어도 읽는다. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (!node || typeof node !== 'object' || !('props' in node)) return '';
  return textOf((node as ReactElement<Props>).props.children);
}
function draw() {
  const elements = collect(harness.render(() => AdminVarietiesClient()));
  const props = <T,>(type: unknown) => elements.find((el) => el.type === type)?.props as T;
  return {
    editor: props<
      | {
          form: VarietyDogamForm;
          saving: boolean;
          saveDisabled?: boolean;
          onIntroChange: (text: string) => void;
          onCareChange: (field: string, text: string) => void;
          onSave: () => Promise<void>;
        }
      | undefined
    >(VarietyEditor),
    table: props<{
      varieties: Variety[];
      selectedId: string | null;
      onSelect: (variety: Variety) => void;
    }>(VarietiesTable),
    notice: props<{ done: unknown; onUndo: () => void; disabled: boolean }>(VarietyPackageNotice),
    dialog: props<{ opened: boolean; onConfirm: () => void; onClose: () => void }>(ConfirmModal),
    alert: textOf(elements.find((el) => el.props.role === 'alert')?.props.children),
    button: props<{ onPick: (file: File) => Promise<void>; disabled: boolean }>(DetailPackageFileButton),
  };
}
type Screen = ReturnType<typeof draw>;

const textsOf = (value?: Partial<Pick<Variety, 'intro' | 'careGuide'>> | null): Texts => ({
  intro: value?.intro ?? '',
  watering: value?.careGuide?.watering ?? '',
  light: value?.careGuide?.light ?? '',
  temperature: value?.careGuide?.temperature ?? '',
});

const LISA = {
  id: 'v-lisa',
  name: '리사',
  intro: '저장 소개',
  careGuide: { watering: '저장 물', light: '저장 빛' },
} as Variety;
const ROSE = { id: 'v-rose', name: '장미', intro: '저장 소개' } as Variety;

interface Package {
  name: string;
  texts: Partial<Texts>;
}
/** '저장 …'은 저장된 값과 같은 글이다. */
const PACKAGES: Package[] = ['리사', '장미'].flatMap((name) => [
  { name, texts: { intro: '파일 가', watering: '파일 가', light: '파일 가', temperature: '파일 가' } },
  { name, texts: { intro: '파일 나' } },
  { name, texts: { watering: '파일 다', temperature: '파일 다' } },
  { name, texts: { intro: '저장 소개', watering: '저장 물' } },
]);
const packageText = ({ name, texts: { intro, ...careGuide } }: Package) =>
  JSON.stringify({
    format: 'greenlove.detail-package',
    version: 1,
    createdAt: '2027-01-11T15:20:00+09:00',
    variety: { name, ...(intro ? { intro } : {}), careGuide },
    photos: [{ kind: 'whole', base64: '/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAH/2Q==' }],
  });

async function runSequence(seed: number): Promise<string[]> {
  const random = createRandom(seed);
  const problems: string[] = [];
  const trail: string[] = [];
  const report = (what: string) => problems.push(`씨앗 ${seed} [${trail.join(' → ')}] ${what}`);

  harness.reset();
  mocks.push.mockReset();
  let clickLink: ((event: unknown) => void) | undefined;
  vi.stubGlobal('window', {
    innerHeight: 800,
    location: { href: 'https://seller.test/admin/varieties' },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('document', {
    addEventListener: (_type: string, listener: (event: unknown) => void) => {
      clickLink = listener;
    },
    removeEventListener: () => {
      clickLink = undefined;
    },
  });

  /** 서버에 저장된 값 */
  const server = new Map<string, Variety>([ROSE, LISA].map((variety) => [variety.id, variety]));
  const listed = () => (random.chance(0.3) ? [{ id: 'v-none' } as Variety] : []).concat([...server.values()]);
  mocks.list = {
    items: listed(),
    // 목록을 다시 읽지 못할 때도 있다.
    reload: async () => {
      if (random.chance(0.5)) mocks.list = { ...mocks.list, items: listed() };
    },
  };
  let screen = draw();
  const saves: Array<{ id: string; body: object; done: ReturnType<typeof deferred<unknown>> }> = [];
  mocks.apiJson.mockImplementation((path: string, _token: string, options: { body: string }) => {
    const body = JSON.parse(options.body);
    const shown = textsOf(screen.editor?.form);
    const sent = textsOf(body);
    for (const field of FIELDS) {
      if (shown[field] !== sent[field]) report(`마. 저장 본문 ${field}: 화면 '${shown[field]}' 본문 '${sent[field]}'`);
    }
    const done = deferred<unknown>();
    saves.push({ id: path.split('/').at(-1) ?? '', body, done });
    return done.promise;
  });

  const human = new HumanText();
  const files: Array<{ file: Package; finish: () => void }> = [];
  const work: Promise<unknown>[] = [];
  const old: Screen[] = [];
  let count = 0;
  let savingTexts = textsOf();
  let left = false;
  /** 지금 유효한 불러오기의 파일. 무효가 되면 null이다. */
  let live: Package | null = null;
  /** 확인 창에서 기다리는 일 */
  let waiting: { to: string } | 'link' | null = null;
  /** 이번에 사람이 가기로 한 품종 */
  let going: string | null = null;
  let before = { id: null as string | null, texts: textsOf() };

  const check = () => {
    const id = screen.table.selectedId;
    const now = textsOf(screen.editor?.form);
    const filled = screen.notice.done !== null && screen.notice.done !== old.at(-1)?.notice.done;
    const name = id ? server.get(id)?.name : undefined;
    if (filled) {
      if (!live) report('나. 무효인 불러오기가 채움');
      else if (live.name !== name) report(`다. '${name}'에 '${live.name}' 파일이 들어감`);
    }
    // 품종이 바뀌었으면 마지막으로 저장된 글에서, 아니면 앞의 글에서 시작해야 한다.
    const moved = id !== before.id;
    if (moved && human.written.size > 0) {
      report('가. 쓰던 글이 있는데 묻지 않고 옮겨 감');
      human.release();
    }
    if (moved && !filled && going !== id) report('다. 고르지 않은 품종으로 옮겨 감');
    const base = moved ? textsOf(server.get(id ?? '')) : before.texts;
    for (const field of FIELDS) {
      const expected = (filled && live?.texts[field]) || base[field];
      if (now[field] !== expected) report(`나. ${field}: '${expected}'이어야 하는데 '${now[field]}'`);
    }
    if (filled && live) {
      for (const field of Object.keys(live.texts)) human.cover(field);
      live = null;
    }
    const lost = human.lost(now);
    if (lost.length > 0 && problems.length === 0) report(`가. 쓴 글이 사라짐: ${lost.join()}`);
    // 무효가 되지 않은 파일은 읽거나 묻는 중이 아니면 이미 채웠어야 한다.
    if (live && !screen.button.disabled && !(waiting && waiting !== 'link' && waiting.to === 'import')) {
      report(`나. '${live.name}' 파일을 채우지 않음`);
      live = null;
    }
    if (screen.dialog.opened && !waiting) report('나. 묻지 않은 일의 확인 창이 뜸');
    if (screen.alert.includes(DETAIL_PACKAGE_RETRY)) report('라. 예기치 못한 예외로 멈춤');
    going = null;
    before = { id, texts: now };
  };

  const actions: Record<string, () => void | Promise<void>> = {
    쓰기: () => {
      const field = random.pick(['intro', 'intro', 'watering', 'light'] as const);
      const text = `사람 ${++count}`;
      if (field === 'intro') screen.editor?.onIntroChange(text);
      else screen.editor?.onCareChange(field, text);
      human.write(field, text);
      before.texts = { ...before.texts, [field]: text };
    },
    파일: () => {
      const file = { ...random.pick(PACKAGES) };
      const text = deferred<string>();
      files.push({ file, finish: () => text.resolve(packageText(file)) });
      live = file;
      work.push(screen.button.onPick({ size: 1, text: () => text.promise } as File));
    },
    읽힘: async () => {
      // 무효가 된 파일의 읽기가 먼저 끝날 수도 있다.
      const read = random.take(files);
      read?.finish();
      if (!read || read.file !== live) return;
      if (screen.dialog.opened) live = null;
      await settle();
      if (live && draw().dialog.opened) waiting = { to: 'import' };
    },
    되돌리기: () => {
      screen.notice.onUndo();
      screen = draw();
      const now = textsOf(screen.editor?.form);
      const missing = human.undone(now);
      if (missing.length > 0) report(`가. 되돌려도 쓴 글이 안 돌아옴: ${missing.join()}`);
      before.texts = now;
    },
    저장: () => {
      work.push(screen.editor?.onSave() ?? Promise.resolve());
      live = null;
      // 저장을 누른 때의 글은 저장을 맡긴 것이다. 그 뒤에 쓴 글은 따로 지킨다.
      savingTexts = before.texts;
    },
    '저장 끝': () => {
      const save = saves.shift();
      if (!save) return;
      if (random.chance(0.4)) {
        save.done.reject(new Error('저장 실패'));
        return;
      }
      const saved = { ...(server.get(save.id) as Variety), ...save.body };
      server.set(save.id, saved);
      save.done.resolve(saved);
      if (save.id !== before.id) return;
      // 저장을 맡긴 글은 놓아주고, 그 뒤에 쓴 글만 남긴다. 나머지 칸은 저장된 값이 된다.
      for (const [field, text] of human.written) {
        if (human.covered.has(field) || savingTexts[field as Field] === text) human.written.delete(field);
      }
      human.covered.clear();
      const stored = textsOf(saved);
      for (const field of FIELDS) {
        if (!human.written.has(field)) before.texts = { ...before.texts, [field]: stored[field] };
      }
    },
    품종: () => {
      const to = random.pick([LISA.id, ROSE.id]);
      const variety = screen.table.varieties.find((item) => item.id === to);
      if (!variety || to === screen.table.selectedId) return;
      live = null;
      screen.table.onSelect(variety);
      if (draw().dialog.opened) waiting = { to };
      else going = to;
    },
    링크: () => {
      const listener = clickLink;
      listener?.({
        button: 0,
        target: { closest: () => ({ href: 'https://seller.test/admin/orders', target: '' }) },
        preventDefault: () => {},
        stopPropagation: () => {},
      });
      if (draw().dialog.opened) waiting = 'link';
      else {
        if (human.written.size > 0) report('가. 쓰던 글이 있는데 묻지 않고 화면을 떠남');
        left = true;
      }
    },
    나가기: () => {
      const target = waiting;
      waiting = null;
      human.release();
      screen.dialog.onConfirm();
      if (target === 'link') {
        if (mocks.push.mock.calls.length !== 1) report('다. 나가기를 눌렀는데 그 화면으로 가지 않음');
        left = true;
      } else if (target && target.to !== 'import') going = target.to;
      if (target && target !== 'link' && target.to !== 'import') {
        if (draw().table.selectedId !== target.to) report('다. 나가기를 눌렀는데 그 품종으로 가지 않음');
      }
    },
    '계속 고치기': () => {
      if (waiting !== 'link' && waiting?.to === 'import') live = null;
      waiting = null;
      screen.dialog.onClose();
    },
    '지나간 버튼': () => {
      const past = random.pick(old);
      if (!past) return;
      if (past.dialog.opened && !screen.dialog.opened) {
        past.dialog.onConfirm();
        past.dialog.onClose();
      }
      if (past.notice.done && !screen.notice.done) past.notice.onUndo();
    },
  };
  const possible = () => {
    const names: string[] = [];
    if (screen.dialog.opened) names.push('나가기', '나가기', '계속 고치기', '계속 고치기');
    else {
      names.push('품종', '품종', '지나간 버튼');
      if (random.chance(0.15)) names.push('링크');
      if (screen.editor) names.push('쓰기', '쓰기', '쓰기');
      if (screen.editor && !screen.editor.saving && !screen.editor.saveDisabled) names.push('저장');
      if (!screen.button.disabled) names.push('파일', '파일', '파일', '파일');
      if (screen.notice.done && !screen.notice.disabled) names.push('되돌리기', '되돌리기');
    }
    if (files.length > 0) names.push('읽힘', '읽힘', '읽힘');
    if (saves.length > 0) names.push('저장 끝', '저장 끝');
    return names;
  };
  const step = async (name: string) => {
    trail.push(name);
    await actions[name]();
    await settle();
    old.push(screen);
    screen = draw();
    if (!left) check();
  };
  for (let index = 0; index < STEPS && !left && problems.length === 0; index += 1) {
    await step(random.pick(possible()));
  }
  for (let index = 0; index < 20 && !left && problems.length === 0; index += 1) {
    if (screen.dialog.opened) await step('계속 고치기');
    else if (files.length > 0) await step('읽힘');
    else if (saves.length > 0) await step('저장 끝');
    else break;
  }
  if (problems.length === 0 && !left) {
    const results = await Promise.race([Promise.allSettled(work), settle().then(() => null)]);
    if (!results) report('라. 끝나지 않은 일이 있음');
    for (const result of results ?? []) {
      if (result.status === 'rejected') report(`라. 처리되지 않은 예외: ${result.reason}`);
    }
    screen = draw();
    if (screen.button.disabled || screen.editor?.saving || screen.editor?.saveDisabled) {
      report('라. 막힌 채 남음');
    }
  }
  // 떠난 뒤 늦게 끝난 일이 다음 줄에 섞이지 않게 마저 끝낸다.
  harness.unmount();
  for (const { finish } of files) finish();
  for (const { done } of saves) done.reject(new Error('떠남'));
  await settle();
  return problems;
}

it(`무작위 순서 ${SEQUENCES}줄: 쓴 글을 잃지 않고, 파일에 있는 칸만 바뀌고, 막힌 채 남지 않는다`, async () => {
  const problems: string[] = [];
  for (let seed = 1; seed <= SEQUENCES; seed += 1) problems.push(...(await runSequence(seed)));
  expect(problems.slice(0, 5), `모두 ${problems.length}건`).toEqual([]);
});
