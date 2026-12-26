'use client';

import { useSession } from 'next-auth/react';
import { Fragment, type ReactNode, useState } from 'react';

/**
 * 로그인한 손님이 다른 사람으로 바뀌면 안의 화면을 새로 띄운다. 화면마다 든 입력값·열린 창·읽어 둔 주문은 앞 손님의
 * 것이라, 하나씩 비우면 빠지는 것이 생긴다. 로그인이 끝난 것만으로는 새로 띄우지 않아, 같은 계정으로 다시 로그인하면
 * 적던 것이 그대로 남는다(로그인이 없는 동안 무엇을 가릴지는 각 화면이 정한다).
 */
export default function AccountBoundary({ children }: { children: ReactNode }) {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [account, setAccount] = useState({ userId, screen: 0 });
  // 그리는 도중에 바꿔, 앞 손님의 화면이 새 로그인으로 한 번도 그려지지 않게 한다.
  if (userId && userId !== account.userId) {
    setAccount({ userId, screen: account.userId ? account.screen + 1 : account.screen });
  }
  return <Fragment key={account.screen}>{children}</Fragment>;
}
