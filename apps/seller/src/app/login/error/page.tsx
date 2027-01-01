import { CenterCard } from '@/components/CenterCard';
import { CARD_BUTTON, HINT } from '@/components/form-parts';
import { describeSignInError } from '@/lib/seller-invite';
import { ButtonLink } from '../../../components/Button';

export const dynamic = 'force-dynamic';

// Auth.js 로그인 오류 화면(pages.error). 로그인 거절(AccessDenied)과 초대 가입 실패 사유를 한국어로 안내한다.
export default async function SignInErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { error } = await searchParams;
  const notice = describeSignInError(Array.isArray(error) ? error[0] : error);

  return (
    <CenterCard>
      <div className="flex flex-col gap-4">
        <h3 className="m-0 text-[22px] leading-[1.4] font-extrabold">{notice.title}</h3>
        <p className={HINT}>{notice.message}</p>
        <ButtonLink href="/login" variant="outline" className={CARD_BUTTON}>
          로그인 화면으로
        </ButtonLink>
      </div>
    </CenterCard>
  );
}
