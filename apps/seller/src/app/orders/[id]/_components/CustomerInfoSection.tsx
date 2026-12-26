'use client';

import type { Order } from '@greenhub/shared';
import { Phone } from 'lucide-react';
import { ButtonLink } from '../../../../components/Button';
import { WorkCard } from '../../../../components/WorkCard';
import { orderAcquisitionLabel } from '../../../../lib/acquisition-source';
import {
  displayBuyerName,
  displayBuyerPhone,
  displayDeliveryAddress,
  displayRequestNote,
  toTelHref,
} from '../_lib';
import { Row } from './OrderRow';

export function CustomerInfoSection({ order }: { order: Order }) {
  const phone = displayBuyerPhone(order);
  const telHref = phone ? toTelHref(phone) : null;
  const address = displayDeliveryAddress(order);
  const requestNote = displayRequestNote(order);

  return (
    <WorkCard title="고객 정보">
      <div className="mt-2 flex flex-col gap-1.5">
        <Row label="주문자" value={displayBuyerName(order)} highlight />
        <Row label="연락처" value={phone ?? '연락처 없음'} highlight={phone !== null} />
        {address && <Row label="주소" value={address} highlight />}
        {requestNote && (
          <div className="mt-1.5 rounded-[14px] bg-(--color-deadline-surface) px-3.5 py-2.5 text-(--color-deadline-text)">
            <p className="m-0 text-sm font-bold">요청사항</p>
            <p className="m-0 mt-0.5 text-base whitespace-pre-wrap [overflow-wrap:anywhere]">
              {requestNote}
            </p>
          </div>
        )}
        {telHref && (
          <ButtonLink
            href={telHref}
            variant="light"
            size="md"
            className="mt-2 h-12 w-full rounded-[14px] hover:bg-ui-brand-light-hover"
          >
            <Phone className="size-4.5" data-icon="inline-start" aria-hidden />
            전화 걸기
          </ButtonLink>
        )}
        <div className="mt-2">
          <Row label="온 곳" value={orderAcquisitionLabel(order)} />
        </div>
      </div>
    </WorkCard>
  );
}
