import type { Variety } from '@greenhub/shared';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHookHarness } from '../../../testing/hook-harness';
import type { VarietyDogamForm } from './_lib';

// 파일 불러오기와 저장이 겹치는 순서를 보려고 화면을 통째로 돌린다(DOM 없이 요소 트리를 훑는다).
const mocks = vi.hoisted(() => ({
  react: {} as Record<string, unknown>,
  list: { items: [] as unknown[], reload: async () => {} },
  apiJson: vi.fn(),
  push: vi.fn(),
  notify: vi.fn(),
}));
const harness = createHookHarness();
Object.assign(mocks.react, harness.react);
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  ...mocks.react,
}));
vi.mock('@/components/AppToaster', () => ({ notify: mocks.notify }));
vi.mock('@/components/DetailPackageFileButton', () => ({ DetailPackageFileButton: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
// 나가기 확인은 진짜를 쓴다. 창이 할 일이 바뀌는지가 이 시험의 대상이다.
vi.mock('@/components/useLeaveGuard', () => import('../../../components/useLeaveGuard'));
vi.mock('@/hooks/useAdmin', () => ({
  useAdminList: () => ({ ...mocks.list, loading: false, error: null, token: 'token' }),
}));
vi.mock('@/lib/api', () => ({ ApiError: class extends Error {}, apiJson: mocks.apiJson }));
vi.mock('@/lib/detail-package-file', () => import('../../../lib/detail-package-file'));

const { default: AdminVarietiesClient } = await import('./_client');
const { VarietyEditor } = await import('./_components/VarietyEditor');
const { VarietiesTable } = await import('./_components/VarietiesTable');
const { ConfirmModal } = await import('../../../components/ConfirmModal');
const { VarietyPackageNotice } = await import('./_components/VarietyPackageNotice');
const { DetailPackageFileButton } = await import('@/components/DetailPackageFileButton');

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
/** 화면을 그리고 그 안의 부품이 받은 값을 돌려준다. */
const part = <T,>(type: unknown) => {
  const element = collect(harness.render(() => AdminVarietiesClient())).find((el) => el.type === type);
  return element?.props as T;
};
const editor = () =>
  part<{
    form: VarietyDogamForm;
    saveDisabled: boolean;
    onIntroChange: (v: string) => void;
    onCareChange: (field: string, v: string) => void;
    onSave: () => Promise<void>;
  }>(VarietyEditor);
const select = (variety: Variety) =>
  part<{ onSelect: (variety: Variety) => void }>(VarietiesTable).onSelect(variety);
const dialog = () =>
  part<{ opened: boolean; onConfirm: () => void; onClose: () => void }>(ConfirmModal);
/** 화면에 보이는 불러오기 실패 안내 */
const alertText = () => {
  const alert = collect(harness.render(() => AdminVarietiesClient())).find((el) => el.props.role === 'alert');
  return textOf(alert?.props.children);
};
const STOPPED = '다른 것을 고르는 동안 불러오기를 멈췄어요. 파일을 다시 골라 주세요.';
/** 내용을 읽는 중에 멈춘 불러오기 */
const pickReading = () => {
  let resolve: (text: string) => void = () => {};
  const text = new Promise<string>((done) => {
    resolve = done;
  });
  const picking = button().onPick(file(() => text));
  return async () => {
    editor();
    resolve(PACKAGE);
    await picking;
  };
};
let clickListener: ((event: unknown) => void) | undefined;
const notice = () =>
  part<{ done: unknown; onUndo: () => void }>(VarietyPackageNotice);
const packageOf = (variety: Record<string, unknown>) =>
  file(async () => JSON.stringify({ ...JSON.parse(PACKAGE), variety: { name: '리사', ...variety } }));
const button = () =>
  part<{ onPick: (file: File) => Promise<void>; disabled: boolean }>(DetailPackageFileButton);

const LISA = { id: 'v-lisa', name: '리사', intro: '옛 소개', careGuide: { light: '옛 빛' } } as Variety;
const ROSE = { id: 'v-rose', name: '장미' } as Variety;
const PACKAGE = JSON.stringify({
  format: 'greenlove.detail-package',
  version: 1,
  createdAt: '2027-01-11T15:20:00+09:00',
  variety: { name: '리사', intro: '파일 소개' },
  photos: [{ kind: 'whole', base64: '/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAH/2Q==' }],
});
const file = (text: () => Promise<string>) => ({ size: 1, text }) as File;

describe('품종 도감의 파일 불러오기와 저장이 겹칠 때', () => {
  beforeEach(() => {
    harness.reset();
    // 저장은 됐지만 목록을 다시 읽지 못한 때처럼 목록은 옛 값 그대로다.
    mocks.list = { items: [ROSE, LISA], reload: async () => {} };
    mocks.apiJson.mockReset().mockImplementation(async (_path, _token, options) => ({
      ...LISA,
      ...JSON.parse(options.body),
    }));
    mocks.push.mockReset();
    clickListener = undefined;
    vi.stubGlobal('window', {
      innerHeight: 800,
      location: { href: 'https://seller.test/admin/varieties' },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      addEventListener: (_type: string, listener: (event: unknown) => void) => {
        clickListener = listener;
      },
      removeEventListener: () => {},
    });
  });

  it('파일을 읽는 동안에는 저장 버튼을 막고, 그래도 저장이 끝나면 저장 전 글로 돌아가지 않는다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    let finish: (text: string) => void = () => {};
    const text = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const { onSave } = editor();
    const picking = button().onPick(file(() => text));
    expect(editor().saveDisabled).toBe(true);
    await onSave();
    editor();
    finish(PACKAGE);
    await picking;
    expect(editor().form).toMatchObject({ intro: '옛 소개', careGuide: { light: '새 빛' } });
  });

  it('목록을 다시 읽지 못했어도 파일에 없는 칸은 방금 저장한 값이다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    await editor().onSave();
    await button().onPick(file(async () => PACKAGE));
    expect(editor().form).toMatchObject({ intro: '파일 소개', careGuide: { light: '새 빛' } });
    // 다른 품종에 갔다가 파일로 돌아와도 같다.
    select(ROSE);
    dialog().onConfirm();
    expect(editor().form.intro).toBe('');
    await button().onPick(file(async () => PACKAGE));
    expect(editor().form).toMatchObject({ intro: '파일 소개', careGuide: { light: '새 빛' } });
  });

  it('이어서 불러온 뒤 되돌리면 맨 처음 불러오기 앞의 글이 모두 돌아온다', async () => {
    select(LISA);
    editor().onIntroChange('직접 쓴 소개');
    await button().onPick(packageOf({ intro: '첫 파일 소개' }));
    await button().onPick(packageOf({ careGuide: { watering: '둘째 파일 물' } }));
    expect(editor().form).toMatchObject({ intro: '첫 파일 소개', careGuide: { watering: '둘째 파일 물' } });
    notice().onUndo();
    expect(editor().form).toMatchObject({
      intro: '직접 쓴 소개',
      careGuide: { watering: '', light: '옛 빛' },
    });
  });

  it('파일이 쓰던 글을 저장된 값과 같은 글로 바꿨으면 떠나기 전에 묻는다', async () => {
    select(LISA);
    editor().onIntroChange('직접 쓴 소개');
    await button().onPick(packageOf({ intro: '옛 소개' }));
    select(ROSE);
    expect(dialog().opened).toBe(true);
    dialog().onClose();
    notice().onUndo();
    expect(editor().form.intro).toBe('직접 쓴 소개');
  });

  it('다른 품종의 되돌리기가 섞이지 않는다', async () => {
    select(ROSE);
    await button().onPick(packageOf({ name: '장미', intro: '장미 파일' }));
    await button().onPick(packageOf({ careGuide: { watering: '리사 물' } }));
    dialog().onConfirm();
    notice().onUndo();
    expect(editor().form).toMatchObject({ intro: '옛 소개', careGuide: { watering: '', light: '옛 빛' } });
  });

  it('이름이 없는 품종이 목록에 섞여 있어도 채우고, 예기치 못한 일은 안내로 끝난다', async () => {
    mocks.list.items = [{ id: 'v-x' }, ROSE, LISA];
    await button().onPick(file(async () => PACKAGE));
    expect(editor().form.intro).toBe('파일 소개');
    const broken = {
      id: 'v-broken',
      get name(): string {
        throw new Error('예기치 못한 일');
      },
    };
    mocks.list.items = [broken, ROSE, LISA];
    await button().onPick(packageOf({ intro: '둘째 소개' }));
    expect(alertText()).toContain('잠시 뒤 다시 시도해 주세요.');
    expect(button().disabled).toBe(false);
    expect(editor().form.intro).toBe('파일 소개');
  });

  it('저장하는 동안 쓴 글은 늦게 온 저장 결과가 지우지 않는다', async () => {
    select(LISA);
    editor().onIntroChange('저장할 소개');
    const saving = editor().onSave();
    editor().onCareChange('light', '저장하는 동안 쓴 빛');
    editor();
    await saving;
    expect(editor().form).toMatchObject({ intro: '저장할 소개', careGuide: { light: '저장하는 동안 쓴 빛' } });
    select(ROSE);
    expect(dialog().opened).toBe(true);
  });

  it('저장하는 동안 다른 품종에 다녀와 고친 칸만 남고, 나머지는 저장된 값이 된다', async () => {
    let finish: (saved: unknown) => void = () => {};
    mocks.apiJson.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    select(LISA);
    editor().onIntroChange('저장할 소개');
    const saving = editor().onSave();
    select(ROSE);
    dialog().onConfirm();
    select(LISA);
    editor().onCareChange('light', '다녀와서 쓴 빛');
    editor();
    finish({ ...LISA, intro: '저장할 소개' });
    await saving;
    expect(editor().form).toMatchObject({ intro: '저장할 소개', careGuide: { light: '다녀와서 쓴 빛' } });
  });

  it('확인 창이 떠 있는 사이 저장이 끝나면, 나가기로 연 품종은 방금 저장된 글이다', async () => {
    let finish: (saved: unknown) => void = () => {};
    mocks.apiJson.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    select(LISA);
    editor().onIntroChange('저장할 소개');
    const saving = editor().onSave();
    select(ROSE);
    dialog().onConfirm();
    editor().onIntroChange('쓰던 장미 글');
    select(LISA);
    const { onConfirm } = dialog();
    finish({ ...LISA, intro: '저장할 소개' });
    await saving;
    editor();
    onConfirm();
    expect(editor().form.intro).toBe('저장할 소개');
  });

  it('저장하는 동안 더 쓴 글이 남았을 때만 저장 안내에 덧붙인다', async () => {
    const message = () => mocks.notify.mock.calls.at(-1)?.[0].message;
    select(LISA);
    editor().onIntroChange('저장할 소개 ');
    await editor().onSave();
    expect(message()).toBe('리사 도감을 저장했습니다.');
    const saving = editor().onSave();
    editor().onCareChange('light', '저장하는 동안 쓴 빛');
    editor();
    await saving;
    expect(message()).toBe(
      '리사 도감을 저장했습니다. 저장하는 동안 더 쓴 글은 아직 저장되지 않았어요.',
    );
  });

  it('읽는 중에 다른 품종을 누르면 불러오기를 멈추고, 나가기를 누르면 그 품종으로 간다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    const finish = pickReading();
    select(ROSE);
    expect(dialog().opened).toBe(true);
    expect(alertText()).toContain(STOPPED);
    await finish();
    expect(editor().form).toMatchObject({ intro: '옛 소개', careGuide: { light: '새 빛' } });
    dialog().onConfirm();
    expect(part<{ selectedId: string }>(VarietiesTable).selectedId).toBe('v-rose');
    expect(editor().form.intro).toBe('');
    expect(alertText()).toContain(STOPPED);
  });

  it('쓰던 글이 없을 때 다른 품종을 눌러도 읽던 파일이 그 품종을 되돌려 놓지 않는다', async () => {
    select(LISA);
    const finish = pickReading();
    select(ROSE);
    await finish();
    expect(part<{ selectedId: string }>(VarietiesTable).selectedId).toBe('v-rose');
    expect(alertText()).toContain(STOPPED);
    // 읽는 중이 아니면 알리지 않는다.
    select(LISA);
    expect(alertText()).toBe('');
  });

  it('읽는 중에 다른 화면으로 가는 창이 떠 있으면 창의 할 일을 바꾸지 않고 불러오기를 버린다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    const finish = pickReading();
    clickListener?.({
      button: 0,
      target: { closest: () => ({ href: 'https://seller.test/admin/orders', target: '' }) },
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    expect(dialog().opened).toBe(true);
    await finish();
    expect(alertText()).toContain(STOPPED);
    expect(editor().form).toMatchObject({ intro: '옛 소개', careGuide: { light: '새 빛' } });
    dialog().onConfirm();
    expect(mocks.push).toHaveBeenCalledWith('/admin/orders');
    expect(editor().form.intro).toBe('옛 소개');
  });

  it('이미 고른 품종에는 묻지 않고 채우고, 다른 품종으로 옮겨 갈 때만 묻는다', async () => {
    select(LISA);
    editor().onCareChange('light', '새 빛');
    await button().onPick(file(async () => PACKAGE));
    expect(dialog().opened).toBe(false);
    expect(editor().form).toMatchObject({ intro: '파일 소개', careGuide: { light: '새 빛' } });
    select(ROSE);
    dialog().onConfirm();
    editor().onIntroChange('쓰던 장미 글');
    await button().onPick(file(async () => PACKAGE));
    expect(dialog().opened).toBe(true);
    expect(editor().form.intro).toBe('쓰던 장미 글');
    dialog().onConfirm();
    expect(editor().form.intro).toBe('파일 소개');
  });
});
