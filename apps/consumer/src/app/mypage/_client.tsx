'use client';

import type { Order, OrderStatus } from '@greenhub/shared';
import { Alert, AlertDescription } from '@greenhub/ui/components/alert';
import { StatusDot, type StatusDotTone } from '@greenhub/ui/components/status-dot';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { type ReactNode, useEffect } from 'react';
import A2HSButton from '@/components/A2HSButton';
import ArchPhoto from '@/components/ArchPhoto';
import { Button, ButtonLink } from '@/components/Button';
import { SECTION_TITLE, TITLE_STYLE, TWO_COLUMNS } from '@/components/PageFrame';
import SiteHeader from '@/components/SiteHeader';
import { useOrders } from '@/hooks/useOrders';
import { isFeatureOn } from '@/lib/features';
import { orderCardHeadline, orderCardOrderedLabel } from '@/lib/order-card-line';
import { orderListPendingPaymentNotice } from '@/lib/order-pending-payment';
import { ORDER_STATUS_LABELS as STATUS_LABELS } from '@/lib/order-status';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import { currentMyPageLoginUrl } from './_login';

// 상태는 배지 면 없이 점 + 글자다. 문제=빨강, 끝났거나 멈춘 상태=보조 글자 색, 나머지는 본문 색.
const STATUS_TONES: Partial<Record<OrderStatus, StatusDotTone>> = {
  PENDING: 'done',
  DELIVERY_HELD: 'problem',
  DELIVERED: 'done',
  CANCELLED: 'done',
  REVIEWED: 'done',
  CLOSED_UNDELIVERED: 'done',
};

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;
// 끝나서 오지 않는 주문은 사진을 옅게 보인다.
const ENDED_STATUSES: ReadonlySet<OrderStatus> = new Set(['CANCELLED', 'CLOSED_UNDELIVERED']);

interface OrderListSummary {
  representativeName: string;
  /** 대표(첫) 상품의 주문 시점 사진. 없으면 null → 대체 그림 */
  representativeImageUrl: string | null;
  additionalProductCount: number;
  productCount: number;
  totalQuantity: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function readOrderListSummary(value: unknown): OrderListSummary | null {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.status) ||
    !Object.hasOwn(STATUS_LABELS, value.status) ||
    !Array.isArray(value.orderItems) ||
    value.orderItems.length === 0
  ) {
    return null;
  }

  const identities = new Set<string>();
  let representativeName = '';
  let representativeImageUrl: string | null = null;
  let totalQuantity = 0;

  for (const item of value.orderItems) {
    if (
      !isRecord(item) ||
      !isNonEmptyString(item.productId) ||
      !isNonEmptyString(item.productName) ||
      !isPositiveQuantity(item.quantity) ||
      (item.roundItemId !== undefined &&
        item.roundItemId !== null &&
        !isNonEmptyString(item.roundItemId))
    ) {
      return null;
    }

    const identity = isNonEmptyString(item.roundItemId) ? item.roundItemId : item.productId;
    if (identities.has(identity)) return null;
    identities.add(identity);

    if (!representativeName) {
      representativeName = item.productName.trim();
      representativeImageUrl = isNonEmptyString(item.productImageUrl) ? item.productImageUrl : null;
    }
    totalQuantity += item.quantity;
    if (!Number.isSafeInteger(totalQuantity)) return null;
  }

  return {
    representativeName,
    representativeImageUrl,
    additionalProductCount: value.orderItems.length - 1,
    productCount: value.orderItems.length,
    totalQuantity,
  };
}

function OrderCard({ order, onClick }: { order: Order; onClick: () => void }) {
  const tone = STATUS_TONES[order.status] ?? 'default';
  const label = STATUS_LABELS[order.status] ?? order.status;
  const summary = readOrderListSummary(order);
  // 결제 확인 중 주문은 결제를 끝내지 않은 시도일 수 있어 실제 접수된 주문과 구분되게 설명 한 줄을 붙인다.
  const pendingNotice = orderListPendingPaymentNotice(order.status);
  // 굵은 첫 줄은 "언제 오는지"(도착일), 오른쪽 위는 "n월 n일 주문"이다(design-standard §5, lib/order-card-line.ts).
  const headline = orderCardHeadline(order);
  const orderedLabel = orderCardOrderedLabel(order.createdAt);

  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="order-card"
      className="flex w-full cursor-pointer items-start gap-4 border-0 border-t border-solid border-border bg-transparent px-0 py-[18px] text-start text-inherit"
    >
      <ArchPhoto
        src={summary?.representativeImageUrl}
        alt=""
        size="row"
        sizes="120px"
        dimmed={ENDED_STATUSES.has(order.status)}
        className="w-24 shrink-0 [--arch:0.825] min-[380px]:w-[104px] pc:w-[120px]"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-row flex-wrap items-center justify-between gap-x-3">
          <StatusDot tone={tone} size={13} className="font-bold">
            {label}
          </StatusDot>
          {orderedLabel && (
            <p className="m-0 text-sm tabular-nums" style={SECONDARY}>
              {orderedLabel}
            </p>
          )}
        </div>
        {headline && (
          <p className="m-0 mt-1 text-[19px] leading-[1.4] tabular-nums" style={TITLE_STYLE}>
            {headline}
          </p>
        )}
        {summary && (
          <p className="m-0 mt-1 line-clamp-2 [overflow-wrap:anywhere]" style={BOLD}>
            {summary.representativeName}
            {summary.additionalProductCount > 0 ? ` 외 ${summary.additionalProductCount}개` : ''}
          </p>
        )}
        <div className="mt-1 flex flex-row flex-wrap items-baseline justify-between gap-x-3">
          <p className="m-0 text-sm" style={SECONDARY}>
            {summary
              ? `상품 ${summary.productCount}종 · 총 수량 ${summary.totalQuantity}개`
              : `수량 ${order.quantity}개`}
          </p>
          <p className="m-0 whitespace-nowrap tabular-nums" style={BOLD}>
            {order.totalAmount.toLocaleString('ko-KR')}원
          </p>
        </div>
        {pendingNotice && (
          <p className="m-0 mt-2 text-sm" data-testid="order-card-pending-notice" style={SECONDARY}>
            {pendingNotice}
          </p>
        )}
      </div>
    </button>
  );
}

/** MY의 틀. 하단 메뉴의 첫 화면이라 휴대폰에서도 공용 머리를 둔다. */
function MyPageFrame({ children }: { children: ReactNode }) {
  return (
    <div data-pc-layout="wide">
      <SiteHeader current="/mypage" />
      <div className="mx-auto max-w-[720px] px-5 pb-10 pc:max-w-[1280px] pc:px-14 pc:pb-14">
        {children}
      </div>
    </div>
  );
}

export default function MyPageClient() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { orders, loading, error, refetch } = useOrders();

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace(currentMyPageLoginUrl());
    }
  }, [status, router]);

  if (status === 'loading') {
    return (
      <MyPageFrame>
        <p className="m-0 py-[60px] text-center" style={SECONDARY}>
          로딩 중...
        </p>
      </MyPageFrame>
    );
  }

  if (!session) return null;

  return (
    <MyPageFrame>
      <h1
        className="m-0 pt-4 pb-4 text-[34px] leading-[1.26] pc:pt-5 pc:pb-7 pc:text-[42px]"
        style={TITLE_STYLE}
      >
        주문 내역
      </h1>
      <div className={TWO_COLUMNS}>
        <div className="mb-10 min-w-0 pc:mb-0">
          {loading && orders.length === 0 && (
            <p className="m-0 py-10 text-center" style={SECONDARY}>
              불러오는 중...
            </p>
          )}
          {!loading && error && orders.length === 0 && (
            // 알림·배송지 화면의 오류 안내와 같은 빨강 연한 면 상자와 말투다(2026-12-02).
            <div className="flex flex-col items-stretch justify-start gap-2.5">
              <Alert role="alert" variant="destructive">
                <AlertDescription>
                  <p className="m-0">주문 내역을 불러오지 못했어요.</p>
                </AlertDescription>
              </Alert>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={refetch}
                data-testid="orders-retry"
              >
                다시 시도
              </Button>
            </div>
          )}
          {/* 빈 상태는 "구매한 꽃" 화면과 같은 관례(안내 + 이번 회차 보러 가기)로 다음 행동을 준다. */}
          {!loading && !error && orders.length === 0 && (
            <div className="flex flex-col items-center gap-5 py-6 pc:items-start pc:py-0">
              <ArchPhoto src={null} alt="" size="thumb" sizes="112px" className="w-28" />
              <p className="m-0" style={SECONDARY}>
                아직 주문한 꽃이 없어요.
              </p>
              <ButtonLink render={<Link href="/" />} className="h-14 px-8 text-[17px]">
                이번 회차 보러 가기
              </ButtonLink>
            </div>
          )}
          {orders.length > 0 && (
            <div className="flex flex-col border-0 border-b border-solid border-border">
              {loading && (
                <p className="m-0 pb-3 text-sm" style={SECONDARY}>
                  업데이트 중...
                </p>
              )}
              {error && (
                <Alert role="alert" variant="destructive" className="mb-4">
                  <AlertDescription>
                    <div className="flex flex-row flex-wrap items-center justify-between gap-3">
                      <p className="m-0">최신 주문 내역을 불러오지 못했어요.</p>
                      <Button
                        type="button"
                        variant="plain"
                        size="xs"
                        onClick={refetch}
                        data-testid="orders-retry"
                      >
                        다시 시도
                      </Button>
                    </div>
                  </AlertDescription>
                </Alert>
              )}
              {orders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  onClick={() => router.push(`/mypage/orders/${order.id}`)}
                />
              ))}
            </div>
          )}
        </div>

        {/* 내 정보: 계정과 나머지 메뉴 */}
        <section
          aria-labelledby="mypage-account-title"
          className="pc:rounded-[4px] pc:bg-card pc:p-6 pc:pb-3"
        >
          <h2 id="mypage-account-title" className={`${SECTION_TITLE} mb-3`} style={TITLE_STYLE}>
            내 정보
          </h2>
          <div className="flex flex-row items-center justify-between gap-4 pb-3">
            <div className="min-w-0">
              <p className="m-0 [overflow-wrap:anywhere]" style={BOLD}>
                {session.user?.name ?? '사용자'}
              </p>
              <p className="m-0 text-sm [overflow-wrap:anywhere]" style={SECONDARY}>
                {session.user?.email}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => signOut({ callbackUrl: '/' })}
            >
              로그아웃
            </Button>
          </div>
          <div className="flex flex-col border-0 border-b border-solid border-border pc:border-b-0">
            {/* 벤치마킹 비교 기능: 이번 회차 찜(wishlist) */}
            {isFeatureOn('wishlist') && (
              <MenuLink label="이번 회차 찜" onClick={() => router.push('/mypage/wishlist')} />
            )}
            {/* 벤치마킹 비교 기능: 구매한 꽃(purchase-history) */}
            {isFeatureOn('purchase-history') && (
              <MenuLink label="구매한 꽃" onClick={() => router.push('/mypage/purchase-history')} />
            )}
            <MenuLink label="알림 내역" onClick={() => router.push('/mypage/notifications')} />
            <MenuLink
              label="배송지 목록 · 추가 · 수정"
              onClick={() => router.push('/mypage/addresses')}
            />
            <SupportCallLink />
            <MenuLink label="이용약관" onClick={() => router.push('/terms')} />
            <MenuLink label="개인정보처리방침" onClick={() => router.push('/privacy')} />
            <MenuLink label="회원 탈퇴" onClick={() => router.push('/mypage/withdraw')} />
          </div>

          {/* 앱 설치: A2HSButton은 설치 프롬프트가 없는 브라우저(iOS Safari·인앱 브라우저 등)에서 아무것도
              그리지 않는다. 제목만 남지 않도록 묶음 안에 버튼(button)이 그려졌을 때만 묶음 전체를 보인다. */}
          <div className="hidden has-[button]:block" data-testid="mypage-install">
            <h2 className={`${SECTION_TITLE} mt-8 mb-3 pc:mt-4`} style={TITLE_STYLE}>
              앱 설치
            </h2>
            <A2HSButton />
          </div>
        </section>
      </div>
    </MyPageFrame>
  );
}

// 메뉴 한 줄. 줄 사이는 선으로 나누고 높이는 56px이다.
const MENU_ROW =
  'flex min-h-14 w-full cursor-pointer items-center justify-between gap-3 border-0 border-t border-solid border-border bg-transparent px-0 py-3 text-start text-base text-inherit no-underline';

function MenuChevron() {
  return (
    <ChevronRight size={20} strokeWidth={1.9} color="var(--color-text-secondary)" aria-hidden />
  );
}

function MenuLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={MENU_ROW}>
      <p className="m-0">{label}</p>
      <MenuChevron />
    </button>
  );
}

// 고객센터 전화 연결. 번호·상담 시간은 footer와 같은 공개 사업자 정보(PUBLIC_BUSINESS_INFO)를 쓴다.
function SupportCallLink() {
  // 상담 시간 "09:00~18:00 (점심시간 12:00~13:00)"을 첫 괄호 앞뒤로 나눈다. 괄호가 없으면 한 덩어리로 쓴다.
  const supportHours = PUBLIC_BUSINESS_INFO.supportHours;
  const noteStart = supportHours.indexOf(' (');
  const supportHoursMain = noteStart > 0 ? supportHours.slice(0, noteStart) : supportHours;
  const supportHoursNote = noteStart > 0 ? supportHours.slice(noteStart + 1) : '';
  return (
    <a href={PUBLIC_BUSINESS_INFO.phoneHref} data-testid="mypage-support-call" className={MENU_ROW}>
      <div className="min-w-0">
        <p className="m-0">고객센터 전화 {PUBLIC_BUSINESS_INFO.phone}</p>
        <p className="m-0 text-sm" style={SECONDARY}>
          {/* 괄호 묶음("(점심시간 …)")은 통째로 다음 줄로 넘긴다. 읽히는 글자는 그대로다. */}
          상담 시간 {supportHoursMain}
          {supportHoursNote && (
            <>
              {' '}
              <span className="whitespace-nowrap">{supportHoursNote}</span>
            </>
          )}
        </p>
      </div>
      <MenuChevron />
    </a>
  );
}
