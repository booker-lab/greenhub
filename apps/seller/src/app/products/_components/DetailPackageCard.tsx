'use client';

import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import { Button } from '../../../components/Button';
import { ConfirmModal } from '../../../components/ConfirmModal';
import { DetailPackageFileButton } from '../../../components/DetailPackageFileButton';
import { HINT, INNER_BOX } from '../../../components/form-parts';
import { copyText } from '../../../lib/clipboard';
import {
  DETAIL_PACKAGE_FAILED_TITLE,
  DETAIL_PACKAGE_UNCHANGED,
} from '../../../lib/detail-package-file';
import { FieldCard } from './FormPrimitives';
import type { DetailPackageImport } from './useDetailPackageImport';

const TEXT = 'm-0 text-sm break-keep [overflow-wrap:anywhere]';
const SUB = `${HINT} [overflow-wrap:anywhere]`;
const STEP_LABEL = { reading: '파일 읽는 중', uploading: '사진 올리는 중' } as const;

/** 회차 화면에 붙여 넣을 한마디. 상품에는 저장되지 않는다. */
function RoundNote({ text }: { text: string }) {
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  return (
    <div className={`${INNER_BOX} flex w-full flex-col gap-2`}>
      <p className={SUB}>
        이번 회차 한마디는 회차에 들어가요. 복사해서 회차 화면의 이 상품 칸에 붙여 넣어 주세요.
      </p>
      <div className="flex flex-row items-center justify-between gap-2.5">
        <p className={TEXT}>{text}</p>
        <Button
          variant="outline-gray"
          className="h-11 shrink-0 rounded-[14px]"
          aria-label="이번 회차 한마디 복사"
          onClick={async () =>
            setResult((await copyText(text)) === 'failed' ? 'failed' : 'copied')
          }
        >
          복사
        </Button>
      </div>
      <p role="status" className={result ? SUB : 'sr-only'}>
        {result === 'copied' && '복사했어요.'}
        {result === 'failed' && '복사하지 못했어요. 글을 길게 눌러 복사해 주세요.'}
      </p>
    </div>
  );
}

/** 상품 등록과 상세페이지 채우기 화면의 상세페이지 파일 불러오기. 파일을 고르지 않으면 폼에 아무 영향이 없다. */
export function DetailPackageCard({ detailPackage }: { detailPackage: DetailPackageImport }) {
  // 사진을 올리는 데 필요한 Firebase 로그인을 미리 해 둔다. 화면에 사진 칸이 있는지에 기대지 않는다.
  useFirebaseReady();
  const { data: session } = useSession();
  const { step, busy, failure, done, undone, asking } = detailPackage;
  return (
    <FieldCard label="상세페이지 파일">
      <div className="flex flex-col items-start gap-3">
        <p className={SUB}>
          따로 만든 상세페이지 파일로 사진과 글을 한 번에 채워요. 저장하기 전에 고칠 수 있어요.
        </p>
        <DetailPackageFileButton
          onPick={detailPackage.pick}
          disabled={busy}
          label={step ? STEP_LABEL[step] : undefined}
        />
        {failure && (
          <Alert variant="destructive" role="alert" className="w-full">
            <AlertTitle>{DETAIL_PACKAGE_FAILED_TITLE}</AlertTitle>
            <AlertDescription>
              <p className={TEXT}>
                {failure.message} {DETAIL_PACKAGE_UNCHANGED}
              </p>
              {failure.details.length > 0 && (
                <ul className="m-0 pl-4 [overflow-wrap:anywhere]">
                  {failure.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </AlertDescription>
          </Alert>
        )}
        {/* 늘 그려 두어야 글이 바뀔 때 스크린리더가 읽는다. */}
        <div role="status" className={done || undone ? 'flex flex-col gap-1' : 'sr-only'}>
          {done && (
            <>
              <p className={`${TEXT} font-bold`}>{done.title}을 불러왔어요.</p>
              <p className={TEXT}>채운 칸: {done.filled.join(', ')}</p>
              {done.notes.map((note) => (
                <p key={note} className={SUB}>
                  {note}
                </p>
              ))}
              <p className={SUB}>아직 저장하지 않았어요. 아래를 확인하고 저장해 주세요.</p>
            </>
          )}
          {undone && <p className={TEXT}>불러오기 전으로 되돌렸어요.</p>}
        </div>
        {done && (
          <div className="flex w-full flex-col items-start gap-3">
            <Button
              variant="outline-gray"
              className="h-11 rounded-[14px]"
              disabled={busy}
              onClick={detailPackage.undo}
            >
              불러오기 전으로 되돌리기
            </Button>
            {done.roundNote && <RoundNote key={done.title} text={done.roundNote} />}
            {done.hasVarietyText && (
              <p className={SUB}>
                꽃 소개와 키우는 법은 품종 도감에 들어가요. 이 상품을 저장한 뒤 품종 도감에서 같은
                파일을 한 번 더 불러와 주세요.{' '}
                {session?.user.role === 'admin' && (
                  <Link href="/admin/varieties" className="font-bold text-foreground underline">
                    품종 도감 열기
                  </Link>
                )}
              </p>
            )}
          </div>
        )}
      </div>
      <ConfirmModal
        opened={asking !== null}
        title="다른 꽃의 파일일 수 있어요"
        message={
          asking
            ? `지금 상품명: ${asking.productName}\n파일의 꽃 이름: ${asking.fileName}\n\n불러오면 사진과 글이 파일의 것으로 바뀌어요. 상품명은 그대로예요.`
            : ''
        }
        confirmLabel="그래도 불러오기"
        cancelLabel="취소"
        confirmColor="brand"
        onConfirm={detailPackage.confirm}
        onClose={detailPackage.cancel}
      />
    </FieldCard>
  );
}
