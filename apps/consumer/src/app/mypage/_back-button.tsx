'use client';

import { useRouter } from 'next/navigation';
import { BackButton } from '@/components/PageFrame';
import { MYPAGE_BACK_FALLBACK_HREF, resolveMyPageBack } from './_back';

// MY 하위 화면의 화면 안 뒤로가기 버튼. PC에서도 머리 아래에 "뒤로"로 남는다.
// 직접 들어와 돌아갈 기록이 없으면 MY로 간다. 갈 곳이 정해진 화면(주문 상세 등)은 onBack을 준다.
export function MyPageBackButton({
  onBack,
  disabled,
  overPhoto,
}: {
  onBack?: () => void;
  /** 결제·취소를 처리하는 동안 화면을 벗어나지 않게 막는다. */
  disabled?: boolean;
  /** 휴대폰에서 사진 위에 얹는 흰 원 버튼 */
  overPhoto?: boolean;
}) {
  const router = useRouter();
  const goBack = () => {
    if (resolveMyPageBack(window.history.length) === 'back') router.back();
    else router.replace(MYPAGE_BACK_FALLBACK_HREF);
  };
  return (
    <BackButton
      label="뒤로 가기"
      inline
      overPhoto={overPhoto}
      disabled={disabled}
      onClick={onBack ?? goBack}
    />
  );
}
