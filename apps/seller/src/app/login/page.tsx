import { AppIcon, CenterCard } from '@/components/CenterCard';
import { POST_LOGIN_PARAM, shouldContinueAfterLogin } from '@/lib/admin-landing';
import { safeCallbackPath } from '@/lib/login-callback';
import { LoginForm } from './_form';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    callbackUrl?: string | string[];
    [POST_LOGIN_PARAM]?: string | string[];
  }>;
}) {
  // proxy가 넘긴 돌아갈 경로. 같은 출처 상대 경로만 받고 나머지는 버린다.
  const params = await searchParams;
  const callbackUrl = params.callbackUrl;
  const callbackPath = safeCallbackPath(Array.isArray(callbackUrl) ? callbackUrl[0] : callbackUrl);
  // 카카오 로그인에서 돌아온 경우에만 열자마자 세션을 확인해 이동한다(admin-landing 설명 참고).
  const postLogin = params[POST_LOGIN_PARAM];
  const continueAfterLogin = shouldContinueAfterLogin(
    Array.isArray(postLogin) ? postLogin[0] : postLogin,
  );

  // E2E 헤더 게이트 환경 또는 local pilot runtime에서만 Credentials form을 노출한다.
  // launcher는 local child에서 E2E_TEST를 제거하므로 local marker도 함께 확인한다.
  const showCredentials =
    process.env.E2E_TEST === 'true' ||
    (process.env.GREENHUB_LOCAL_RUNTIME === 'true' && process.env.NODE_ENV !== 'production');

  return (
    <CenterCard>
      <div className="mb-8 flex flex-col items-center gap-3 text-center">
        <AppIcon />
        <h2 className="m-0 font-brand text-[32px] leading-[1.3] font-extrabold text-(--nav-on-text)">
          Green Love
        </h2>
        <p className="m-0 text-base text-muted-foreground">판매자 계정으로 로그인하세요</p>
      </div>

      <LoginForm
        showCredentials={showCredentials}
        callbackPath={callbackPath}
        continueAfterLogin={continueAfterLogin}
      />
    </CenterCard>
  );
}
