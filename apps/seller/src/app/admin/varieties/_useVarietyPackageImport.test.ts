import type { Variety } from '@greenhub/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import {
  createVarietyDogamForm,
  hasVarietyDogamEdits,
  type VarietyDogamForm,
  type VarietyDogamUndo,
} from './_lib';

const mocks = vi.hoisted(() => ({ react: {} as Record<string, unknown> }));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));

const { useVarietyPackageImport } = await import('./_useVarietyPackageImport');

const LISA = {
  id: 'v-lisa',
  name: '리사',
  intro: '저장된 소개',
  careGuide: { watering: '저장된 물', light: '저장된 빛' },
  occasions: ['parents'],
} as Variety;
const ROSE = { id: 'v-rose', name: 'Rose' } as Variety;

const PACKAGE = {
  format: 'greenlove.detail-package',
  version: 1,
  createdAt: '2027-01-11T15:20:00+09:00',
  variety: {
    name: '리사',
    intro: '점무늬 호접란이에요.',
    careGuide: { watering: '일주일에 한 번', temperature: '16도 이상' },
    occasions: ['housewarming', 'interior'],
  },
  photos: [{ kind: 'whole', base64: '/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAH/2Q==' }],
};
const withVariety = (variety: Record<string, unknown>) => ({ ...PACKAGE, variety });

// 화면(_client.tsx)이 소유한 상태를 같은 모양으로 둔다.
let screen: { selected: string | null; form: VarietyDogamForm | null; saved: VarietyDogamForm | null };
let varieties: Variety[];
let undo: VarietyDogamUndo | null;
/** 나가기 확인 창에서 기다리는 일 */
let pending: (() => void) | null;
const unsaved = () => hasVarietyDogamEdits(screen.form, screen.saved);
const openVariety = (variety: Variety) => {
  const form = createVarietyDogamForm(variety);
  screen = { selected: variety.id, form, saved: form };
};
const draw = () =>
  harness.render(() =>
    useVarietyPackageImport({
      varieties,
      selectedId: screen.selected,
      form: screen.form,
      busy: false,
      asking: pending !== null,
      leave: (action) => {
        if (unsaved()) pending = action;
        else action();
      },
      openVariety,
      undo,
      setUndo: (next) => {
        undo = next;
      },
      setForm: (next) => {
        screen.form = typeof next === 'function' ? next(screen.form) : next;
      },
    }),
  );
const pick = async (value: unknown) => {
  const text = JSON.stringify(value);
  await draw().pick({ size: text.length, text: async () => text } as File);
  return draw();
};

describe('품종 도감의 상세페이지 파일 불러오기', () => {
  beforeEach(() => {
    harness.reset();
    varieties = [ROSE, LISA];
    undo = null;
    screen = { selected: null, form: null, saved: null };
    pending = null;
  });

  it('이름이 같은 품종을 스스로 골라 채우고, 파일에 없는 칸은 저장된 값 그대로다', async () => {
    const { done, failure } = await pick(PACKAGE);
    expect(failure).toBeNull();
    expect(screen.selected).toBe('v-lisa');
    expect(screen.form).toEqual({
      intro: '점무늬 호접란이에요.',
      careGuide: { watering: '일주일에 한 번', light: '저장된 빛', temperature: '16도 이상' },
      occasions: ['interior', 'housewarming'],
    });
    expect(unsaved()).toBe(true);
    expect(done).toEqual({
      title: '리사(1월 11일 15:20에 만든 파일)',
      filled: ['품종 소개', '물 주기', '온도', '이럴 때 좋아요'],
      note: null,
    });
  });

  it('이름은 앞뒤 공백과 대소문자를 보지 않는다', async () => {
    await pick(withVariety({ name: ' rose ', intro: '장미예요.' }));
    expect(screen).toMatchObject({ selected: 'v-rose', form: { intro: '장미예요.' } });
  });

  it('목록에 없거나 이름이 같은 품종이 둘이면 아무것도 바꾸지 않는다', async () => {
    openVariety(ROSE);
    const before = screen;
    const unknown = await pick(withVariety({ name: '만천홍', intro: '소개' }));
    expect(unknown.failure).toBe("품종 목록에 '만천홍' 품종이 없어요.");
    varieties = [LISA, { ...LISA, id: 'v-lisa-2' }];
    const twice = await pick(PACKAGE);
    expect(twice.failure).toBe("품종 목록에 '리사' 품종이 둘 이상이라 고르지 못했어요.");
    expect(twice.done).toBeNull();
    expect(screen).toBe(before);
  });

  it('품종 이름이나 넣을 글이 없거나 파일이 틀리면 이유를 말한다', async () => {
    expect((await pick(withVariety({ intro: '소개' }))).failure).toBe('파일에 품종 이름이 없어요.');
    expect((await pick(withVariety({ name: '리사' }))).failure).toBe(
      '파일에 품종 도감에 넣을 글이 없어요.',
    );
    expect((await pick({})).failure).toBe('상세페이지 파일이 아니에요.');
    expect(screen.selected).toBeNull();
  });

  it('쓰던 글이 있으면 먼저 묻고, 나가기를 눌러야 채운다', async () => {
    openVariety(ROSE);
    screen.form = { ...createVarietyDogamForm(ROSE), intro: '쓰던 글' };
    expect((await pick(PACKAGE)).done).toBeNull();
    expect(screen).toMatchObject({ selected: 'v-rose', form: { intro: '쓰던 글' } });
    pending?.();
    expect(draw().done).not.toBeNull();
    expect(screen).toMatchObject({ selected: 'v-lisa', form: { intro: '점무늬 호접란이에요.' } });
  });

  it('이미 고른 품종이면 파일에 없는 칸은 지금 화면의 글 그대로 두고, 되돌리면 그 글로 돌아간다', async () => {
    openVariety(LISA);
    screen.form = { ...createVarietyDogamForm(LISA), intro: '쓰던 소개', careGuide: { watering: '저장된 물', light: '쓰던 빛', temperature: '' } };
    expect((await pick(PACKAGE)).done).not.toBeNull();
    // 되돌리기가 쓰던 글을 되살리므로 나가기 확인을 묻지 않는다.
    expect(pending).toBeNull();
    expect(screen.form).toMatchObject({ intro: '점무늬 호접란이에요.', careGuide: { light: '쓰던 빛' } });
    draw().undo();
    expect(screen.form).toMatchObject({ intro: '쓰던 소개', careGuide: { light: '쓰던 빛', temperature: '' } });
  });

  it('읽는 중에 무효가 되면(저장·품종 바꾸기·화면 떠나기) 늦게 끝나도 바꾸지 않는다', async () => {
    for (const stop of [() => draw().cancel(), () => draw().clear(), () => harness.unmount()]) {
      harness.reset();
      screen = { selected: null, form: null, saved: null };
      let finish: (text: string) => void = () => {};
      const text = new Promise<string>((resolve) => {
        finish = resolve;
      });
      const picking = draw().pick({ size: 1, text: () => text } as File);
      expect(draw().reading).toBe(true);
      stop();
      expect(draw().reading).toBe(false);
      finish(JSON.stringify(PACKAGE));
      await picking;
      expect(draw()).toMatchObject({ done: null, failure: null });
      expect(screen.selected).toBeNull();
    }
  });

  it('나가기 확인을 기다리는 사이 무효가 되면 나가기를 눌러도 채우지 않는다', async () => {
    openVariety(ROSE);
    screen.form = { ...createVarietyDogamForm(ROSE), intro: '쓰던 글' };
    await pick(PACKAGE);
    draw().cancel();
    pending?.();
    expect(screen).toMatchObject({ selected: 'v-rose', form: { intro: '쓰던 글' } });
  });

  it('되돌리면 파일이 바꾼 칸만 저장된 값으로 돌아간다', async () => {
    await pick(PACKAGE);
    if (screen.form) screen.form = { ...screen.form, careGuide: { ...screen.form.careGuide, light: '새로 쓴 빛' } };
    draw().undo();
    expect(screen.form).toEqual({
      intro: '저장된 소개',
      careGuide: { watering: '저장된 물', light: '새로 쓴 빛', temperature: '' },
      occasions: ['parents'],
    });
    expect(draw()).toMatchObject({ done: null, undone: true });
  });

  it('모르는 칸은 넣지 않고 이름을 알린다', async () => {
    const { done } = await pick(withVariety({ ...PACKAGE.variety, origin: '국내' }));
    expect(done?.note).toBe('셀러앱이 모르는 내용이라 넣지 않았어요: variety.origin');
  });
});
