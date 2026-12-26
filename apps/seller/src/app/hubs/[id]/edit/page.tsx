'use client';

import { apiPathSegment, readRouteParam } from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useId, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { LoadingState, ReadFailedState } from '@/components/StateViews';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';
import { Button } from '../../../../components/Button';
import { Field, FieldLabel } from '../../../../components/Field';

// ① 외형 유지(UI 교체 P4): Mantine Container(sm)·Paper(lg·sm·lg)·Stack(md)·TextInput(radius xl)·Text·Button과 같은 값.
// 라벨은 Mantine처럼 inline-block이다(글자 뒤에 붙인 "(선택)"과 사이가 한 칸). 필수 칸의 빨간 별표는 FieldLabel required가 하나만 붙인다.
const TEXT = 'm-0 p-0 text-base font-normal';

const INVALID_HUB_ADDRESS_MESSAGE =
  '거점 주소가 올바르지 않습니다. 거점 목록에서 다시 선택해 주세요.';

interface Hub {
  id: string;
  name: string;
  address: string;
  addressDetail: string | null;
  operatingHours: string | null;
  isActive: boolean;
}

/** 선택 필드 라벨에 회색 "(선택)" 표기를 붙인다. */
function OptionalLabel({ children }: { children: string }) {
  return (
    <>
      {children}{' '}
      <span className={TEXT} style={{ color: 'var(--color-text-secondary)' }}>
        (선택)
      </span>
    </>
  );
}

export default function EditHubPage() {
  const { data: session } = useSession();
  const params = useParams();
  const router = useRouter();
  const formId = useId();
  // 경로 파라미터는 형식을 검사한 원래 ID로 읽는다. 맞지 않으면 요청하지 않는다.
  const hubId = readRouteParam(params.id);

  const storeId = session?.user.storeId;
  const token = session?.user.accessToken;
  // 토큰 갱신만으로 거점을 다시 읽어 고치던 내용을 덮지 않는다.
  const { tokenRef, hasToken } = useTokenRef(token);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    name: '',
    address: '',
    addressDetail: '',
    operatingHours: '',
  });

  const fetchHub = useCallback(async () => {
    if (!storeId || !hasToken || !hubId) return;
    setLoading(true);
    setLoadError('');
    try {
      const hub = await apiJson<Hub>(
        `/stores/${apiPathSegment(storeId)}/hubs/${apiPathSegment(hubId)}`,
        tokenRef.current,
      );
      setForm({
        name: hub.name,
        address: hub.address,
        addressDetail: hub.addressDetail ?? '',
        operatingHours: hub.operatingHours ?? '',
      });
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '거점 정보를 불러오지 못했어요');
    } finally {
      setLoading(false);
    }
  }, [storeId, hasToken, tokenRef, hubId]);

  useEffect(() => {
    fetchHub();
  }, [fetchHub]);

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!storeId || !token || !hubId) return;

    setError('');
    setSaving(true);
    try {
      // addressDetail·operatingHours는 폼 값을 그대로 전송 — 빈 문자열로
      // 비우면 updateHub가 해당 필드를 ''로 갱신한다(undefined면 미변경).
      await apiJson(`/stores/${apiPathSegment(storeId)}/hubs/${apiPathSegment(hubId)}`, token, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name,
          address: form.address,
          addressDetail: form.addressDetail,
          operatingHours: form.operatingHours,
        }),
      });
      router.push(`/hubs/${encodeURIComponent(hubId)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '저장에 실패했습니다');
      setSaving(false);
    }
  }

  return (
    <PageShell>
      <PageHeader title="거점 수정" onBack={() => router.back()} />

      <div className="mx-auto max-w-[720px] px-4 py-4">
        {!hubId ? (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
          >
            {INVALID_HUB_ADDRESS_MESSAGE}
          </p>
        ) : loading ? (
          <LoadingState />
        ) : loadError ? (
          <ReadFailedState text={loadError} onRetry={fetchHub} retryLabel="다시 불러오기" />
        ) : (
          <div className="block rounded-[16px] bg-card p-5">
            <form onSubmit={handleSubmit}>
              <div className="flex flex-col items-stretch justify-start gap-4">
                <Field>
                  <FieldLabel htmlFor={`${formId}-name`} required>
                    거점 이름
                  </FieldLabel>
                  <Input
                    id={`${formId}-name`}
                    name="name"
                    value={form.name}
                    onChange={handleChange}
                    required
                    placeholder="예: 강남 거점"
                    className="h-11 rounded-xl"
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor={`${formId}-address`} required>
                    주소
                  </FieldLabel>
                  <Input
                    id={`${formId}-address`}
                    name="address"
                    value={form.address}
                    onChange={handleChange}
                    required
                    placeholder="거점 주소"
                    className="h-11 rounded-xl"
                  />
                </Field>

                <Field>
                  <FieldLabel className="inline-block" htmlFor={`${formId}-addressDetail`}>
                    <OptionalLabel>상세 주소</OptionalLabel>
                  </FieldLabel>
                  <Input
                    id={`${formId}-addressDetail`}
                    name="addressDetail"
                    value={form.addressDetail}
                    onChange={handleChange}
                    placeholder="동/호수, 층 등"
                    className="h-11 rounded-xl"
                  />
                </Field>

                <Field>
                  <FieldLabel className="inline-block" htmlFor={`${formId}-operatingHours`}>
                    <OptionalLabel>운영 시간</OptionalLabel>
                  </FieldLabel>
                  <Input
                    id={`${formId}-operatingHours`}
                    name="operatingHours"
                    value={form.operatingHours}
                    onChange={handleChange}
                    placeholder="예: 09:00~18:00"
                    className="h-11 rounded-xl"
                  />
                </Field>

                {error && (
                  <p
                    className={`${TEXT} text-center`}
                    style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
                  >
                    {error}
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={saving}
                  size="md"
                  className="mt-2.5 h-11 w-full"
                  style={{ backgroundColor: 'var(--primary)' }}
                >
                  {saving ? '저장 중...' : '변경 저장'}
                </Button>
              </div>
            </form>
          </div>
        )}
      </div>
    </PageShell>
  );
}
