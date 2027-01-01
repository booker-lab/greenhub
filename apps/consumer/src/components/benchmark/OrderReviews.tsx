'use client';

import {
  type OwnReview,
  REVIEW_HIDE_REASON_LABELS,
  REVIEW_PHOTO_MAX_COUNT,
  REVIEW_TEXT_MAX_LENGTH,
} from '@greenhub/shared';
import { Textarea } from '@greenhub/ui/components/textarea';
import { cn } from '@greenhub/ui/lib/utils';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { LoadingButton } from '@/components/LoadingButton';
import { SECTION_TITLE, TITLE_STYLE } from '@/components/PageFrame';
import LoadState from '@/components/LoadState';
import { HideOnErrorImage } from '@/components/ResilientImage';
import { useOrderReviews } from '@/hooks/useBenchmark';
import {
  BenchmarkApiError,
  createReview,
  deleteReview,
  uploadReviewPhotos,
} from '@/lib/benchmark-api';
import { hiddenReviewNotice } from '@/lib/benchmark-format';
import { canAddReviewPhotos, selectReviewPhotos } from '@/lib/review-photo';
import { encodeReviewPhoto, ReviewPhotoEncodeError } from '@/lib/review-photo-encode';
import { ReviewPhotoStrip } from './ReviewPhotos';

// MY 주문 상세의 후기: 쓰기(별점·글·사진 3장까지), 쓴 후기에 사진 더하기, 내 후기 지우기.
// 쓰기는 로그인한 본인의 배송 완료 주문에서만 열린다(서버도 같은 조건을 다시 확인한다).

function errorText(cause: unknown, fallback: string): string {
  if (cause instanceof BenchmarkApiError || cause instanceof ReviewPhotoEncodeError)
    return cause.message;
  return fallback;
}

async function encodeAll(files: File[]): Promise<Blob[]> {
  // 휴대폰 메모리를 아끼려고 한 장씩 줄인다.
  const blobs: Blob[] = [];
  for (const file of files) blobs.push(await encodeReviewPhoto(file));
  return blobs;
}

/** 사진 고르기 버튼과 고른 사진 미리보기. */
function PhotoPicker({
  files,
  existingCount,
  disabled,
  onChange,
  onMessage,
}: {
  files: File[];
  existingCount: number;
  disabled?: boolean;
  onChange: (files: File[]) => void;
  onMessage: (message: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);
  const total = existingCount + files.length;

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviews(urls);
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [files]);

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    const { accepted, message } = selectReviewPhotos(total, picked, REVIEW_PHOTO_MAX_COUNT);
    onMessage(message);
    if (accepted.length > 0) onChange([...files, ...accepted]);
  };

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={pick}
      />
      <div className="flex flex-wrap items-center justify-start gap-1.5">
        {previews.map((url, index) => (
          <div key={url} style={{ position: 'relative' }}>
            <HideOnErrorImage
              src={url}
              alt={`고른 사진 ${index + 1}`}
              width={72}
              height={72}
              style={{
                borderRadius: 'var(--photo-radius)',
                height: 72,
                objectFit: 'cover',
                width: 72,
              }}
            />
            <Button
              size="compact-xs"
              variant="ghost"
              className="bg-white font-bold text-primary hover:bg-white"
              aria-label={`고른 사진 ${index + 1} 빼기`}
              onClick={() => onChange(files.filter((_, i) => i !== index))}
              style={{ position: 'absolute', right: 2, top: 2 }}
            >
              ✕
            </Button>
          </div>
        ))}
        {total < REVIEW_PHOTO_MAX_COUNT && (
          <Button
            variant="secondary"
            size="compact-sm"
            className="font-bold"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            사진 고르기 ({total}/{REVIEW_PHOTO_MAX_COUNT})
          </Button>
        )}
      </div>
    </div>
  );
}

function ReviewForm({
  orderId,
  productId,
  productName,
  token,
  onDone,
}: {
  orderId: string;
  productId: string;
  productName: string;
  token: string;
  onDone: (review: OwnReview, notice: string | null) => void;
}) {
  const [rating, setRating] = useState(5);
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async () => {
    setSending(true);
    setError(null);
    let created: OwnReview;
    try {
      created = {
        ...(await createReview(orderId, token, { productId, rating, text: text.trim() })),
        hidden: false,
      };
    } catch (e) {
      setError(errorText(e, '후기를 남기지 못했어요. 잠시 후 다시 시도해 주세요.'));
      setSending(false);
      return;
    }
    if (photos.length === 0) {
      onDone(created, null);
      return;
    }
    try {
      onDone(await uploadReviewPhotos(created.id, token, await encodeAll(photos)), null);
    } catch (e) {
      // 글은 이미 남았다. 사진은 쓴 후기에서 다시 더할 수 있다.
      onDone(created, `후기는 남겼어요. 사진은 올리지 못했어요. ${errorText(e, '사진을 다시 골라 올려 주세요.')}`);
    }
  };

  return (
    <div className="mt-2.5 flex flex-col gap-1.5">
      {/* biome-ignore lint/a11y/useSemanticElements: fieldset은 브라우저 기본 테두리·여백이 붙어 div에 역할을 준다. */}
      <div
        className="flex flex-wrap items-center justify-start gap-0.5"
        role="group"
        aria-label={`${productName} 별점`}
      >
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={rating === value}
            aria-label={`${value}점`}
            onClick={() => setRating(value)}
            style={{
              background: 'transparent',
              border: 0,
              color: value <= rating ? 'var(--color-primary)' : 'var(--color-border)',
              cursor: 'pointer',
              fontSize: 26,
              height: 'var(--touch-target)',
              padding: 0,
              width: 36,
            }}
          >
            ★
          </button>
        ))}
      </div>
      <Textarea
        aria-label={`${productName} 후기`}
        placeholder="꽃 상태, 크기, 포장은 어땠나요?"
        maxLength={REVIEW_TEXT_MAX_LENGTH}
        autosize
        minRows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <PhotoPicker
        files={photos}
        existingCount={0}
        disabled={sending}
        onChange={setPhotos}
        onMessage={setError}
      />
      {error && (
        <p role="alert" className="m-0 text-sm" style={{ color: 'var(--color-danger)' }}>
          {error}
        </p>
      )}
      <LoadingButton loading={sending} disabled={text.trim().length < 5} onClick={submit}>
        후기 남기기
      </LoadingButton>
    </div>
  );
}

/** 이미 쓴 후기: 숨김 안내, 사진, 사진 더하기, 지우기. */
function WrittenReview({
  review,
  productName,
  token,
  onChange,
  onDeleted,
}: {
  review: OwnReview;
  productName: string;
  token: string;
  onChange: (review: OwnReview) => void;
  onDeleted: () => void;
}) {
  const [adding, setAdding] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const existing = review.photoUrls?.length ?? 0;

  const upload = async () => {
    setBusy(true);
    setMessage(null);
    try {
      onChange(await uploadReviewPhotos(review.id, token, await encodeAll(adding)));
      setAdding([]);
    } catch (e) {
      setMessage(errorText(e, '사진을 올리지 못했어요. 잠시 후 다시 시도해 주세요.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`${productName} 후기를 지울까요? 사진도 함께 지워져요.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      await deleteReview(review.id, token);
      onDeleted();
    } catch (e) {
      setMessage(errorText(e, '후기를 지우지 못했어요. 잠시 후 다시 시도해 주세요.'));
      setBusy(false);
    }
  };

  return (
    <div className="mt-1 flex flex-col gap-1.5">
      {review.hidden && (
        <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {hiddenReviewNotice(
            review.hiddenReasonCode ? REVIEW_HIDE_REASON_LABELS[review.hiddenReasonCode] : null,
          )}
        </p>
      )}
      <ReviewPhotoStrip urls={review.photoUrls} label={productName} />
      {canAddReviewPhotos(review, REVIEW_PHOTO_MAX_COUNT) && (
        <PhotoPicker
          files={adding}
          existingCount={existing}
          disabled={busy}
          onChange={setAdding}
          onMessage={setMessage}
        />
      )}
      <div className="flex flex-wrap items-center justify-start gap-2.5">
        {adding.length > 0 && (
          <LoadingButton size="compact-sm" loading={busy} onClick={upload}>
            사진 {adding.length}장 올리기
          </LoadingButton>
        )}
        <Button
          size="compact-sm"
          variant="subtle-destructive"
          className="font-bold"
          disabled={busy}
          onClick={remove}
        >
          후기 지우기
        </Button>
      </div>
      {message && (
        <p role="alert" className="m-0 text-sm" style={{ color: 'var(--color-danger)' }}>
          {message}
        </p>
      )}
    </div>
  );
}

export default function OrderReviews({
  orderId,
  token,
  items,
}: {
  orderId: string;
  token: string;
  items: Array<{ id: string; productId: string; productName: string }>;
}) {
  // 이 화면에서 쓰거나 지운 후기. 지운 것은 null이고, 없으면 읽어 온 후기를 쓴다.
  const [changed, setChanged] = useState<Record<string, OwnReview | null>>({});
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [notice, setNotice] = useState<Record<string, string>>({});

  // 이미 쓴 후기를 읽기 전에는 "후기 쓰기"를 보이지 않는다. 읽지 못하면 다시 시도하게 한다.
  const { reviews, load } = useOrderReviews(orderId, token);

  const save = (productId: string, review: OwnReview | null) =>
    setChanged((current) => ({ ...current, [productId]: review }));

  return (
    <div
      className="p-4"
      style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
    >
      <p className={cn(SECTION_TITLE, 'mb-2.5')} style={TITLE_STYLE}>
        후기
      </p>
      <LoadState load={load} className="py-2">
        <div className="flex flex-col gap-3">
          {items.map((item) => {
            const review =
              item.productId in changed
                ? changed[item.productId]
                : reviews?.find(({ productId }) => productId === item.productId);
            return (
              <div key={item.id}>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p className="m-0 min-w-0 flex-[1_1_8em] text-sm font-bold">{item.productName}</p>
                  {review ? (
                    <p
                      className="m-0 text-sm font-bold"
                      style={{ color: 'var(--color-primary-dark)' }}
                    >
                      ★ {review.rating} 남김
                    </p>
                  ) : (
                    <Button
                      size="compact-sm"
                      variant="secondary"
                      className="font-bold"
                      onClick={() =>
                        setOpenForm(openForm === item.productId ? null : item.productId)
                      }
                    >
                      후기 쓰기
                    </Button>
                  )}
                </div>
                {review && (
                  <WrittenReview
                    review={review}
                    productName={item.productName}
                    token={token}
                    onChange={(next) => save(item.productId, next)}
                    onDeleted={() => {
                      save(item.productId, null);
                      setNotice(({ [item.productId]: _old, ...rest }) => rest);
                    }}
                  />
                )}
                {!review && openForm === item.productId && (
                  <ReviewForm
                    orderId={orderId}
                    productId={item.productId}
                    productName={item.productName}
                    token={token}
                    onDone={(created, message) => {
                      save(item.productId, created);
                      setOpenForm(null);
                      if (message)
                        setNotice((current) => ({ ...current, [item.productId]: message }));
                    }}
                  />
                )}
                {notice[item.productId] && (
                  <p
                    role="status"
                    className="m-0 mt-1 text-sm"
                    style={{ color: 'var(--color-text-secondary)' }}
                  >
                    {notice[item.productId]}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </LoadState>
    </div>
  );
}
