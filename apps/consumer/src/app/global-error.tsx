'use client';

import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';

// 상담 시간 "09:00~18:00 (점심시간 12:00~13:00)"을 첫 괄호 앞뒤로 나눈다. 괄호가 없으면 한 덩어리로 쓴다.
const supportHoursNoteStart = PUBLIC_BUSINESS_INFO.supportHours.indexOf(' (');
const supportHoursMain =
  supportHoursNoteStart > 0
    ? PUBLIC_BUSINESS_INFO.supportHours.slice(0, supportHoursNoteStart)
    : PUBLIC_BUSINESS_INFO.supportHours;
const supportHoursNote =
  supportHoursNoteStart > 0
    ? PUBLIC_BUSINESS_INFO.supportHours.slice(supportHoursNoteStart + 1)
    : '';

// 루트 layout까지 실패했을 때 쓰는 최후의 오류 화면. root layout·Providers·전역 CSS가 없으므로
// html/body를 직접 그리고, 색은 globals.css의 소비자 토큰 값을 그대로 옮겨 인라인으로 쓴다.
// 오류 메시지·스택은 보여주지 않고 digest만 작게 보여준다.
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="ko">
      <body
        style={{
          margin: 0,
          backgroundColor: '#FBF3EC',
          color: '#2A2420',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        <title>잠시 문제가 생겼어요</title>
        <main
          style={{
            maxWidth: 600,
            margin: '0 auto',
            padding: '64px 20px',
            textAlign: 'center',
            wordBreak: 'keep-all',
          }}
        >
          <h1 style={{ fontSize: 26, lineHeight: 1.35, margin: '0 0 8px' }}>
            잠시 문제가 생겼어요
          </h1>
          <p style={{ fontSize: 16, lineHeight: 1.55, color: '#6B5B51', margin: '0 0 28px' }}>
            화면을 불러오는 중에 문제가 생겼어요.
            <br />
            잠시 뒤 다시 시도해 주세요.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              minHeight: 56,
              padding: '0 32px',
              border: 'none',
              borderRadius: 12, // --corner
              backgroundColor: '#1F5B3C', // --primary
              color: '#FFFFFF',
              fontSize: 17,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            다시 시도
          </button>
          <p style={{ margin: '16px 0 0' }}>
            {/* 루트 layout이 깨진 상태라 클라이언트 이동 대신 전체 새로고침 링크를 쓴다 */}
            <a
              href="/"
              style={{
                alignItems: 'center',
                color: '#2A2420',
                display: 'inline-flex',
                fontSize: 16,
                minHeight: 44,
              }}
            >
              홈으로 가기
            </a>
          </p>
          <p style={{ fontSize: 15, color: '#6B5B51', margin: '24px 0 0' }}>
            계속 같은 화면이 나오면 고객센터로 연락해 주세요.
            <br />
            <a href={PUBLIC_BUSINESS_INFO.phoneHref} style={{ color: '#2A2420', fontWeight: 700 }}>
              {PUBLIC_BUSINESS_INFO.phone}
            </a>
            <br />
            {/* 상담 시간은 전화번호와 다른 줄에 쓰고, 괄호 묶음은 통째로 넘긴다(앱 안 오류 화면과 같은 표기). */}
            상담 시간 {supportHoursMain}
            {supportHoursNote && (
              <>
                {' '}
                <span style={{ whiteSpace: 'nowrap' }}>{supportHoursNote}</span>
              </>
            )}
          </p>
          {error.digest ? (
            <p style={{ fontSize: 15, color: '#6B5B51', margin: '12px 0 0' }}>
              오류 번호 {error.digest}
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
