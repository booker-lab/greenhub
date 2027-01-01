'use client';

import type { SavedAddress } from '@greenhub/shared';
import { AlertDescription, Alert as UiAlert } from '@greenhub/ui/components/alert';
import { CloseIcon, closeButtonClassName } from '@greenhub/ui/components/close-button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogHeader,
  DialogOverlay,
  DialogPopup,
  DialogPortal,
  DialogTitle,
} from '@greenhub/ui/components/dialog';
import { FieldLabel } from '@greenhub/ui/components/field';
import { Input } from '@greenhub/ui/components/input';
import { cn } from '@greenhub/ui/lib/utils';
import { MapPin } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useId, useState } from 'react';
import { Button as UiButton } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import { LoadingButton } from '@/components/LoadingButton';
import PageFrame, { TITLE_STYLE } from '@/components/PageFrame';
import type { AddressFormData } from '@/hooks/useAddresses';
import { useAddresses } from '@/hooks/useAddresses';
import { MANUAL_ADDRESS_PLACEHOLDER } from '@/lib/checkout-address';
import { addressDeleteConfirmContent } from '@/lib/confirm-dialog-content';
import { TOUCH_ICON } from '@/lib/touch-target';
import { MyPageBackButton } from '../_back-button';
import { currentMyPageLoginUrl } from '../_login';

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;

// 창 닫기 버튼: 공용 버튼(28px)의 눌리는 영역만 44×44px로 넓힌다.
const DIALOG_CLOSE_TOUCH = `${TOUCH_ICON} top-2 right-[3px]`;
const DIALOG_CLOSE_ICON_STYLE = { width: 19.6, height: 19.6 } as const;

const EMPTY_FORM: AddressFormData = { label: '', address: '', addressDetail: '', zipCode: '' };

function AddressCard({
  addr,
  onEdit,
  onDelete,
  onSetDefault,
}: {
  addr: SavedAddress;
  onEdit: () => void;
  onDelete: () => void;
  onSetDefault: () => void;
}) {
  return (
    <div className="rounded-lg bg-card p-4 pc:p-5">
      <div className="mb-1 flex flex-row items-center justify-between gap-2.5">
        <p
          className="m-0 min-w-0 text-[19px] leading-[1.4] [overflow-wrap:anywhere]"
          style={TITLE_STYLE}
        >
          {addr.label}
        </p>
        {addr.isDefault && (
          <span className="shrink-0 rounded-sm bg-[var(--color-apricot)] px-2 text-[13px] leading-6 font-bold text-foreground">
            기본
          </span>
        )}
      </div>
      <p className="m-0 [overflow-wrap:anywhere]">
        {addr.address}
        {addr.addressDetail ? ` ${addr.addressDetail}` : ''}
      </p>
      <p className="m-0 text-sm tabular-nums" style={SECONDARY}>
        {/* 숫자만 두면 무엇인지 알기 어려워 이름표를 붙인다. */}
        우편번호 {addr.zipCode}
      </p>
      {/* 버튼은 모두 같은 보조 면·높이 44px이다. 삭제는 확인창을 거친다. */}
      <div className="mt-3 flex flex-row flex-wrap items-center justify-start gap-2">
        {!addr.isDefault && (
          <UiButton type="button" size="xs" variant="secondary" onClick={onSetDefault}>
            기본으로 설정
          </UiButton>
        )}
        <UiButton type="button" size="xs" variant="secondary" onClick={onEdit}>
          수정
        </UiButton>
        <UiButton type="button" size="xs" variant="secondary" onClick={onDelete}>
          삭제
        </UiButton>
      </div>
    </div>
  );
}

function AddressFormModal({
  opened,
  initial,
  onSave,
  onClose,
}: {
  opened: boolean;
  initial: AddressFormData;
  onSave: (data: AddressFormData) => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<AddressFormData>(initial);
  const [saving, setSaving] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  function set(key: keyof AddressFormData, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.label.trim() || !form.address.trim() || !form.zipCode.trim()) {
      setFieldError('이름, 주소, 우편번호를 입력해 주세요.');
      return;
    }
    setSaving(true);
    setFieldError(null);
    try {
      await onSave(form);
      onClose();
    } catch (e: unknown) {
      setFieldError(
        e instanceof Error ? e.message : '저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
      );
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={opened}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {/* 하단 탭(z 100) 위를 덮도록 z 200을 쓴다. DialogContent는 오버레이·뷰포트 z가 50으로 고정이라, 같은 구조(위에서
          시작하는 뷰포트)로 풀어서 z를 바꾼다(기사 배송 보류 창과 같은 방식).
          닫기 버튼은 위에 붙는 머리 안에 둬서 화면이 낮아 내용을 내려도 제목과 함께 남는다.
          창 본체는 DialogContent와 같은 DialogPopup이라 Tab 순회가 창 안에서만 돌고 aria-modal이 붙는다. */}
      <DialogPortal>
        <DialogOverlay className="z-[200]" />
        <div
          data-slot="dialog-viewport"
          className="pointer-events-none fixed inset-0 z-[200] flex items-start justify-center px-[5vw] py-[5dvh]"
        >
          <DialogPopup
            data-slot="dialog-content"
            className="pointer-events-auto relative flex max-h-[90dvh] w-[440px] max-w-full flex-col overflow-y-auto rounded-lg bg-popover text-ui-ink shadow-[0_1px_3px_rgba(0,0,0,0.05),rgba(0,0,0,0.05)_0_36px_28px_-7px,rgba(0,0,0,0.04)_0_17px_17px_-7px] outline-none will-change-[opacity] duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          >
            <DialogHeader>
              <DialogTitle className="text-[21px] leading-[1.4]" style={TITLE_STYLE}>
                {initial.label ? '배송지 수정' : '배송지 추가'}
              </DialogTitle>
              <DialogClose
                data-slot="dialog-close"
                aria-label="닫기"
                className={cn(closeButtonClassName, DIALOG_CLOSE_TOUCH)}
              >
                <CloseIcon style={DIALOG_CLOSE_ICON_STYLE} />
              </DialogClose>
            </DialogHeader>
            <DialogBody>
              <form onSubmit={handleSubmit}>
                <div className="flex flex-col gap-3">
                  <AddressField
                    label="이름 *"
                    placeholder="예: 집, 회사"
                    value={form.label}
                    onChange={(value) => set('label', value)}
                  />
                  <AddressField
                    label="우편번호 *"
                    placeholder="숫자 5자리"
                    value={form.zipCode}
                    onChange={(value) => set('zipCode', value)}
                  />
                  <AddressField
                    label="주소 *"
                    placeholder={MANUAL_ADDRESS_PLACEHOLDER}
                    value={form.address}
                    onChange={(value) => set('address', value)}
                  />
                  <AddressField
                    label="상세 주소"
                    placeholder="예: 5층 502호"
                    value={form.addressDetail}
                    onChange={(value) => set('addressDetail', value)}
                  />

                  {fieldError && (
                    <UiAlert role="alert" variant="destructive" className="p-2.5">
                      <AlertDescription>
                        <p className="m-0">{fieldError}</p>
                      </AlertDescription>
                    </UiAlert>
                  )}

                  <LoadingButton
                    type="submit"
                    className="mt-2 min-h-14 w-full text-[17px]"
                    buttonHeight={56}
                    loading={saving}
                  >
                    저장
                  </LoadingButton>
                </div>
              </form>
            </DialogBody>
          </DialogPopup>
        </div>
      </DialogPortal>
    </Dialog>
  );
}

function AddressField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <FieldLabel htmlFor={id} className="inline-block font-bold">
        {label}
      </FieldLabel>
      <Input
        id={id}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-[52px] rounded-lg bg-card text-base"
      />
    </div>
  );
}

export default function AddressesClient() {
  const { status } = useSession();
  const router = useRouter();
  const {
    addresses,
    loading,
    error,
    addAddress,
    updateAddress,
    deleteAddress,
    setDefaultAddress,
    refetch,
  } = useAddresses();

  const [modal, setModal] = useState<{ mode: 'add' } | { mode: 'edit'; addr: SavedAddress } | null>(
    null,
  );
  // 창을 열 때마다 폼(입력값·저장 중·오류) 상태를 새로 만든다. AddressFormModal은 늘 떠 있어 useState(initial)을 한 번만
  // 읽으므로, 이 순번을 key로 주지 않으면 수정 창이 빈 칸으로 열리고 직전 입력값과 저장 중 상태가 남는다.
  // 닫을 때는 순번을 바꾸지 않아 닫힘 동작은 그대로다.
  const [formSeq, setFormSeq] = useState(0);
  function openModal(next: { mode: 'add' } | { mode: 'edit'; addr: SavedAddress }) {
    setFormSeq((seq) => seq + 1);
    setModal(next);
  }
  const [actionError, setActionError] = useState<string | null>(null);
  // 삭제 확인창: 닫힘 → 열림 → 처리 중(확정 뒤 삭제 요청이 끝날 때까지) 중 하나이고, 열린 동안 지울 배송지를 함께 든다.
  const [deleteDialog, setDeleteDialog] = useState<
    { state: 'closed' } | { state: 'open' | 'submitting'; addr: SavedAddress }
  >({ state: 'closed' });

  if (status === 'unauthenticated') {
    router.replace(currentMyPageLoginUrl());
    return null;
  }

  // 확인창의 확정. 처리 중에는 창이 닫히지 않고, 끝나면(성공·실패 모두) 닫는다. 실패 안내는 화면 위 상자가 맡는다.
  async function handleDelete() {
    if (deleteDialog.state !== 'open') return;
    const { addr } = deleteDialog;
    setDeleteDialog({ state: 'submitting', addr });
    setActionError(null);
    try {
      await deleteAddress(addr.id);
    } catch (e: unknown) {
      setActionError(
        e instanceof Error ? e.message : '삭제하지 못했어요. 잠시 후 다시 시도해 주세요.',
      );
    } finally {
      setDeleteDialog({ state: 'closed' });
    }
  }

  async function handleSetDefault(id: string) {
    setActionError(null);
    try {
      await setDefaultAddress(id);
    } catch (e: unknown) {
      setActionError(
        e instanceof Error
          ? e.message
          : '기본 배송지로 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.',
      );
    }
  }

  function getInitialForm(addr?: SavedAddress): AddressFormData {
    if (!addr) return EMPTY_FORM;
    return {
      label: addr.label,
      address: addr.address,
      addressDetail: addr.addressDetail,
      zipCode: addr.zipCode,
    };
  }

  return (
    <PageFrame title="배송지 관리" back={<MyPageBackButton />} column>
      {(error || actionError) && (
        <div className="mb-4 flex flex-col items-stretch justify-start gap-2.5">
          {error && (
            <UiAlert role="alert" variant="destructive">
              <AlertDescription>
                <div className="flex flex-row flex-wrap items-center justify-between gap-3">
                  {/* 낱말 중간에서 줄이 끊기지 않게 한다("주세 / 요"). */}
                  <p className="m-0 break-keep">{error}</p>
                  <UiButton type="button" size="xs" variant="plain" onClick={() => refetch()}>
                    다시 시도
                  </UiButton>
                </div>
              </AlertDescription>
            </UiAlert>
          )}
          {/* 연결이 끊기면 저장 실패와 다시 읽기 실패가 같은 말이라 한 번만 보인다. */}
          {actionError && actionError !== error && (
            <UiAlert role="alert" variant="destructive">
              <AlertDescription>
                <p className="m-0 break-keep">{actionError}</p>
              </AlertDescription>
            </UiAlert>
          )}
        </div>
      )}

      {/* 조회 실패 안내와 "다시 시도"는 위 빨강 상자 한 번만 보인다(목록 자리에 같은 안내를 다시 쓰지 않는다). */}
      {loading ? (
        <p className="m-0 py-10 text-center" style={SECONDARY}>
          불러오는 중...
        </p>
      ) : error && addresses.length === 0 ? null : addresses.length === 0 ? (
        // 빈 상태: 알림·검색 화면과 같은 머리 그림 + 해요체. 다음 행동은 바로 아래 "+ 배송지 추가" 버튼이다.
        // 결제 화면은 기본 배송지(없으면 첫 배송지)를 미리 채운다(lib/checkout-prefill.ts).
        <div className="flex flex-col items-center justify-start gap-2 px-5 pt-10 pb-8">
          <div className="mb-2">
            <EmptyStateIcon icon={MapPin} />
          </div>
          <p className="m-0 text-center" style={BOLD}>
            등록된 배송지가 없어요
          </p>
          <p className="m-0 text-center" style={SECONDARY}>
            배송지를 저장해 두면 결제할 때 주소가 미리 채워져요.
          </p>
        </div>
      ) : (
        <div className="mb-5 flex flex-col items-stretch justify-start gap-3">
          {addresses.map((addr) => (
            <AddressCard
              key={addr.id}
              addr={addr}
              onEdit={() => openModal({ mode: 'edit', addr })}
              onDelete={() => setDeleteDialog({ state: 'open', addr })}
              onSetDefault={() => handleSetDefault(addr.id)}
            />
          ))}
        </div>
      )}

      <UiButton
        type="button"
        className={`min-h-14 w-full text-[17px] pc:w-[240px] ${addresses.length === 0 ? 'pc:mx-auto pc:flex' : ''}`}
        onClick={() => openModal({ mode: 'add' })}
      >
        + 배송지 추가
      </UiButton>

      <AddressFormModal
        key={formSeq}
        opened={modal !== null}
        initial={getInitialForm(modal?.mode === 'edit' ? modal.addr : undefined)}
        onSave={
          modal?.mode === 'add'
            ? addAddress
            : (data) => updateAddress((modal as { mode: 'edit'; addr: SavedAddress }).addr.id, data)
        }
        onClose={() => setModal(null)}
      />

      <ConfirmDialog
        state={deleteDialog.state}
        content={
          deleteDialog.state === 'closed' ? null : addressDeleteConfirmContent(deleteDialog.addr)
        }
        onConfirm={handleDelete}
        onClose={() => setDeleteDialog({ state: 'closed' })}
      />
    </PageFrame>
  );
}
