// PortOne 결제를 읽는 자리는 CANCELLED를 읽으면 그 사실을 남겨야 한다(#829 2차 검토). 읽고도 남기지 않으면 취소 전에
// 읽은 PAID 응답이 늦게 와 취소된 결제를 확정한다. 새 조회는 파일마다 있는 공용 함수를 거치게, 직접 호출 수를 고정한다.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');

// 공용 함수가 아닌 직접 호출은 이유가 있을 때만 늘린다.
const DIRECT_CALLS: Record<string, string[]> = {
  'payments/payments.service.ts': [
    'readProviderPayment: 공용 함수',
    'lookupProviderStatus: 부분 취소·분쟁 기록에 넣을 상태 조회. CANCELLED면 closeProviderCancelledOrder로 남긴다',
    'getOrderReceipt: 결제 기록이 있는 주문의 영수증 주소만 읽는다. 상태를 쓰지 않는다',
  ],
  'payments/payment-finalization.service.ts': ['readProviderPayment: 공용 함수'],
  'payments/order-charge-payment.service.ts': ['readProviderPayment: 공용 함수'],
  'payments/payment-refund.service.ts': [
    'isProviderCancelled: CANCELLED면 결제 문서를 CANCELLED로 완료한다',
    'reconcileUncertainRefund: CANCELLED면 결제 문서를 CANCELLED로 완료한다',
  ],
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

it('PortOne 결제 조회는 취소를 남기는 공용 함수나 이유가 적힌 자리에서만 한다', () => {
  const found = Object.fromEntries(
    sourceFiles(SRC)
      .map((path) => [
        relative(SRC, path).replaceAll('\\', '/'),
        readFileSync(path, 'utf8').match(/portone\.getPayment\(/g)?.length ?? 0,
      ])
      .filter(([, count]) => count !== 0),
  );

  expect(found).toEqual(
    Object.fromEntries(Object.entries(DIRECT_CALLS).map(([file, calls]) => [file, calls.length])),
  );
});
