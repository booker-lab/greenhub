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
const { DetailPackageFileButton } = await import('@/components/DetailPackageFileButton');

type Props = Record<string, unknown> & { children?: ReactNode; action?: ReactNode };
function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.action), ...collect(element.props.children)];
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
  return [alert?.props.children].flat().join('');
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
