'use client';

import { apiPathSegment, type Product } from '@greenhub/shared';
import { useCallback, useState } from 'react';
import { apiJson } from '@/lib/api';
import type { ImportForm } from '../../_components/detailPackageImport';
import {
  type DetailPageForm,
  detailFormFromProduct,
  detailPageBody,
  isDetailFormDirty,
} from '../../_components/detailPageForm';
import type { ProductPhotos } from '../../_components/photoSlots';
import { useDetailPackageImport } from '../../_components/useDetailPackageImport';
import { ownerProductPath } from '../useOwnerProduct';

type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string };

/** 파일 불러오기가 읽는 모양. 이름·카테고리·색상은 이 화면이 고치지 않아 저장된 값을 견주는 데만 쓴다. */
function toImportForm(form: DetailPageForm, product: Partial<Product>): ImportForm {
  return {
    images: form.images,
    photoByKind: form.photoByKind,
    pickCriteria: form.pickCriteria,
    varietyId: form.varietyId,
    name: product.name ?? '',
    category: product.category ?? '',
    selection: {
      colors: product.selection?.colors ?? product.colors ?? [],
      stemType: form.stemType,
    },
    extras: form.size,
  };
}

const fromImportForm = (next: ImportForm): DetailPageForm => ({
  images: next.images,
  photoByKind: next.photoByKind,
  pickCriteria: next.pickCriteria,
  varietyId: next.varietyId,
  stemType: next.selection.stemType,
  size: next.extras,
});

const noStemTypes = () => {};

/** 상세페이지 채우기 화면의 값·저장·파일 불러오기. */
export function useDetailPageForm({
  storeId,
  productId,
  token,
  product,
}: {
  storeId: string;
  productId: string;
  token: string;
  product: Partial<Product>;
}) {
  const [saved, setSaved] = useState(() => detailFormFromProduct(product));
  const [form, setForm] = useState(saved);
  const [uploading, setUploading] = useState(false);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const saving = save.kind === 'saving';

  // 저장하는 동안 고쳐도 저장 중인 것은 그대로다. 고친 내용은 저장하지 않은 것으로 남는다.
  const edit = useCallback((update: (current: DetailPageForm) => DetailPageForm) => {
    setForm(update);
    setSave((current) => (current.kind === 'saving' ? current : { kind: 'idle' }));
  }, []);
  const change = useCallback(
    (next: Partial<DetailPageForm>) => edit((current) => ({ ...current, ...next })),
    [edit],
  );
  const changePhotos = useCallback(
    (update: (current: ProductPhotos) => ProductPhotos) =>
      edit((current) => ({ ...current, ...update(current) })),
    [edit],
  );

  const detailPackage = useDetailPackageImport<ImportForm>({
    mode: 'edit',
    productId,
    storeId,
    token,
    form: toImportForm(form, product),
    setForm: (update) =>
      edit((current) => fromImportForm(update(toImportForm(current, product)))),
    // 이 화면은 출하 형태를 늘 모두 보인다.
    availableStemTypes: undefined,
    setAvailableStemTypes: noStemTypes,
    busy: saving || uploading,
    setPhotosUploading: setUploading,
    isSizeShown: () => true,
    colorsShown: false,
  });

  const dirty = isDetailFormDirty(form, saved);

  async function submit() {
    if (saving || uploading) return;
    detailPackage.stop();
    setSave({ kind: 'saving' });
    const submitted = form;
    try {
      const latest = await apiJson<Partial<Product>>(ownerProductPath(storeId, productId), token);
      const result = detailPageBody(submitted, saved, latest);
      if (!result.ok) {
        setSave({ kind: 'error', message: result.error });
        return;
      }
      await apiJson(
        `/stores/${apiPathSegment(storeId)}/products/${apiPathSegment(productId)}`,
        token,
        { method: 'PATCH', body: JSON.stringify(result.body) },
      );
      setSaved(submitted);
      detailPackage.clear();
      setSave({ kind: 'saved' });
    } catch (error) {
      setSave({
        kind: 'error',
        message:
          error instanceof Error && error.name === 'ApiError'
            ? error.message
            : '저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.',
      });
    }
  }

  return {
    form,
    change,
    changePhotos,
    uploading,
    setUploading,
    save,
    saving,
    dirty,
    /** 나가면 사라질 것이 있는지. 불러오기가 덮어 되돌리기로만 살릴 수 있는 글도 센다. */
    unsaved: dirty || uploading || detailPackage.holdsUnsaved(toImportForm(saved, product)),
    detailPackage,
    submit,
  };
}
