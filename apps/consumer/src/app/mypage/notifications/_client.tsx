'use client';

import type { Notification, NotificationTemplateCode } from '@greenhub/shared';
import { Alert, AlertDescription } from '@greenhub/ui/components/alert';
import {
  AlarmClock,
  Bell,
  BellOff,
  CalendarClock,
  CircleCheck,
  CirclePause,
  CircleX,
  CreditCard,
  type LucideIcon,
  MapPin,
  Package,
  PackageCheck,
  TriangleAlert,
  Truck,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect } from 'react';
import { Button } from '@/components/Button';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import PageFrame from '@/components/PageFrame';
import { useNotifications } from '@/hooks/useNotifications';
import { formatKstMonthDay } from '@/lib/order-delivery-date';
import { MyPageBackButton } from '../_back-button';
import { currentMyPageLoginUrl } from '../_login';

const TEMPLATE_LABELS: Record<NotificationTemplateCode, string> = {
  ORDER_ACCEPTED: '결제 완료',
  ORDER_PREPARING: '상품 준비 중',
  ORDER_DELIVERING: '배송 시작',
  ORDER_DELIVERY_HELD: '배송 보류',
  ORDER_REDELIVERY_PAYMENT_REQUESTED: '재배송비 결제 요청',
  ORDER_REDELIVERY_SCHEDULED: '재배송 예정',
  ORDER_HUB_ARRIVED: '거점 도착',
  ORDER_DELIVERED: '배송 완료',
  ORDER_CANCELLED: '주문 취소',
  ROUND_ORDER_CONFIRMED: '회차 주문 확정',
  OPERATION_ISSUE_CREATED: '주문 처리 확인 필요',
  CUSTOMER_NOTICE_FAILED: '안내 전송 실패',
  GROUP_JOINED: '공동구매 참여',
  GROUP_DEADLINE_SOON: '공동구매 마감 임박',
  GROUP_CONFIRMED: '공동구매 확정',
  GROUP_CANCELLED_LACK: '공동구매 취소 (인원 미달)',
  GROUP_CANCELLED_SELF: '공동구매 취소',
  GROUP_PREPARING: '공동구매 준비 중',
  GROUP_DELIVERING: '공동구매 배송 시작',
  GROUP_DELIVERED: '공동구매 배송 완료',
};

type NoticeTone = 'neutral' | 'waiting' | 'danger';

const NOTICE_TONE: Record<NoticeTone, { background: string; color: string }> = {
  // 일반 알림은 흰 원, 마감 임박은 살구 원, 문제는 연한 빨강 원이다. 초록은 행동에만 쓴다.
  neutral: { background: 'var(--color-surface-muted)', color: 'var(--color-text)' },
  waiting: { background: 'var(--color-deadline-surface)', color: 'var(--color-deadline-text)' },
  danger: { background: 'var(--color-danger-surface)', color: 'var(--color-danger)' },
};

// 알림 종류별 선 아이콘과 색
const TEMPLATE_ICONS: Record<NotificationTemplateCode, { Icon: LucideIcon; tone: NoticeTone }> = {
  ORDER_ACCEPTED: { Icon: CircleCheck, tone: 'neutral' },
  ORDER_PREPARING: { Icon: Package, tone: 'neutral' },
  ORDER_DELIVERING: { Icon: Truck, tone: 'neutral' },
  ORDER_DELIVERY_HELD: { Icon: CirclePause, tone: 'danger' },
  ORDER_REDELIVERY_PAYMENT_REQUESTED: { Icon: CreditCard, tone: 'danger' },
  ORDER_REDELIVERY_SCHEDULED: { Icon: CalendarClock, tone: 'neutral' },
  ORDER_HUB_ARRIVED: { Icon: MapPin, tone: 'neutral' },
  ORDER_DELIVERED: { Icon: PackageCheck, tone: 'neutral' },
  ORDER_CANCELLED: { Icon: CircleX, tone: 'danger' },
  ROUND_ORDER_CONFIRMED: { Icon: CircleCheck, tone: 'neutral' },
  OPERATION_ISSUE_CREATED: { Icon: TriangleAlert, tone: 'danger' },
  CUSTOMER_NOTICE_FAILED: { Icon: BellOff, tone: 'danger' },
  GROUP_JOINED: { Icon: Users, tone: 'neutral' },
  GROUP_DEADLINE_SOON: { Icon: AlarmClock, tone: 'waiting' },
  GROUP_CONFIRMED: { Icon: CircleCheck, tone: 'neutral' },
  GROUP_CANCELLED_LACK: { Icon: CircleX, tone: 'danger' },
  GROUP_CANCELLED_SELF: { Icon: CircleX, tone: 'danger' },
  GROUP_PREPARING: { Icon: Package, tone: 'neutral' },
  GROUP_DELIVERING: { Icon: Truck, tone: 'neutral' },
  GROUP_DELIVERED: { Icon: PackageCheck, tone: 'neutral' },
};

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;

// 앱이 모르는 새 알림 종류. 코드 이름은 화면에 내지 않는다.
const DEFAULT_LABEL = '새 알림';
const DEFAULT_ICON = { Icon: Bell, tone: 'neutral' as NoticeTone };

function formatDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  if (diff < 60_000) return '방금 전';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}시간 전`;
  return formatKstMonthDay(d);
}

function extractProductName(n: Notification): string | null {
  try {
    const vars = JSON.parse(n.message) as Record<string, string>;
    return vars.productName ?? null;
  } catch {
    return null;
  }
}

function NotificationItem({
  notification,
  isRead,
  onRead,
}: {
  notification: Notification;
  isRead: boolean;
  onRead: () => void;
}) {
  const label = TEMPLATE_LABELS[notification.templateCode] ?? DEFAULT_LABEL;
  const { Icon, tone } = TEMPLATE_ICONS[notification.templateCode] ?? DEFAULT_ICON;
  const productName = extractProductName(notification);
  const date = formatDate(notification.sentAt ?? notification.createdAt);

  const rowClassName =
    'flex gap-3.5 border-0 border-b border-solid border-border py-4 text-inherit no-underline';
  const content = (
    <>
      <span
        className="flex size-11 shrink-0 items-center justify-center rounded-full"
        style={NOTICE_TONE[tone]}
        aria-hidden
      >
        <Icon size={20} strokeWidth={1.9} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-row items-baseline justify-between gap-2.5">
          <p className="m-0 min-w-0" style={isRead ? undefined : BOLD}>
            {label}
          </p>
          <p className="m-0 shrink-0 text-sm whitespace-nowrap tabular-nums" style={SECONDARY}>
            {date}
          </p>
        </div>
        {productName && (
          <p className="m-0 mt-0.5 text-sm [overflow-wrap:anywhere]" style={SECONDARY}>
            {productName}
          </p>
        )}
        {notification.orderId && (
          <p className="m-0 mt-0.5 text-sm" style={{ color: 'var(--color-primary)', ...BOLD }}>
            주문 상세 보기 ›
          </p>
        )}
      </div>

      {!isRead && (
        <span aria-hidden className="mt-[9px] size-[7px] shrink-0 rounded-full bg-primary" />
      )}
    </>
  );

  // 주문이 있는 알림은 줄 전체가 주문 상세로 가는 링크다(키보드·화면 읽기로도 갈 수 있다). 누르면 읽음 처리도 한다.
  if (notification.orderId) {
    return (
      <Link
        href={`/mypage/orders/${notification.orderId}`}
        onClick={onRead}
        className={rowClassName}
      >
        {content}
      </Link>
    );
  }
  // 주문이 없는 알림은 갈 곳이 없어 링크가 아니다. 누르면 읽음 처리만 한다(읽음 처리의 키보드 경로는 위 "모두 읽음").
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 이동이 없는 줄이라 역할을 주지 않는다. 읽음 처리는 "모두 읽음" 버튼으로도 한다.
    // biome-ignore lint/a11y/useKeyWithClickEvents: 위와 같다.
    <div onClick={onRead} className={rowClassName}>
      {content}
    </div>
  );
}

export default function NotificationsClient() {
  const { status } = useSession();
  const router = useRouter();
  const { notifications, readIds, loading, error, refetch, markAllRead, markRead } =
    useNotifications();

  useEffect(() => {
    // authoritative successful load에서만 자동 읽음 처리한다.
    // stale list + failure 상태에서는 read receipt 의미를 바꾸지 않는다.
    if (!loading && !error && notifications.length > 0) {
      markAllRead();
    }
  }, [loading, error, notifications.length, markAllRead]);

  if (status === 'unauthenticated') {
    router.replace(currentMyPageLoginUrl());
    return null;
  }

  const unreadCount = notifications.filter((n) => !readIds.has(n.id)).length;

  return (
    <PageFrame
      title="알림 내역"
      back={<MyPageBackButton />}
      column
      action={
        unreadCount > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="compact-sm"
            className="text-brand-ink"
            onClick={markAllRead}
          >
            모두 읽음
          </Button>
        )
      }
    >
      {loading && notifications.length === 0 && (
        <p className="m-0 py-[60px] text-center" style={SECONDARY}>
          불러오는 중...
        </p>
      )}

      {!loading && error && notifications.length === 0 && (
        <div className="flex flex-col items-stretch justify-start gap-2.5">
          <Alert role="alert" variant="destructive">
            <AlertDescription>
              <p className="m-0">{error}</p>
            </AlertDescription>
          </Alert>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={refetch}
            data-testid="notifications-retry"
          >
            다시 시도
          </Button>
        </div>
      )}

      {!loading && !error && notifications.length === 0 && (
        <div className="flex flex-col items-center justify-start gap-4 py-[60px]">
          <EmptyStateIcon icon={Bell} />
          <p className="m-0" style={SECONDARY}>
            알림 내역이 없어요.
          </p>
        </div>
      )}

      {notifications.length > 0 && (
        <div className="border-0 border-t border-solid border-border">
          {loading && (
            <p className="m-0 py-3 text-center text-sm" style={SECONDARY}>
              업데이트 중...
            </p>
          )}
          {error && (
            <div className="py-4">
              <Alert role="alert" variant="destructive">
                <AlertDescription>
                  {/* 실패 안내는 훅이 만든 고객 문구 한 번만 보인다. */}
                  <p className="m-0">{error}</p>
                  <p className="m-0 mt-1">이전 목록을 보여 드려요.</p>
                </AlertDescription>
              </Alert>
              <Button
                type="button"
                variant="secondary"
                size="md"
                className="mt-2.5"
                onClick={refetch}
                data-testid="notifications-retry"
              >
                다시 시도
              </Button>
            </div>
          )}
          {notifications.map((n) => (
            <NotificationItem
              key={n.id}
              notification={n}
              isRead={readIds.has(n.id)}
              onRead={() => markRead(n.id)}
            />
          ))}
        </div>
      )}
    </PageFrame>
  );
}
