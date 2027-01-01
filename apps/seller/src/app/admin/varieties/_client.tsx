'use client';

import type { Variety } from '@greenhub/shared';
import { useEffect, useRef, useState } from 'react';
import { notify } from '@/components/AppToaster';
import { DetailPackageFileButton } from '@/components/DetailPackageFileButton';
import { useLeaveGuard } from '@/components/useLeaveGuard';
import { useAdminList } from '@/hooks/useAdmin';
import { ApiError, apiJson } from '@/lib/api';
import { DETAIL_PACKAGE_FAILED_TITLE, DETAIL_PACKAGE_UNCHANGED } from '@/lib/detail-package-file';
import { AdminPageHeader } from '../_components/adminList';
import { VarietiesTable } from './_components/VarietiesTable';
import { VarietyEditor } from './_components/VarietyEditor';
import { VarietyPackageNotice } from './_components/VarietyPackageNotice';
import {
  createVarietyDogamForm,
  describeVarietyDogamValidationError,
  hasUnsavedVarietyDogam,
  hasVarietyDogamEdits,
  toggleVarietyOccasion,
  validateVarietyDogam,
  withSavedVarietyDogam,
  type VarietyDogamForm,
  type VarietyDogamUndo,
} from './_lib';
import { useVarietyPackageImport } from './_useVarietyPackageImport';

export default function AdminVarietiesClient() {
  const {
    items: listed,
    loading,
    error,
    reload,
    token,
  } = useAdminList<Variety>(
    () => '/varieties',
    (data) => (Array.isArray(data) ? (data as Variety[]) : []),
    '품종 목록',
  );
  // 저장한 뒤 목록을 다시 읽기 전이거나 다시 읽지 못했으면, 목록 대신 방금 저장된 값을 쓴다.
  const [lastSaved, setLastSaved] = useState<{ list: Variety[]; items: Variety[] } | null>(null);
  const listedRef = useRef(listed);
  listedRef.current = listed;
  const savedItems = lastSaved?.list === listed ? lastSaved.items : [];
  const varieties = listed.map((item) => savedItems.find(({ id }) => id === item.id) ?? item);
  const varietiesRef = useRef(varieties);
  varietiesRef.current = varieties;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<VarietyDogamForm | null>(null);
  // 저장된 내용. 쓰던 글이 남았는지 비교한다.
  const [savedForm, setSavedForm] = useState<VarietyDogamForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const selected = selectedId ? (varieties.find((v) => v.id === selectedId) ?? null) : null;

  // 저장하는 사이 다른 품종을 골랐는지 본다(늦게 온 저장 결과를 새 품종의 칸에 채우지 않게).
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const savedFormRef = useRef(savedForm);
  savedFormRef.current = savedForm;
  const formRef = useRef(form);
  formRef.current = form;
  /** 편집 칸을 새로 연 횟수 */
  const openedRef = useRef(0);

  // 휴대폰에서는 편집 칸이 긴 목록 아래에 있고 PC에서도 목록을 내리면 화면 밖이라, 고른 품종의 칸으로 옮겨 보인다.
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const editor = editorRef.current;
    if (!selectedId || !editor) return;
    const { top } = editor.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight / 2) editor.scrollIntoView({ block: 'start' });
  }, [selectedId]);

  // 불러오기가 덮은 글의 되돌릴 값
  const [undo, setUndo] = useState<VarietyDogamUndo | null>(null);
  const guard = useLeaveGuard(hasUnsavedVarietyDogam(form, savedForm, undo));

  const fillForm = (variety: Variety) => {
    const next = createVarietyDogamForm(variety);
    setForm(next);
    setSavedForm(next);
    openedRef.current += 1;
  };

  const detailPackage = useVarietyPackageImport({
    varieties,
    selectedId,
    form,
    busy: saving,
    asking: guard.asking,
    leave: guard.leave,
    openVariety: (variety) => {
      setSelectedId(variety.id);
      fillForm(variety);
      setSaveError(null);
    },
    setForm,
    undo,
    setUndo,
  });
  // 이미 고른 품종에 채우면 위의 이동이 일어나지 않으므로, 채운 칸이 보이게 옮긴다.
  useEffect(() => {
    if (detailPackage.done) editorRef.current?.scrollIntoView({ block: 'start' });
  }, [detailPackage.done]);

  const handleSelect = (variety: Variety) => {
    if (variety.id === selectedId) return;
    // 확인 창이 뜨기 전에 멈춰야 읽기를 마친 파일이 창의 할 일을 바꾸지 않는다.
    const stopped = detailPackage.stop();
    guard.leave(() => {
      setSelectedId(variety.id);
      // 확인 창이 떠 있는 사이 저장이 끝났을 수 있어, 누른 때가 아니라 지금의 저장된 값으로 연다.
      fillForm(varietiesRef.current.find(({ id }) => id === variety.id) ?? variety);
      setSaveError(null);
      detailPackage.clear(stopped);
    });
  };

  const handleSave = async () => {
    if (!selected || !form) return;
    const validated = validateVarietyDogam(form);
    if (!validated.ok) {
      notify({
        color: 'yellow',
        title: '입력 값을 확인하세요',
        message: describeVarietyDogamValidationError(validated.error),
      });
      return;
    }
    if (!token) {
      setSaveError('로그인 정보를 확인할 수 없어 저장하지 못했습니다. 다시 로그인해 주세요.');
      return;
    }
    detailPackage.cancel();
    const opened = openedRef.current;
    setSaving(true);
    setSaveError(null);
    try {
      // 도감 칸만 보낸다(다른 품종 속성은 건드리지 않는다). careGuide는 세 칸을 함께 보내 통째로 바뀐다.
      const saved = await apiJson<Variety>(
        `/varieties/${encodeURIComponent(selected.id)}`,
        token,
        {
          method: 'PATCH',
          body: JSON.stringify(validated.payload),
        },
      );
      const list = listedRef.current;
      setLastSaved((last) => ({
        list,
        items: [
          saved,
          ...(last?.list === list ? last.items.filter(({ id }) => id !== saved.id) : []),
        ],
      }));
      let hasMore = false;
      if (selectedIdRef.current === selected.id) {
        // 저장하는 동안 쓴 글은 지우지 않고 저장하지 않은 글로 남긴다.
        // 그사이 다른 품종에 다녀왔으면 보낸 글이 아니라 다시 연 때의 글이 기준이다.
        const next = createVarietyDogamForm(saved);
        const untouched = (openedRef.current === opened ? form : savedFormRef.current) ?? next;
        setForm((shown) => shown && withSavedVarietyDogam(shown, untouched, next));
        hasMore =
          formRef.current !== null &&
          hasVarietyDogamEdits(withSavedVarietyDogam(formRef.current, untouched, next), next);
        setSavedForm(next);
      }
      detailPackage.clear();
      notify({
        color: 'brand',
        title: '품종 도감 저장',
        message: `${saved.name || selected.name} 도감을 저장했습니다.${
          hasMore ? ' 저장하는 동안 더 쓴 글은 아직 저장되지 않았어요.' : ''
        }`,
      });
      await reload();
    } catch (failure) {
      setSaveError(
        failure instanceof ApiError
          ? failure.message
          : '품종 도감을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <AdminPageHeader
        title="품종 도감"
        subline="품종마다 한 번 쓰는 소개·키우는 법·이럴 때 좋아요입니다. 저장한 내용은 같은 품종을 쓰는 상품의 고객 상세페이지에 함께 보입니다."
        action={
          <DetailPackageFileButton
            onPick={detailPackage.pick}
            disabled={loading || error !== null || saving || detailPackage.reading}
            label={detailPackage.reading ? '파일 읽는 중' : '상세페이지 파일 불러오기'}
          />
        }
      />
      {detailPackage.failure !== null && (
        <p
          role="alert"
          className="m-0 mb-4 rounded-[8px] bg-[var(--color-danger-surface)] px-4 py-3 text-[15px] leading-[22px] text-foreground [overflow-wrap:anywhere] [word-break:keep-all]"
        >
          {DETAIL_PACKAGE_FAILED_TITLE}. {detailPackage.failure} {DETAIL_PACKAGE_UNCHANGED}
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 min-[1101px]:grid-cols-[minmax(240px,320px)_minmax(0,1fr)]">
        <section aria-label="품종 목록" className="min-w-0">
          <VarietiesTable
            varieties={varieties}
            loading={loading}
            error={error}
            selectedId={selectedId}
            onSelect={handleSelect}
            onRetry={reload}
          />
        </section>
        <section
          ref={editorRef}
          aria-label="품종 도감 편집"
          className="min-w-0 scroll-mt-16 border-t border-rule pt-4 min-[1101px]:border-t-0 min-[1101px]:border-l min-[1101px]:pt-0 min-[1101px]:pl-4"
        >
          <VarietyPackageNotice
            done={detailPackage.done}
            undone={detailPackage.undone}
            disabled={saving}
            onUndo={detailPackage.undo}
          />
          {selected && form ? (
            <VarietyEditor
              variety={selected}
              form={form}
              saving={saving}
              saveDisabled={detailPackage.reading}
              error={saveError}
              onIntroChange={(intro) => setForm((f) => (f ? { ...f, intro } : f))}
              onCareChange={(field, value) =>
                setForm((f) => (f ? { ...f, careGuide: { ...f.careGuide, [field]: value } } : f))
              }
              onToggleOccasion={(occasion) =>
                setForm((f) =>
                  f ? { ...f, occasions: toggleVarietyOccasion(f.occasions, occasion) } : f,
                )
              }
              onSave={handleSave}
            />
          ) : (
            <p className="m-0 text-[15px] leading-[22px] text-[var(--color-text-secondary)]">
              목록에서 편집할 품종을 고르세요.
            </p>
          )}
        </section>
      </div>
      {guard.dialog}
    </div>
  );
}
