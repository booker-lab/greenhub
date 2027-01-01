import { beforeEach, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import { createRandom, deferred, HumanText, settle } from '../../../testing/random-steps';
import { DETAIL_PACKAGE_RETRY } from '../../../lib/detail-package-file';
import type { ProductFormData } from './productForm.types';

// 불러오기·고치기·저장이 어떤 순서로 겹쳐도 지켜야 할 것을 무작위 순서로 본다.
const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  apiJson: vi.fn(),
  upload: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/lib/api', () => ({ apiJson: mocks.apiJson }));
vi.mock('@/lib/features', () => ({ isFeatureOn: (key: string) => key === 'size-info' }));
vi.mock('@/lib/market-price', () => import('../../../lib/market-price'));
vi.mock('@/lib/use-token-ref', () => ({
  useTokenRef: (token: string) => ({ tokenRef: { current: token }, hasToken: Boolean(token) }),
}));
vi.mock('@/hooks/useResettableTimeout', () => ({
  useResettableTimeout: () => ({ schedule: () => {}, clear: () => {} }),
}));
vi.mock('./product-photo-upload', () => ({ createProductPhotoUpload: () => mocks.upload }));

const { useProductForm } = await import('./useProductForm');
const { defaultForm } = await import('./productForm.types');

const SEQUENCES = 1000;
const STEPS = 24;
/** 서버에 저장된 출하 형태. 폼의 처음 값과 다르다. */
const SAVED_STEM = '가지';
const FIELDS = ['pickCriteria', 'colors', 'stemType', 'heightCm', 'bloomCount'] as const;
type Field = (typeof FIELDS)[number];

const shownOf = (form: ProductFormData): Record<string, string> => ({
  name: form.name,
  price: form.price,
  category: form.category,
  varietyId: form.varietyId,
  images: form.images.join(),
  photoByKind: JSON.stringify(form.photoByKind),
  pickCriteria: form.pickCriteria.join(),
  colors: form.selection.colors.join(),
  stemType: form.selection.stemType,
  heightCm: form.extras.heightCm,
  widthCm: form.extras.widthCm,
  potDiameterCm: form.extras.potDiameterCm,
  bloomCount: form.extras.bloomCount,
});

const stored = (name: string): Partial<ProductFormData> => ({
  ...defaultForm(),
  name,
  category: 'orchid',
  price: '39000',
  images: [`${name}-사진`],
  pickCriteria: [`${name} 기준`],
  selection: { ...defaultForm().selection, colors: ['레드'] },
  extras: { ...defaultForm().extras, heightCm: '50', widthCm: '30' },
});
const PRODUCTS = { 리사: stored('리사'), 만천홍: stored('만천홍') };
type Name = keyof typeof PRODUCTS;
const VARIETIES = [
  { id: 'v-none' },
  { id: 'v-리사', name: '리사', category: 'orchid', availableStemTypes: ['외대', '쌍대'] },
  { id: 'v-만천홍', name: '만천홍', category: 'orchid', availableStemTypes: ['쌍대', '가지'] },
];

interface Package {
  name: Name;
  product: Partial<Record<Field, string>>;
  variety: boolean;
}
/** 파일에 있는 칸만 있다. '같음'은 저장된 값과 같은 파일이다. */
const PACKAGES: Package[] = (['리사', '만천홍'] as const).flatMap((name) => [
  {
    name,
    variety: true,
    product: { pickCriteria: '파일 가', colors: '핑크', stemType: '쌍대', heightCm: '61', bloomCount: '14' },
  },
  { name, variety: false, product: { pickCriteria: '파일 나' } },
  { name, variety: true, product: { heightCm: '62', stemType: '3대' } },
  { name, variety: false, product: {} },
  { name, variety: false, product: { pickCriteria: `${name} 기준`, colors: '레드', stemType: '외대', heightCm: '50' } },
]);
const packageText = ({ name, product, variety }: Package) => {
  const { pickCriteria, colors, stemType, heightCm, bloomCount } = product;
  return JSON.stringify({
    format: 'greenlove.detail-package',
    version: 1,
    createdAt: '2027-01-11T15:20:00+09:00',
    product: {
      name,
      ...(pickCriteria ? { pickCriteria: [pickCriteria] } : {}),
      ...(colors ? { colors: [colors] } : {}),
      ...(stemType ? { stemType } : {}),
      size: {
        ...(heightCm ? { heightCm: Number(heightCm) } : {}),
        ...(bloomCount ? { bloomCount: Number(bloomCount) } : {}),
      },
    },
    ...(variety ? { variety: { name, intro: '소개' } } : {}),
    photos: [{ kind: 'whole', base64: '/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAH/2Q==' }],
  });
};

async function runSequence(seed: number): Promise<string[]> {
  const random = createRandom(seed);
  const problems: string[] = [];
  const trail: string[] = [];
  const report = (what: string) => problems.push(`씨앗 ${seed} [${trail.join(' → ')}] ${what}`);

  harness.reset();
  const mode = random.chance(0.35) ? ('create' as const) : ('edit' as const);
  let product: Name = '리사';
  let saved = false;
  const draw = () =>
    harness.render(() =>
      useProductForm({
        mode,
        productId: mode === 'edit' ? product : undefined,
        storeId: 'store-1',
        token: 'token',
        initialData: mode === 'edit' ? PRODUCTS[product] : undefined,
        onSuccess: () => {
          saved = true;
        },
      }),
    );
  type Screen = ReturnType<typeof draw>;

  let count = 0;
  const texts: Array<{ file: Package; finish: () => void }> = [];
  const uploads: Array<ReturnType<typeof deferred<string>>> = [];
  const saves: Array<{ done: ReturnType<typeof deferred<unknown>> }> = [];
  const work: Promise<unknown>[] = [];
  mocks.upload.mockImplementation(() => {
    const upload = deferred<string>();
    uploads.push(upload);
    return upload.promise;
  });
  mocks.apiJson.mockImplementation((path: string, _token: string, options?: { body?: string }) => {
    if (path === '/varieties') return Promise.resolve(VARIETIES);
    if (!options) {
      return Promise.resolve(path.endsWith('/owner') ? { selection: { stemType: SAVED_STEM } } : {});
    }
    const body = JSON.parse(options.body ?? '{}');
    const { form: shownForm, detailFields } = draw();
    const shown = shownOf(shownForm);
    // 수정 화면에서 보이지 않는 칸은 상세페이지 화면의 것이라, 보내지 않거나 저장된 값 그대로 보낸다.
    if (!detailFields.photos && ('images' in body || 'photoByKind' in body)) report('마. 숨은 사진을 보냄');
    if (!detailFields.size && 'size' in body) report('마. 숨은 크기를 보냄');
    if (!detailFields.pickCriteria && 'pickCriteria' in body) report('마. 숨은 고르는 기준을 보냄');
    if (!detailFields.stemType && body.selection.stemType !== SAVED_STEM) report('마. 숨은 출하 형태를 바꿈');
    const sent = {
      name: body.name,
      price: String(body.price),
      colors: body.selection.colors.join(),
      ...(detailFields.photos && { images: body.images?.join() }),
      ...(detailFields.pickCriteria && { pickCriteria: body.pickCriteria?.join() }),
      ...(detailFields.stemType && { stemType: body.selection.stemType }),
      ...(detailFields.size && {
        heightCm: String(body.size?.heightCm ?? ''),
        bloomCount: String(body.size?.bloomCount ?? ''),
      }),
    };
    for (const [key, value] of Object.entries(sent)) {
      if (shown[key].trim() !== value) report(`마. 저장 본문 ${key}: 화면 '${shown[key]}' 본문 '${value}'`);
    }
    const done = deferred<unknown>();
    saves.push({ done });
    return done.promise;
  });

  const human = new HumanText();
  /** 지금 유효한 불러오기의 파일. 무효가 되면 null이다. */
  let live: Package | null = null;
  /** 이 파일에 대해 사람이 '그래도 불러오기'를 누른 상품명 */
  let confirmed: string | null = null;
  const old: Screen[] = [];
  let screen = draw();
  await settle();
  screen = draw();
  let before = shownOf(screen.form);

  /** 사람이 아니라 프로그램이 한 일의 결과를 본다. */
  const check = (asNamed = before.name) => {
    const now = shownOf(screen.form);
    const changed = Object.keys(now).filter((key) => now[key] !== before[key]);
    if (changed.length > 0) {
      if (!live) report(`나. 무효인데 바뀜: ${changed.join()}`);
      else {
        const allowed: string[] = ['images', 'photoByKind', ...Object.keys(live.product)];
        if (live.variety && !before.varietyId) allowed.push('varietyId', 'category');
        if (mode === 'create' && !before.name.trim()) allowed.push('name');
        const extra = changed.filter((key) => !allowed.includes(key));
        if (extra.length > 0) report(`나. 파일에 없는 칸이 바뀜: ${extra.join()}`);
        for (const [key, value] of Object.entries(live.product)) {
          if (now[key] !== value) report(`나. ${key}가 파일의 값이 아님`);
        }
        const target = asNamed.trim() || (mode === 'edit' ? product : '');
        if (target && target !== live.name && confirmed !== target) {
          report(`다. '${target}'에 '${live.name}' 파일이 말없이 들어감`);
        }
        for (const key of Object.keys(live.product)) human.cover(key);
        live = null;
      }
    }
    // 무효가 되지 않은 파일은 읽거나 올리거나 묻는 중이 아니면 이미 채웠어야 한다.
    const { step: working, asking: question, failure } = screen.detailPackage;
    if (live && !working && !question) {
      if (!failure || trail.at(-1) !== '사진 실패') report(`나. '${live.name}' 파일을 채우지 않음`);
      live = null;
    }
    if (screen.detailPackage.failure?.message === DETAIL_PACKAGE_RETRY) report('라. 예기치 못한 예외로 멈춤');
    // 파일로 채운 칸은 수정 화면에서도 보여 확인하고 고칠 수 있어야 한다.
    if (changed.includes('images') && !screen.detailFields.photos) report('마. 채운 사진이 보이지 않음');
    if (changed.includes('pickCriteria') && !screen.detailFields.pickCriteria) {
      report('마. 채운 고르는 기준이 보이지 않음');
    }
    if (changed.includes('stemType') && !screen.detailFields.stemType) {
      report('마. 채운 출하 형태가 보이지 않음');
    }
    if (['heightCm', 'bloomCount'].some((key) => changed.includes(key)) && !screen.detailFields.size) {
      report('마. 채운 크기가 보이지 않음');
    }
    const lost = human.lost(now);
    if (lost.length > 0) {
      report(`가. 쓴 글이 사라짐: ${lost.join()}`);
      human.release();
    }
    // 상품 등록은 저절로 임시저장하므로, 불러오기가 덮어 임시저장에도 없는 글만 본다.
    const atRisk = mode === 'edit' ? human.written.size : human.covered.size;
    if (atRisk > 0 && !saved && !screen.unsaved) {
      report('가. 쓰던 글이 있는데 묻지 않고 떠날 수 있음');
      human.release();
    }
    const { stemType } = screen.form.selection;
    if (changed.includes('stemType') && screen.availableStemTypes?.includes(stemType) === false) {
      report(`마. 출하 형태 ${stemType}가 선택지에 없음`);
    }
    before = now;
  };

  const actions: Record<string, () => void | Promise<void>> = {
    쓰기: () => {
      const field = random.pick(['pickCriteria', 'pickCriteria', 'heightCm', 'bloomCount', 'price'] as const);
      count += 1;
      const text = field === 'pickCriteria' ? `사람 ${count}` : String(100 + count);
      if (field === 'pickCriteria') screen.set('pickCriteria', [text]);
      else if (field === 'price') screen.set('price', text);
      else screen.set('extras', { ...screen.form.extras, [field]: text });
      human.write(field, text);
      before = { ...before, [field]: text };
    },
    이름: () => {
      const name = random.pick(['리사', '만천홍', '장미', '']);
      screen.set('name', name);
      before = { ...before, name };
    },
    품종: () => {
      const variety = random.pick([null, VARIETIES[1], VARIETIES[2]]);
      screen.set('varietyId', variety?.id ?? '');
      screen.setAvailableStemTypes(variety?.availableStemTypes);
      before = { ...before, varietyId: variety?.id ?? '' };
    },
    파일: () => {
      if (screen.detailPackage.busy || screen.detailPackage.asking) return;
      const file = random.pick(PACKAGES);
      const text = deferred<string>();
      texts.push({ file, finish: () => text.resolve(packageText(file)) });
      live = file;
      confirmed = null;
      work.push(screen.detailPackage.pick({ size: 1, text: () => text.promise } as File));
    },
    읽힘: () => random.take(texts)?.finish(),
    올라감: () => {
      count += 1;
      random.take(uploads)?.resolve(`올린 사진 ${count}`);
    },
    '사진 실패': () => random.take(uploads)?.reject(new Error('offline')),
    되돌리기: async () => {
      if (!screen.detailPackage.done || screen.detailPackage.busy) return;
      screen.detailPackage.undo();
      screen = draw();
      const now = shownOf(screen.form);
      const missing = human.undone(now);
      if (missing.length > 0) report(`가. 되돌려도 쓴 글이 안 돌아옴: ${missing.join()}`);
      if (screen.availableStemTypes?.includes(now.stemType) === false) {
        report(`마. 되돌린 출하 형태 ${now.stemType}가 선택지에 없음`);
      }
      before = now;
    },
    저장: () => {
      if (screen.photosUploading || screen.submitting || screen.detailPackage.asking) return;
      work.push(screen.handleSubmit());
      if (saves.length > 0) live = null;
    },
    '저장 끝': async () => {
      const save = random.take(saves);
      if (!save) return;
      if (random.chance(0.5)) {
        save.done.reject(new Error('저장 실패'));
        return;
      }
      save.done.resolve({});
      human.release();
    },
    초기화: () => {
      if (mode !== 'create' || screen.submitting) return;
      screen.handleDraftReset();
      live = null;
      human.release();
      screen = draw();
      before = shownOf(screen.form);
    },
    '다른 상품': () => {
      if (mode !== 'edit' || screen.submitting || screen.detailPackage.asking) return;
      // 저장하지 않은 글이 있으면 묻는다. 그만두기도 한다.
      if (screen.unsaved && random.chance(0.5)) return;
      if (screen.unsaved) human.release();
      product = product === '리사' ? '만천홍' : '리사';
      live = null;
      screen = draw();
      screen = draw();
      before = shownOf(screen.form);
    },
    불러오기로: () => {
      const { asking } = screen.detailPackage;
      if (!asking) return;
      confirmed = asking.productName;
      screen.detailPackage.confirm();
    },
    취소: () => {
      if (!screen.detailPackage.asking) return;
      screen.detailPackage.cancel();
      live = null;
    },
    '지나간 버튼': () => {
      // 이미 답했거나 무효가 된 창과 되돌리기의 버튼을 늦게 부른다.
      const past = random.pick(old);
      if (!past || past.detailPackage.asking === screen.detailPackage.asking) return;
      if (past.detailPackage.asking && !screen.detailPackage.asking) {
        past.detailPackage.confirm();
        past.detailPackage.cancel();
      }
      if (past.detailPackage.done && !screen.detailPackage.done) past.detailPackage.undo();
    },
  };
  /** 지금 화면에서 할 수 있는 일. 기다리는 일이 있으면 그것을 더 자주 고른다. */
  const possible = () => {
    const { asking, busy, done } = screen.detailPackage;
    // 확인 창이 떠 있으면 창의 버튼만 눌린다. 기다리던 일은 그래도 끝난다.
    const names = asking
      ? ['불러오기로', '취소', '지나간 버튼']
      : ['쓰기', '쓰기', '이름', '품종', '저장', '다른 상품', '초기화', '지나간 버튼'];
    if (!asking && !busy) names.push('파일', '파일', '파일', '파일');
    if (!asking && done) names.push('되돌리기', '되돌리기');
    if (texts.length > 0) names.push('읽힘', '읽힘', '읽힘', '읽힘');
    if (uploads.length > 0) names.push('올라감', '올라감', '올라감', '올라감', '사진 실패');
    if (saves.length > 0) names.push('저장 끝', '저장 끝');
    return names;
  };

  const step = async (name: string) => {
    trail.push(name);
    // 그리기 전에는 눌릴 수 없으므로 늘 지금 화면의 버튼을 누른다.
    await actions[name]();
    await settle();
    old.push(screen);
    screen = draw();
    check();
  };
  for (let index = 0; index < STEPS && !saved && problems.length === 0; index += 1) {
    await step(random.pick(possible()));
  }
  for (let index = 0; index < 20 && problems.length === 0; index += 1) {
    if (screen.detailPackage.asking) await step('취소');
    else if (texts.length > 0) await step('읽힘');
    else if (uploads.length > 0) await step('올라감');
    else if (saves.length > 0) await step('저장 끝');
    else break;
  }
  if (problems.length === 0) {
    const results = await Promise.race([Promise.allSettled(work), settle().then(() => null)]);
    if (!results) report('라. 끝나지 않은 일이 있음');
    for (const result of results ?? []) {
      if (result.status === 'rejected') report(`라. 처리되지 않은 예외: ${result.reason}`);
    }
    screen = draw();
    if (screen.photosUploading || screen.submitting || screen.detailPackage.busy) report('라. 막힌 채 남음');
  }
  return problems;
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});

it(`무작위 순서 ${SEQUENCES}줄: 쓴 글을 잃지 않고, 파일에 있는 칸만 바뀌고, 막힌 채 남지 않는다`, async () => {
  const problems: string[] = [];
  for (let seed = 1; seed <= SEQUENCES; seed += 1) problems.push(...(await runSequence(seed)));
  expect(problems.slice(0, 5), `모두 ${problems.length}건`).toEqual([]);
});
