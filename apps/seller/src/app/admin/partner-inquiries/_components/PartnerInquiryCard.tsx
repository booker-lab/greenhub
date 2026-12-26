import type { PartnerInquiryItem } from '@greenhub/shared';
import { Button } from '../../../../components/Button';
import { StatusChip } from '../../../../components/StatusChip';
import { ADMIN_SUB, AdminRowMenu, type AdminRowMenuItem } from '../../_components/adminList';
import { contactHref, formatInquiryDate } from '../_lib';

// 입점 문의 한 건 — 상태 칩·받은 날, 농가·지역(말줄임 없음), 누를 수 있는 연락처, 내용 순서의 카드.
// 미연락 카드에만 "연락함으로 표시" 버튼을 두고, 되돌리기·삭제는 오른쪽 위 ⋮에 넣는다.
export interface PartnerInquiryCardProps {
  item: PartnerInquiryItem;
  busy: boolean;
  error: string | null;
  onToggleContacted: () => void;
  onDelete: () => void;
}

export function PartnerInquiryCard({
  item,
  busy,
  error,
  onToggleContacted,
  onDelete,
}: PartnerInquiryCardProps) {
  const contacted = item.contactedAt !== null;
  const href = contactHref(item.contact);
  const receivedAt = formatInquiryDate(item.createdAt);
  // 처리 중에는 메뉴 항목이 아무 일도 하지 않는다(버튼의 disabled와 같은 뜻).
  const guard = (action: () => void) => () => {
    if (!busy) action();
  };
  const menu: AdminRowMenuItem[] = [
    ...(contacted
      ? [{ key: 'uncontact', label: '연락 전으로 되돌리기', onSelect: guard(onToggleContacted) }]
      : []),
    { key: 'delete', label: '삭제…', onSelect: guard(onDelete) },
  ];
  return (
    <div className="rounded-card bg-card p-[18px] break-keep">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={contacted ? 'done' : 'paid'}>
            {contacted ? '연락함' : '미연락'}
          </StatusChip>
          {receivedAt && (
            <span className={`${ADMIN_SUB} whitespace-nowrap tabular-nums`}>{receivedAt}</span>
          )}
        </div>
        <div className="-my-2 -mr-2.5 shrink-0">
          <AdminRowMenu label={`${item.farmName} 입점 문의`} items={menu} />
        </div>
      </div>
      <p className="m-0 mt-1.5 text-[17px] leading-[1.4] font-bold">
        {item.farmName} · {item.region}
      </p>
      {href ? (
        <a
          href={href}
          className="inline-flex min-h-11 items-center text-base font-bold text-(--color-primary-dark) underline underline-offset-4 [overflow-wrap:anywhere]"
        >
          {item.contact}
        </a>
      ) : (
        <p className="m-0 mt-1 text-base [overflow-wrap:anywhere]">{item.contact}</p>
      )}
      <p className="m-0 text-base whitespace-pre-wrap [overflow-wrap:anywhere]">{item.message}</p>
      {error && (
        <p role="alert" className="m-0 mt-1 text-sm text-(--color-danger)">
          {error}
        </p>
      )}
      {!contacted && (
        <div className="mt-3 flex justify-end">
          <Button variant="light" onClick={onToggleContacted} disabled={busy}>
            연락함으로 표시
          </Button>
        </div>
      )}
    </div>
  );
}
