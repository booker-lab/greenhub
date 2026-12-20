import type { PortonePaymentMethod } from '@/lib/portone-config';

// 채널 키가 있는 결제수단만 선택지에 보인다. 결제사 LIVE 채널은 수단마다 따로 열리므로(카드가 먼저 열리면
// 카드만으로 판다) 카카오페이도 키가 없으면 숨긴다. 키가 하나도 없으면(설정 누락) 예전처럼 카카오페이를
// 보이고, 결제 시점에 `readPortonePaymentConfiguration`이 "결제 설정을 확인할 수 없어요."로 멈춘다.
// Next는 `process.env.NEXT_PUBLIC_*`를 글자 그대로 쓴 곳만 빌드 시 값으로 바꾸므로 키마다 따로 읽는다.
const KAKAOPAY_ENABLED = !!process.env.NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY;
const NAVERPAY_ENABLED = !!process.env.NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY;
const CARD_ENABLED = !!process.env.NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY;

export interface PaymentMethodOption {
  method: PortonePaymentMethod;
  label: string;
  dot: string;
}

const KAKAOPAY_OPTION: PaymentMethodOption = {
  method: 'kakaopay',
  label: '카카오페이',
  dot: '#FEE500',
};

const CONFIGURED_OPTIONS: PaymentMethodOption[] = [
  ...(KAKAOPAY_ENABLED ? [KAKAOPAY_OPTION] : []),
  ...(NAVERPAY_ENABLED
    ? [{ method: 'naverpay' as PortonePaymentMethod, label: '네이버페이', dot: '#03C75A' }]
    : []),
  ...(CARD_ENABLED
    ? [{ method: 'card' as PortonePaymentMethod, label: '신용·체크카드', dot: '#3182F6' }]
    : []),
];

export const PAYMENT_METHOD_OPTIONS: PaymentMethodOption[] =
  CONFIGURED_OPTIONS.length > 0 ? CONFIGURED_OPTIONS : [KAKAOPAY_OPTION];

/** 결제 화면·이어서 결제·재배송비 결제가 처음 고른 상태로 두는 결제수단(선택지의 첫 번째). */
export const DEFAULT_PAYMENT_METHOD: PortonePaymentMethod = PAYMENT_METHOD_OPTIONS[0].method;

export function paymentButtonLabel(method: PortonePaymentMethod): string {
  if (method === 'naverpay') return '네이버페이로 결제하기';
  if (method === 'card') return '카드로 결제하기';
  return '카카오페이로 결제하기';
}
