import { readFileSync } from 'node:fs';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// DOM 없이 컴포넌트가 돌려준 요소 트리에서 파일 칸을 찾아 사진을 고른다(ImageUpload.photoKind 테스트와 같은 방식).
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => [initial, vi.fn()],
  useRef: (current: unknown) => ({ current }),
}));
vi.mock('@/app/providers', () => ({ useFirebaseReady: () => true }));
const upload = vi.hoisted(() => vi.fn());
vi.mock('./product-photo-upload', () => ({ createProductPhotoUpload: () => upload }));

const { default: ImageUpload } = await import('./ImageUpload');

type Props = {
  children?: ReactNode;
  type?: string;
  disabled?: boolean;
  onChange?: (event: { target: { files: File[]; value: string } }) => void;
};

function collect(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(collect);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...collect(element.props.children)];
}

const photo = (name: string, size: number) => ({ name, size, type: 'image/jpeg' }) as File;
const MB = 1024 * 1024;

function pick(files: File[]) {
  const onChange = vi.fn();
  const onUploadingChange = vi.fn();
  const elements = collect(
    ImageUpload({
      storeId: 'store-1',
      images: ['old'],
      onChange,
      photoByKind: {},
      onPhotoByKindChange: vi.fn(),
      uploading: false,
      onUploadingChange,
    }),
  );
  const input = elements.find((el) => el.type === 'input' && el.props.type === 'file');
  input?.props.onChange?.({ target: { files, value: '' } });
  return { onChange, onUploadingChange };
}

describe('사진 올리는 동안', () => {
  beforeEach(() => {
    upload.mockReset();
  });

  it('다 올라갈 때까지 올리는 중으로 알리고, 실패해도 끝나면 푼다', async () => {
    let finish: (url: string) => void = () => {};
    upload.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    upload.mockRejectedValueOnce(new Error('storage/unknown'));
    const { onChange, onUploadingChange } = pick([photo('a.jpg', MB), photo('b.jpg', MB)]);
    expect(onUploadingChange.mock.calls).toEqual([[true]]);
    expect(onChange).not.toHaveBeenCalled();

    finish('new-a');
    await vi.waitFor(() => expect(onUploadingChange).toHaveBeenLastCalledWith(false));
    expect(onChange).toHaveBeenCalledWith(['old', 'new-a']);
  });

  it('5MB가 넘는 휴대폰 사진을 받고, 못 받는 사진만 뺀다', async () => {
    upload.mockImplementation(async (file: File) => `url:${file.name}`);
    const { onChange, onUploadingChange } = pick([
      photo('8mb.jpg', 8 * MB),
      photo('40mb.jpg', 40 * MB),
      photo('20mb.jpg', 20 * MB),
    ]);
    await vi.waitFor(() => expect(onUploadingChange).toHaveBeenLastCalledWith(false));
    expect(onChange).toHaveBeenCalledWith(['old', 'url:8mb.jpg', 'url:20mb.jpg']);
  });
});

// 폼은 '@/' alias와 여러 훅을 써서 직접 그리지 않고 배선만 고정한다.
describe('사진이 올라가는 동안 저장 막기', () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

  it('저장 버튼을 잠그고 "사진 올리는 중"을 보인다', () => {
    const form = read('./ProductForm.tsx');
    expect(form).toContain('disabled={f.submitting || f.photosUploading}');
    expect(form).toContain("'사진 올리는 중'");
    expect(read('./useProductForm.ts')).toMatch(
      /async function handleSubmit\(\) \{\s+if \(photosUploading\) return;/,
    );
  });
});
