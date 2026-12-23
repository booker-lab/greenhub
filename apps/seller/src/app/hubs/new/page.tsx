'use client';

import { Input } from '@greenhub/ui/components/input';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useId, useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ApiError, apiJson } from '@/lib/api';
import { Button } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';

const TEXT = 'm-0 p-0 text-base font-normal';

export default function NewHubPage() {
  const { data: session } = useSession();
  const router = useRouter();
  const formId = useId();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    name: '',
    address: '',
    addressDetail: '',
    operatingHours: '',
  });

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const storeId = session?.user.storeId;
    const token = session?.user.accessToken;
    if (!storeId || !token) return;

    setError('');
    setLoading(true);
    try {
      await apiJson(`/stores/${storeId}/hubs`, token, {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          address: form.address,
          addressDetail: form.addressDetail || undefined,
          operatingHours: form.operatingHours || undefined,
        }),
      });
      router.push('/hubs');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '저장에 실패했습니다');
    } finally {
      setLoading(false);
    }
  }

  return (
    <PageShell>
      {/* 머리는 다른 화면과 같은 부품을 쓴다. 뒤로는 이전 화면이다. */}
      <PageHeader title="거점 등록" onBack={() => router.back()} containerSize="xs" />
      <div className="mx-auto max-w-[540px] px-3.5 pt-4 pb-8">
        <div className="block rounded-card bg-card p-[18px]">
          <form onSubmit={handleSubmit}>
            <div className="flex flex-col items-stretch justify-start gap-4">
              <Field>
                <FieldLabel htmlFor={`${formId}-name`} className="inline-block" required>
                  거점 이름
                </FieldLabel>
                <Input
                  id={`${formId}-name`}
                  name="name"
                  value={form.name}
                  onChange={handleChange}
                  required
                  placeholder="예: 강남 거점"
                  className="h-12 rounded-[14px] px-3.5 text-base"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor={`${formId}-address`} className="inline-block" required>
                  주소
                </FieldLabel>
                <Input
                  id={`${formId}-address`}
                  name="address"
                  value={form.address}
                  onChange={handleChange}
                  required
                  placeholder="거점 주소"
                  className="h-12 rounded-[14px] px-3.5 text-base"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor={`${formId}-addressDetail`} className="inline-block">
                  상세 주소{' '}
                  <span className={TEXT} style={{ color: 'var(--color-text-secondary)' }}>
                    (선택)
                  </span>
                </FieldLabel>
                <Input
                  id={`${formId}-addressDetail`}
                  name="addressDetail"
                  value={form.addressDetail}
                  onChange={handleChange}
                  placeholder="동/호수, 층 등"
                  className="h-12 rounded-[14px] px-3.5 text-base"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor={`${formId}-operatingHours`} className="inline-block">
                  운영 시간{' '}
                  <span className={TEXT} style={{ color: 'var(--color-text-secondary)' }}>
                    (선택)
                  </span>
                </FieldLabel>
                <Input
                  id={`${formId}-operatingHours`}
                  name="operatingHours"
                  value={form.operatingHours}
                  onChange={handleChange}
                  placeholder="예: 09:00~18:00"
                  className="h-12 rounded-[14px] px-3.5 text-base"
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
                disabled={loading}
                className="mt-2.5 h-[54px] w-full rounded-[16px] text-[17px] font-extrabold"
              >
                {loading ? '등록 중...' : '거점 등록'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </PageShell>
  );
}
