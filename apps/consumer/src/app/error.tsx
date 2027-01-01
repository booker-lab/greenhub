'use client';

import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { Button, ButtonLink } from '@/components/Button';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import { TITLE_STYLE } from '@/components/PageFrame';
import SiteHeader from '@/components/SiteHeader';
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

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;

// 화면을 그리다 런타임 오류가 났을 때 Next 기본(영어) 오류 화면 대신 보여주는 안내 화면.
// 오류 메시지·스택은 손님에게 보이지 않게 하고, 서버 기록과 맞춰볼 digest만 작게 보여준다.
export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <div data-pc-layout="wide">
      <title>잠시 문제가 생겼어요</title>
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <div className="mx-auto flex max-w-[600px] flex-col items-center px-5 py-16 text-center pc:py-24">
        <EmptyStateIcon icon={TriangleAlert} />
        <h1 className="m-0 mt-5 text-[26px] leading-[1.35] pc:text-[34px]" style={TITLE_STYLE}>
          잠시 문제가 생겼어요
        </h1>
        <p className="m-0 mt-2" style={SECONDARY}>
          화면을 불러오는 중에 문제가 생겼어요.
          <br />
          잠시 뒤 다시 시도해 주세요.
        </p>
        <div className="mt-7 flex w-full max-w-[320px] flex-col gap-2">
          {/* retry는 서버 데이터를 다시 받아 화면을 다시 그린다(reset은 다시 그리기만 한다) */}
          <Button type="button" className="min-h-14 w-full text-[17px]" onClick={() => retry()}>
            다시 시도
          </Button>
          <ButtonLink
            variant="secondary"
            className="min-h-[50px] w-full text-base"
            render={<Link href="/" />}
          >
            홈으로 가기
          </ButtonLink>
        </div>
        <p className="m-0 mt-7 text-sm" style={SECONDARY}>
          계속 같은 화면이 나오면 고객센터로 연락해 주세요.
          <br />
          <a
            href={PUBLIC_BUSINESS_INFO.phoneHref}
            className="inline-flex min-h-11 items-center tabular-nums"
            style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
          >
            {PUBLIC_BUSINESS_INFO.phone}
          </a>
          <br />
          {/* 상담 시간은 전화번호와 다른 줄에 쓰고, 괄호 묶음("(점심시간 …)")은 통째로 넘긴다(MY 고객센터 줄과 같은 표기). */}
          상담 시간 {supportHoursMain}
          {supportHoursNote && (
            <>
              {' '}
              <span style={{ whiteSpace: 'nowrap' }}>{supportHoursNote}</span>
            </>
          )}
        </p>
        {error.digest ? (
          <p className="m-0 mt-2 text-sm" style={SECONDARY}>
            오류 번호 {error.digest}
          </p>
        ) : null}
      </div>
    </div>
  );
}
