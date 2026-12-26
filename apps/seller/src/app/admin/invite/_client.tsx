'use client';

import { useState } from 'react';
import { notify } from '@/components/AppToaster';
import { describeListCap, type IssuedInvite, useAdminInvite } from '@/hooks/useAdmin';
import { AdminConfirmDialog } from '../_components/AdminConfirmDialog';
import { AdminPageHeader } from '../_components/adminList';
import { RefreshButton } from '../_components/RefreshButton';
import { InviteGenerator } from './_components/InviteGenerator';
import { InviteHistoryTable } from './_components/InviteHistoryTable';
import { ManualCopyModal } from './_components/ManualCopyModal';
import {
  buildInviteLink,
  describeInviteRevokeConfirm,
  describeInviteRevokeOutcome,
  parseInviteRecipientEmail,
} from './_lib';
import { useTokenCopy } from './_useTokenCopy';

export default function AdminInviteClient() {
  const { invites, cap, loading, error, reload, generating, generateError, generate, revoke } =
    useAdminInvite();
  const [lastToken, setLastToken] = useState<IssuedInvite | null>(null);
  // 복사 로직 SSOT — 발급 직후 초대와 발급 내역 행별 복사가 공유한다(성공 피드백·실패 폴백 포함).
  const { copiedToken, manualLink, copy, closeManual } = useTokenCopy();
  const copied = lastToken !== null && copiedToken === lastToken.token;
  // 발급 직후 보여 줄 초대 링크. lastToken은 발급 버튼을 누른 뒤(브라우저)에만 생겨 window를 읽을 수 있다.
  const lastLink = lastToken ? buildInviteLink(lastToken.token, window.location.origin) : null;

  // 받는 사람 이메일(필수) — 비었거나 형식이 틀리면 요청하지 않고 입력란에 오류를 보여 준다.
  const [recipientEmail, setRecipientEmail] = useState('');
  const [recipientEmailError, setRecipientEmailError] = useState<string | null>(null);

  const handleRecipientEmailChange = (value: string) => {
    setRecipientEmail(value);
    setRecipientEmailError(null);
  };

  const handleGenerate = async () => {
    const recipient = parseInviteRecipientEmail(recipientEmail);
    if (!recipient.ok) {
      setRecipientEmailError(recipient.error);
      return;
    }
    const result = await generate(recipient.value);
    // 성공한 경우에만 lastToken 갱신 — 실패(null)는 이전 성공 token을 덮어쓰지 않는다.
    if (result) setLastToken(result);
    // 다음 발급이 같은 받는 사람으로 묶이지 않게 성공한 뒤에만 입력을 비운다.
    if (result) setRecipientEmail('');
  };

  // 초대 취소 — 확인 창(pendingRevoke)을 거친 뒤에만 요청한다.
  const [pendingRevoke, setPendingRevoke] = useState<string | null>(null);
  const [revokingToken, setRevokingToken] = useState<string | null>(null);

  const runRevoke = async () => {
    if (!pendingRevoke) return;
    setRevokingToken(pendingRevoke);
    try {
      const outcome = await revoke(pendingRevoke);
      setPendingRevoke(null);
      const notice = describeInviteRevokeOutcome(outcome);
      if (!notice) return;
      notify({ color: notice.color, title: notice.title, message: notice.message });
      // 404·409·결과 불확정은 화면 목록이 서버와 어긋났을 수 있어 다시 조회한다.
      if (notice.needsReload) void reload();
    } finally {
      setRevokingToken(null);
    }
  };

  const revokeConfirm = pendingRevoke
    ? describeInviteRevokeConfirm(
        pendingRevoke,
        invites.find((inv) => inv.token === pendingRevoke),
      )
    : null;

  const handleCopy = () => {
    if (!lastToken) return;
    void copy(lastToken.token);
  };

  return (
    <div>
      <AdminPageHeader
        title="초대"
        subline="판매자 초대 링크를 만들고 발급한 링크를 확인합니다."
        action={<RefreshButton loading={loading} onClick={reload} />}
      />

      <InviteGenerator
        generating={generating}
        lastToken={lastToken}
        lastLink={lastLink}
        copied={copied}
        generateError={generateError}
        recipientEmail={recipientEmail}
        recipientEmailError={recipientEmailError}
        onRecipientEmailChange={handleRecipientEmailChange}
        onGenerate={handleGenerate}
        onCopy={handleCopy}
      />

      <h2 className="m-0 mb-2 px-1 text-[17px] leading-[1.5] font-bold">발급 내역</h2>
      <InviteHistoryTable
        invites={invites}
        loading={loading}
        error={error}
        onRetry={reload}
        copiedToken={copiedToken}
        onCopy={(token) => void copy(token)}
        revokingToken={revokingToken}
        onRevoke={setPendingRevoke}
      />
      {cap !== null && !loading && error === null && (
        <p className="m-0 mt-3 px-1 text-xs text-muted-foreground">{describeListCap(cap)}</p>
      )}
      <ManualCopyModal link={manualLink} onClose={closeManual} />
      <AdminConfirmDialog
        open={pendingRevoke !== null}
        title={revokeConfirm?.title ?? ''}
        lead="취소한 초대 링크로는 가입할 수 없습니다."
        facts={revokeConfirm?.facts}
        warning="되돌릴 수 없습니다. 다시 초대하려면 새 링크를 만들어야 합니다."
        confirmLabel="초대 취소"
        loading={revokingToken !== null}
        onConfirm={runRevoke}
        onClose={() => {
          if (revokingToken === null) setPendingRevoke(null);
        }}
      />
    </div>
  );
}
