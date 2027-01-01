import type { Metadata } from 'next';
import { AppIcon, CenterCard, KAKAO_BUTTON } from '@/components/CenterCard';
import { CARD_BUTTON, HINT } from '@/components/form-parts';
import { isInviteTokenFormat } from '@/lib/seller-invite';
import { Button, ButtonLink } from '../../../components/Button';
import { startInviteSignup } from './actions';

export const dynamic = 'force-dynamic';

// 초대 링크는 받은 사람만 쓰는 1회용 주소다. 검색에 남기지 않고, 다른 사이트로 주소를 넘기지 않는다.
export const metadata: Metadata = {
  title: '판매자 초대',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = isInviteTokenFormat(token);

  return (
    <CenterCard>
      <div className="mb-5 flex flex-col items-center gap-3">
        <AppIcon />
        {/* 제목 끝 글자만 아랫줄에 남지 않게 낱말 단위로 끊고 두 줄 길이를 맞춘다. */}
        <h3 className="m-0 text-center text-[24px] leading-[1.35] font-extrabold text-balance">
          {valid ? '그린러브 판매자로 초대받았어요' : '초대 링크를 확인할 수 없어요'}
        </h3>
      </div>

      {valid ? (
        <div className="flex flex-col gap-4">
          <p className={HINT}>
            아래 버튼을 눌러 카카오로 로그인하면 판매자 계정이 만들어지고, 이어서 사업자 정보를
            입력하게 돼요.
          </p>
          <p className={HINT}>
            · 초대 링크는 한 번만 쓸 수 있고, 받은 뒤 72시간이 지나면 만료돼요.
            <br />· 초대받은 이메일을 쓰는 카카오 계정으로 로그인해 주세요.
            <br />· 이미 고객으로 쓰는 카카오 계정은 판매자로 바꿀 수 없어요. 다른 카카오 계정으로
            가입해 주세요.
          </p>
          <form action={startInviteSignup.bind(null, token)}>
            <Button type="submit" className={KAKAO_BUTTON}>
              카카오로 판매자 가입하기
            </Button>
          </form>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className={HINT}>
            링크 주소가 잘렸거나 잘못된 초대예요. 관리자에게 새 초대 링크를 요청해 주세요.
          </p>
          <ButtonLink href="/login" variant="outline" className={CARD_BUTTON}>
            로그인 화면으로
          </ButtonLink>
        </div>
      )}
    </CenterCard>
  );
}
