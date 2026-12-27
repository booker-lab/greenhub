'use client';

import { Alert, AlertDescription } from '@greenhub/ui/components/alert';
import { Checkbox } from '@greenhub/ui/components/checkbox';
import { useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { useState } from 'react';
import { LoadingButton } from '@/components/LoadingButton';
import PageFrame, { SECTION_TITLE, TITLE_STYLE } from '@/components/PageFrame';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { TOUCH_CHECKBOX } from '@/lib/touch-target';
import {
  requestWithdrawal,
  WITHDRAW_ERASED_ITEMS,
  WITHDRAW_FAILED_MESSAGE,
  WITHDRAW_KEPT_ITEMS,
} from './_lib';
import { MyPageBackButton } from '../_back-button';
import { currentMyPageLoginUrl } from '../_login';

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;

export default function WithdrawClient() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === 'unauthenticated') {
    router.replace(currentMyPageLoginUrl());
    return null;
  }

  async function handleWithdraw() {
    const token = session?.user?.accessToken;
    if (!token) {
      setError(WITHDRAW_FAILED_MESSAGE);
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await requestWithdrawal(getApiBaseUrl(), token);
    if (result.ok) {
      await signOut({ callbackUrl: '/' });
      return;
    }
    setError(result.message);
    setSubmitting(false);
  }

  return (
    <PageFrame
      title="회원 탈퇴"
      back={<MyPageBackButton onBack={() => router.back()} disabled={submitting} />}
      column
    >
      <div className="flex flex-col items-stretch justify-start gap-7 pt-3 pc:pt-0">
        <WithdrawList title="탈퇴하면 지워지는 정보" items={WITHDRAW_ERASED_ITEMS} />
        <WithdrawList title="탈퇴해도 남는 정보" items={WITHDRAW_KEPT_ITEMS} />

        <p className="m-0" style={SECONDARY}>
          진행 중인 주문(결제 대기·준비·배송 중, 취소나 재배송비 결제 진행 중)이 있으면 그 주문이
          끝난 뒤 탈퇴할 수 있어요. 같은 카카오 계정으로 다시 가입하면 새 계정으로 시작해요.
        </p>

        <Checkbox
          checked={confirmed}
          onCheckedChange={setConfirmed}
          label="위 내용을 확인했고 탈퇴합니다."
          className={TOUCH_CHECKBOX}
          data-testid="withdraw-confirm"
        />

        {error && (
          <Alert role="alert" variant="destructive" data-testid="withdraw-error">
            <AlertDescription>
              <p className="m-0">{error}</p>
            </AlertDescription>
          </Alert>
        )}

        {/* 확인 단계는 위 체크박스다. 확정 버튼은 초록 한 가지다(빨간 채움 버튼 금지). */}
        <LoadingButton
          type="button"
          className="min-h-14 w-full text-[17px] pc:w-[240px]"
          buttonHeight={56}
          disabled={!confirmed}
          loading={submitting}
          onClick={handleWithdraw}
          data-testid="withdraw-submit"
        >
          탈퇴하기
        </LoadingButton>
      </div>
    </PageFrame>
  );
}

function WithdrawList({ title, items }: { title: string; items: readonly string[] }) {
  return (
    <section>
      <h2 className={`${SECTION_TITLE} mb-2`} style={TITLE_STYLE}>
        {title}
      </h2>
      <ul className="m-0 flex flex-col gap-1.5 ps-5" style={SECONDARY}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
