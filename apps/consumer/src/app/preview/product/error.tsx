'use client';

/**
 * 미리보기를 그리다 오류가 났을 때. 손님용 오류 화면(app/error.tsx)은 로그인 조회가 필요한 머리와 홈 링크가 있어
 * 판매자 앱의 틀 안에서는 쓰지 않는다. 다시 그리면 준비 신호를 다시 보내 지금 값을 받는다.
 */
export default function ProductPreviewError({ retry }: { error: Error; retry: () => void }) {
  return (
    <main
      role="alert"
      className="flex min-h-[calc(100dvh-64px)] flex-col items-center justify-center gap-3 px-5 text-center"
      style={{ color: 'var(--color-text-secondary)' }}
    >
      <p className="m-0">미리보기를 그리지 못했어요</p>
      <button
        type="button"
        onClick={retry}
        className="min-h-11 cursor-pointer rounded-lg border-0 bg-card px-5 text-base"
        style={{ color: 'var(--color-primary-dark)', fontWeight: 'var(--fw-bold)' }}
      >
        다시 보기
      </button>
    </main>
  );
}
