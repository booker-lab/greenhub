import { SELLER_APP_ORIGIN } from '@greenhub/shared';

// 미리보기(/preview/product)를 열 수 있는 판매자 앱의 출처. next.config.ts의 frame-ancestors와 미리보기 화면이 함께 쓴다.
// 운영은 shared의 고정값만 쓴다. NEXT_PUBLIC_SELLER_APP_ORIGIN은 화면 확인 도구(scripts/visual)가 로컬 주소로 바꿀 때만 쓴다.

// 127.0.0.1·localhost·Tailscale(100.64.0.0/10, *.ts.net)
const LOCAL_HOST =
  /^(?:127\.0\.0\.1|localhost|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)$/;

/** 출처 모양이 아니거나 허용하지 않는 주소면 운영 판매자 앱 출처를 돌려준다. */
export function resolveSellerAppOrigin(configured: string | undefined): string {
  try {
    const { origin, protocol, hostname } = new URL(configured ?? '');
    // frame-ancestors에서 `*`는 여러 주소를 뜻하므로 주소 글자만 받는다.
    const allowed =
      protocol === 'https:'
        ? /^[a-z0-9.-]+$/.test(hostname)
        : protocol === 'http:' && LOCAL_HOST.test(hostname);
    // 경로나 지시어가 섞인 값이 헤더로 나가지 않게 출처 글자와 똑같을 때만 받는다.
    return allowed && origin === configured ? origin : SELLER_APP_ORIGIN;
  } catch {
    return SELLER_APP_ORIGIN;
  }
}

// 브라우저 코드에서도 값이 굳도록 환경 변수 이름을 그대로 적는다.
export const sellerAppOrigin = resolveSellerAppOrigin(process.env.NEXT_PUBLIC_SELLER_APP_ORIGIN);
