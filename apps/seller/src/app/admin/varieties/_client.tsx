'use client';

import type { Variety } from '@greenhub/shared';
import { useEffect, useRef, useState } from 'react';
import { notify } from '@/components/AppToaster';
import { useLeaveGuard } from '@/components/useLeaveGuard';
import { useAdminList } from '@/hooks/useAdmin';
import { ApiError, apiJson } from '@/lib/api';
import { AdminPageHeader } from '../_components/adminList';
import { VarietiesTable } from './_components/VarietiesTable';
import { VarietyEditor } from './_components/VarietyEditor';
import {
  createVarietyDogamForm,
  describeVarietyDogamValidationError,
  hasVarietyDogamEdits,
  toggleVarietyOccasion,
  validateVarietyDogam,
  type VarietyDogamForm,
} from './_lib';

export default function AdminVarietiesClient() {
  const {
    items: varieties,
    loading,
    error,
    reload,
    token,
  } = useAdminList<Variety>(
    () => '/varieties',
    (data) => (Array.isArray(data) ? (data as Variety[]) : []),
    '품종 목록',
  );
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

  // 휴대폰에서는 편집 칸이 긴 목록 아래에 있고 PC에서도 목록을 내리면 화면 밖이라, 고른 품종의 칸으로 옮겨 보인다.
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const editor = editorRef.current;
    if (!selectedId || !editor) return;
    const { top } = editor.getBoundingClientRect();
    if (top < 0 || top > window.innerHeight / 2) editor.scrollIntoView({ block: 'start' });
  }, [selectedId]);

  const guard = useLeaveGuard(hasVarietyDogamEdits(form, savedForm));

  const fillForm = (variety: Variety) => {
    const next = createVarietyDogamForm(variety);
    setForm(next);
    setSavedForm(next);
  };

  const handleSelect = (variety: Variety) => {
    if (variety.id === selectedId) return;
    guard.leave(() => {
      setSelectedId(variety.id);
      fillForm(variety);
      setSaveError(null);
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
      if (selectedIdRef.current === selected.id) fillForm(saved);
      notify({
        color: 'brand',
        title: '품종 도감 저장',
        message: `${saved.name || selected.name} 도감을 저장했습니다.`,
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
      />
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
          {selected && form ? (
            <VarietyEditor
              variety={selected}
              form={form}
              saving={saving}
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
