'use client';

import { Autocomplete } from '@greenhub/ui/components/autocomplete';
import { Input } from '@greenhub/ui/components/input';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { notify } from '@/components/AppToaster';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { LoadingState, ReadFailedState } from '@/components/StateViews';
import { apiJson } from '@/lib/api';
import { useStoreDraft } from '@/lib/use-store-draft';
import { Button } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import {
  ACCOUNT_HOLDER_MAX_LENGTH,
  ACCOUNT_NUMBER_MAX_LENGTH,
  COMMON_BANKS,
  describeSavedAccount,
  type MaskedPayoutAccount,
  type PayoutAccountForm,
  readMaskedPayoutAccount,
  toPayoutAccountBody,
} from './_lib';

// 판매자 정산 계좌(결정 ⑤). 판매자 본인·관리자만 보고, 관리자가 정산 지급할 때 이 계좌로 보낸다.
// 저장된 계좌번호는 끝 4자리 외를 가려 보이고, 바꿀 때는 번호를 처음부터 다시 입력한다.

// ① 외형 유지(UI 교체 P2b): Mantine Paper(흰 바탕·모서리 16·안쪽 16; 그림자는 ② D2로 걷음)와 Text(p, 여백 0) 값.
const PAPER = 'block rounded-[16px] bg-card p-4';
const TEXT = 'm-0 p-0 text-base';
const TEXT_SM = 'm-0 p-0 text-sm';

interface PayoutDraft {
  saved: MaskedPayoutAccount | null;
  form: PayoutAccountForm;
}

function toDraft(body: unknown): PayoutDraft {
  const saved = readMaskedPayoutAccount(body);
  return {
    saved,
    form: {
      bankName: saved?.bankName ?? '',
      accountHolder: saved?.accountHolder ?? '',
      accountNumber: '',
    },
  };
}

export default function PayoutAccountSettingsPage() {
  const { data: session } = useSession();
  const storeId = session?.user.storeId;
  const token = session?.user.accessToken;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { draft, failed, setDraft, reload } = useStoreDraft(
    storeId,
    token,
    '/payout-account',
    toDraft,
  );

  const patch = (next: Partial<PayoutAccountForm>) =>
    setDraft((current) => ({ ...current, form: { ...current.form, ...next } }));

  const save = async () => {
    if (!storeId || !token || !draft) return;
    const body = toPayoutAccountBody(draft.form);
    if (typeof body === 'string') {
      setError(body);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await apiJson(`/stores/${storeId}/payout-account`, token, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      const account = readMaskedPayoutAccount(response);
      // 저장은 됐는데 응답을 읽지 못했으면 "아직 없어요"로 보이지 않게 저장된 계좌를 다시 읽는다.
      if (account) {
        setDraft((current) => ({
          saved: account,
          form: { ...current.form, accountNumber: '' },
        }));
      } else {
        reload();
      }
      notify({ message: '정산 계좌를 저장했어요' });
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageShell>
      <PageHeader title="정산 계좌" backHref="/settings" />
      <div className="mx-auto max-w-[720px] p-4">
        {failed ? (
          <ReadFailedState
            text="저장된 계좌를 불러오지 못했어요"
            onRetry={reload}
            retryLabel="다시 불러오기"
          />
        ) : !draft ? (
          <LoadingState />
        ) : (
          <div className="flex flex-col gap-3">
            <div className={PAPER}>
              <div className="flex flex-col gap-1">
                <p className={`${TEXT} font-bold`}>저장된 계좌</p>
                {draft.saved ? (
                  <p className={TEXT_SM}>{describeSavedAccount(draft.saved)}</p>
                ) : (
                  <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
                    아직 없어요. 정산금을 받을 계좌를 등록해 주세요.
                  </p>
                )}
              </div>
            </div>

            <div className={PAPER}>
              <div className="flex flex-col gap-3">
                <p className={`${TEXT} font-bold`}>{draft.saved ? '계좌 바꾸기' : '계좌 등록'}</p>
                <Field>
                  <FieldLabel htmlFor="payout-bank">은행</FieldLabel>
                  <Autocomplete
                    id="payout-bank"
                    className="h-11"
                    placeholder="예: 국민은행"
                    items={COMMON_BANKS}
                    maxLength={20}
                    value={draft.form.bankName}
                    onValueChange={(bankName) => patch({ bankName })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="payout-holder">예금주</FieldLabel>
                  <Input
                    disabled={saving}
                    id="payout-holder"
                    className="h-11"
                    maxLength={ACCOUNT_HOLDER_MAX_LENGTH}
                    value={draft.form.accountHolder}
                    onChange={(event) => patch({ accountHolder: event.currentTarget.value })}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="payout-number">계좌번호</FieldLabel>
                  <Input
                    disabled={saving}
                    id="payout-number"
                    className="h-11"
                    placeholder="숫자와 하이픈(-)만"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={ACCOUNT_NUMBER_MAX_LENGTH}
                    value={draft.form.accountNumber}
                    onChange={(event) =>
                      patch({ accountNumber: event.currentTarget.value.replace(/[^0-9-]/g, '') })
                    }
                  />
                </Field>
                <p
                  className={`${TEXT_SM} break-keep`}
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  사업자 정보와 같은 명의의 계좌를 써 주세요. 계좌는 관리자만 정산 지급에 사용하고,
                  저장한 번호는 끝 4자리만 보여요.
                </p>
                {error && (
                  <p role="alert" className={TEXT_SM} style={{ color: 'var(--color-danger)' }}>
                    {error}
                  </p>
                )}
                <Button
                  size="md"
                  className="h-11"
                  disabled={saving}
                  aria-busy={saving}
                  onClick={save}
                >
                  저장
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
}
