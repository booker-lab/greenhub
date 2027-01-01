import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

// 카카오톡 안에서 결제한 아이폰 손님은 사파리로 돌아올 수 있다. 사파리에는 로그인이 없어 결과 대신 로그인 화면이 뜬다.
const ORIGIN = 'https://shop.example.test';
const plain = (type) => ({ children, className }) => ({ type, props: { className, children } });

function openLogin(params, { signedIn = false } = {}) {
  globalThis.window = { location: { origin: ORIGIN, href: `${ORIGIN}/login` } };
  const { load, mount } = createRenderer({
    '@greenhub/ui/components/alert': { Alert: plain('div'), AlertDescription: plain('div') },
    '@greenhub/ui/components/field': { FieldLabel: plain('label') },
    '@greenhub/ui/components/input': { Input: plain('input') },
    '@greenhub/ui/components/password-input': { PasswordInput: plain('input') },
    'next/link': { default: plain('a') },
    'next/navigation': {
      useRouter: () => ({ replace() {} }),
      useSearchParams: () => new URLSearchParams(params),
    },
    'next-auth/react': {
      signIn: async () => ({}),
      useSession: () =>
        signedIn
          ? { data: { user: { role: 'consumer' } }, status: 'authenticated' }
          : { data: null, status: 'unauthenticated' },
    },
    '@/components/Button': { Button: plain('button') },
    '@/components/LoadingButton': { LoadingButton: plain('button') },
    '@/hooks/useCart': { useCart: () => ({ items: [] }) },
    '@/lib/acquisition': { captureAcquisition() {} },
    '@/lib/features': { isFeatureOn: () => true },
    './_inapp-guide': { InAppLoginCard: () => null, InAppLoginNote: () => null },
  });
  const { LoginForm } = load('@/app/login/_form');
  const view = mount(LoginForm, { showCredentials: false });
  view.start();
  return view
    .nodes()
    .filter((node) => node.type === 'p')
    .map((node) => ({ role: node.props.role, text: node.text }));
}

const RESULT = '로그인하면 결제 결과를 볼 수 있어요. 결과를 보기 전에는 다시 결제하지 마세요.';

test('결제하고 돌아온 손님에게 결과를 볼 곳을 먼저 말한다', () => {
  for (const callbackUrl of [
    '/order/success?paymentId=o1',
    `${ORIGIN}/order/success?paymentId=o1`,
    '/mypage/orders/o1?paymentId=charge-1',
  ]) {
    assert.deepEqual(openLogin({ callbackUrl }), [{ role: 'status', text: RESULT }], callbackUrl);
  }
});

// 앞선 시도가 결제됐는데 결과를 모른 채 다시 시도했다가 취소하면, 결제된 주문도 실패 표시를 달고 돌아온다.
test('실패·취소 표시를 달고 돌아와도 결제가 안 됐다고 말하지 않는다', () => {
  for (const callbackUrl of [
    '/order/success?paymentId=o1&code=PAY_PROCESS_CANCELED',
    '/mypage/orders/o1?paymentId=charge-1&code=FAILURE_TYPE_PG',
  ]) {
    assert.deepEqual(openLogin({ callbackUrl }), [{ role: 'status', text: RESULT }], callbackUrl);
  }
});

test('로그인이 만료된 채 결제 결과를 열어도 결제 안내가 앞선다', () => {
  assert.deepEqual(openLogin({ callbackUrl: '/order/success?paymentId=o1', reason: 'expired' }), [
    { role: 'status', text: RESULT },
  ]);
});

test('카카오 로그인이 실패하면 실패를 먼저 말하고, 결제와 상관없는 길에는 결제 안내가 없다', () => {
  const failed = openLogin({ callbackUrl: '/order/success?paymentId=o1', error: 'AccessDenied' });
  assert.equal(failed.length, 1);
  assert.equal(failed[0].role, 'alert');
  assert.match(failed[0].text, /카카오 로그인을 마치지 못했어요/);

  assert.deepEqual(openLogin({ callbackUrl: '/cart' }), [
    { role: 'status', text: '주문하려면 로그인이 필요해요.' },
  ]);
  assert.deepEqual(openLogin({ callbackUrl: '/mypage/orders/o1' }), []);
  assert.deepEqual(openLogin({ callbackUrl: '/order/success?paymentId=o1' }, { signedIn: true }), []);
});
