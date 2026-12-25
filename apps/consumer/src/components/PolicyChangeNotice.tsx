'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PRIVACY_EFFECTIVE_AT_MS, PRIVACY_EFFECTIVE_MONTH_DAY } from '@/lib/privacyPolicyRevision';

// 개인정보처리방침·이용약관 개정(시행일 같음)의 시행 전 안내(docs/specs/legal/consumer-legal-documents.md §11).
// 홈은 빌드 때 정적으로 만들어지므로 서버에서 날짜를 판단하면 빌드 시각에 굳는다. 그래서 브라우저 시각으로
// 시행일(lib/privacyPolicyRevision.ts) 전일 때만 보인다. 첫 HTML에는 없고, 시행 뒤에는 다시 배포하지 않아도 사라진다.

const noticeLinkStyle = {
  alignItems: 'center',
  color: 'var(--color-text)',
  display: 'inline-flex',
  fontSize: 'var(--font-size-sm)',
  minHeight: 'var(--touch-target)',
  textDecoration: 'underline',
  textUnderlineOffset: 3,
} as const;

export default function PolicyChangeNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(Date.now() < PRIVACY_EFFECTIVE_AT_MS);
  }, []);

  if (!visible) return null;

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 12px' }}>
      <Link href="/privacy#changes" style={noticeLinkStyle}>
        개인정보처리방침 개정({PRIVACY_EFFECTIVE_MONTH_DAY} 시행)
      </Link>
      <Link href="/terms#changes" style={noticeLinkStyle}>
        이용약관 개정({PRIVACY_EFFECTIVE_MONTH_DAY} 시행)
      </Link>
    </div>
  );
}
