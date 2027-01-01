'use client';

import { useSession } from 'next-auth/react';
import { runAdminCommandWithBody } from './useAdmin.list';

/** 관리자의 운영 기록 닫기 명령. reload는 닫은 뒤 처리할 일을 다시 읽는다. */
export function useAdminIssueCommands(reload: () => Promise<string | null>) {
  const { data: session } = useSession();
  const token = session?.user.accessToken;
  const resolveIssue = ({ path, init }: { path: string; init: RequestInit }) =>
    runAdminCommandWithBody(token, path, init, reload);
  return { resolveIssue };
}
