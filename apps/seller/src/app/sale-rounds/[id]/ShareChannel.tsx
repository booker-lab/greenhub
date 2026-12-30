'use client';

import type { OrderAcquisitionSource } from '@greenhub/shared';
import { SegmentedTabs } from '../../../components/SegmentedTabs';
import { ACQUISITION_SOURCE_LABEL } from '../../../lib/acquisition-source';

/** 회차 링크를 올리는 수단. 첫 값이 처음 고른 수단이다. */
export const SHARE_CHANNELS = [
  'carrot',
  'instagram',
  'kakao',
] as const satisfies readonly OrderAcquisitionSource[];

export type ShareChannel = (typeof SHARE_CHANNELS)[number];

const TABS = SHARE_CHANNELS.map((key) => ({ key, label: ACQUISITION_SOURCE_LABEL[key] }));

/** 회차·상품은 그대로 두고 손님이 온 곳(`utm_source`)만 고른 수단으로 바꾼 링크. */
export function withShareChannel(url: string | null, channel: ShareChannel): string | null {
  if (url === null) return null;
  const link = new URL(url);
  link.searchParams.set('utm_source', channel);
  return link.toString();
}

export function ShareChannelTabs({
  value,
  onChange,
}: {
  value: ShareChannel;
  onChange: (channel: ShareChannel) => void;
}) {
  return (
    <SegmentedTabs
      tabs={TABS}
      value={value}
      onChange={onChange}
      ariaLabel="링크를 올릴 곳"
      variant="underline"
      surface="paper"
    />
  );
}
