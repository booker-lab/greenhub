'use client';

import { Input } from '@greenhub/ui/components/input';
import { Store } from 'lucide-react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { useFirebaseReady } from '@/app/providers';
import { notify } from '@/components/AppToaster';
import { CARD_BUTTON, ERROR_TEXT, FIELD_INPUT, HINT, SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import { SELLER_HOME_PATH } from '@/lib/admin-landing';
import { ApiError, apiJson } from '@/lib/api';
import { logout } from '@/lib/logout';
import { confirmSessionStore } from '@/lib/onboarding-session';
import { useTokenRef } from '@/lib/use-token-ref';
import { Button } from '../../components/Button';
import { Field, FieldLabel } from '../../components/Field';
import {
  ImageReencodeError,
  imageReencodeFailureMessage,
  LOGO_IMAGE_ENCODE,
  reencodeImageToJpeg,
  SOURCE_IMAGE_MAX_BYTES,
} from '../products/_components/image-reencode';

/** 라벨 → 입력칸. 필수면 라벨 뒤에 빨간 *를 붙인다. */
function TextField({
  label,
  required,
  name,
  ...props
}: Omit<React.ComponentProps<'input'>, 'size'> & { label: React.ReactNode; name: string }) {
  const id = `onboarding-${name}`;
  return (
    <Field>
      <FieldLabel htmlFor={id} className="inline-block">
        {label}
        {required && (
          <span aria-hidden="true" className="text-ui-red">
            {' *'}
          </span>
        )}
      </FieldLabel>
      <Input id={id} name={name} required={required} className={FIELD_INPUT} {...props} />
    </Field>
  );
}

export default function OnboardingPage() {
  const { data: session, update } = useSession();
  const router = useRouter();
  // Storage 업로드는 Firebase 로그인이 필요하다. 이 화면에 들어오면 Firebase를 불러와 로그인해 둔다(PERF-5).
  useFirebaseReady();
  const [loading, setLoading] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoPreview, setLogoPreview] = useState('');
  const [error, setError] = useState('');
  // 이 화면에서 방금 만든 가게. 세션에 반영되기 전 다시 저장해 가게가 두 번 생기지 않게 막는다.
  const [createdStoreId, setCreatedStoreId] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);
  // 가게가 이미 있으면 설정 > 사업자 프로필 수정으로 들어온 것 — 처음 등록과 제목·버튼·돌아갈 곳이 다르다.
  // 방금 만든 가게가 세션에 실려도 판매자 화면으로 넘어가기 전까지는 등록 화면을 유지한다.
  const isEdit = !!session?.user.storeId && !createdStoreId;
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const [form, setForm] = useState({
    name: '',
    ceoName: '',
    phone: '',
    address: '',
    businessNumber: '',
    logoUrl: '',
  });

  // 토큰 갱신만으로 매장 정보를 다시 읽어 고치는 중인 프로필을 덮지 않는다(매장이 바뀌면 다시 읽는다).
  const { tokenRef, hasToken } = useTokenRef(session?.user.accessToken);

  useEffect(() => {
    const storeId = session?.user.storeId;
    const token = tokenRef.current;
    if (!storeId || !hasToken || loadFailed) return;
    apiJson<{
      name?: string;
      ceoName?: string;
      phone?: string;
      address?: string;
      businessNumber?: string;
      logoUrl?: string;
    }>(`/stores/${storeId}`, token)
      .then((data) => {
        setForm({
          name: data.name ?? '',
          ceoName: data.ceoName ?? '',
          phone: data.phone ?? '',
          address: data.address ?? '',
          businessNumber: data.businessNumber ?? '',
          logoUrl: data.logoUrl ?? '',
        });
        if (data.logoUrl) setLogoPreview(data.logoUrl);
        setLoaded(true);
      })
      .catch(() => setLoadFailed(true));
  }, [session?.user.storeId, hasToken, tokenRef, loadFailed]);

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('JPG, PNG, WebP 파일만 업로드 가능합니다.');
      return;
    }
    // 저장소 한도(2MB)는 줄인 뒤의 크기로 지킨다(LOGO_IMAGE_ENCODE). 원본은 안전 한도만 본다.
    if (file.size > SOURCE_IMAGE_MAX_BYTES) {
      setError(`로고 파일 크기는 ${SOURCE_IMAGE_MAX_BYTES / (1024 * 1024)}MB 이하만 가능합니다.`);
      return;
    }

    setLogoUploading(true);
    setError('');
    try {
      // Storage SDK는 올릴 때만 불러온다.
      const [{ getDownloadURL, ref, uploadBytes }, storage] = await Promise.all([
        import('firebase/storage'),
        import('@/lib/firebase').then((m) => m.getFirebaseStorage()),
      ]);
      const storageRef = ref(storage, `logos/${session?.user.id ?? 'unknown'}_${Date.now()}`);
      // canvas로 다시 그려 EXIF(촬영 위치 등)를 지운 JPEG만 올린다.
      const jpeg = await reencodeImageToJpeg(file, LOGO_IMAGE_ENCODE);
      await uploadBytes(storageRef, jpeg, { contentType: 'image/jpeg' });
      const url = await getDownloadURL(storageRef);
      setLogoPreview(url);
      setForm((prev) => ({ ...prev, logoUrl: url }));
    } catch (e) {
      setError(
        e instanceof ImageReencodeError
          ? imageReencodeFailureMessage(e.reason)
          : '로고 업로드에 실패했습니다. 다시 시도해주세요.',
      );
    } finally {
      setLogoUploading(false);
    }
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const { name, value } = e.target;
    if (name === 'phone') {
      const digits = value.replace(/\D/g, '').slice(0, 11);
      let formatted = digits;
      if (digits.length > 7)
        formatted = `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
      else if (digits.length > 3) formatted = `${digits.slice(0, 3)}-${digits.slice(3)}`;
      setForm((prev) => ({ ...prev, phone: formatted }));
      return;
    }
    setForm((prev) => ({ ...prev, [name]: value }));
  }

  // 서버 세션에 새 storeId가 실린 것을 확인한 뒤 전체 페이지 이동으로 판매자 화면에 간다.
  // 확인 전에 이동하면 proxy가 storeId 없는 세션으로 보고 /onboarding으로 되돌린다.
  // update({})는 jwt 콜백이 API로 다시 검증하게 하고 갱신된 세션 쿠키를 받는다(클라이언트 값은 쓰지 않는다).
  async function enterSellerHome(storeId: string): Promise<boolean> {
    const confirmed = await confirmSessionStore({ refresh: () => update({}), storeId });
    if (confirmed) window.location.assign(SELLER_HOME_PATH);
    return confirmed;
  }

  async function handleStart() {
    if (!createdStoreId) return;
    setError('');
    setEntering(true);
    if (await enterSellerHome(createdStoreId)) return;
    setEntering(false);
    setError('아직 가게 정보가 반영되지 않았어요. 잠시 후 다시 눌러주세요.');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (createdStoreId) return;
    if (!session?.user.storeId && !form.name) {
      setError('상호명을 입력해주세요.');
      return;
    }
    setError('');
    setLoading(true);

    const storeId = session?.user.storeId;
    const token = session?.user.accessToken;
    if (!token) {
      setError('로그인 정보를 확인해주세요.');
      setLoading(false);
      return;
    }

    const body = JSON.stringify({
      name: form.name,
      ceoName: form.ceoName,
      phone: form.phone,
      address: form.address,
      businessNumber: form.businessNumber || undefined,
      logoUrl: form.logoUrl || undefined,
    });

    try {
      if (!storeId) {
        const data = await apiJson<{ storeId: string }>('/stores', token, {
          method: 'POST',
          body,
        });
        setCreatedStoreId(data.storeId);
        // 이동하는 동안에는 저장 중 상태를 유지한다. 반영을 확인하지 못하면 '시작하기' 안내를 보인다.
        if (await enterSellerHome(data.storeId)) return;
      } else {
        await apiJson(`/stores/${storeId}`, token, { method: 'PATCH', body });
        notify({ color: 'brand', message: '사업자 정보를 저장했어요.' });
        router.push('/settings');
        return;
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '저장에 실패했습니다. 다시 시도해주세요.');
    }
    setLoading(false);
  }

  // 저장된 정보를 읽기 전에는 고치는 양식을 보이지 않는다. 빈 칸으로 저장하면 원래 정보를 지운다.
  if (isEdit && !loaded) {
    return (
      <main className="min-h-dvh bg-frame">
        <PageHeader
          title="사업자 프로필 수정"
          onBack={() => router.push('/settings')}
          containerSize="sm"
        />
        <div className="mx-auto max-w-[720px] px-3.5 pt-1 pb-8">
          {loadFailed ? (
            <ErrorState
              text="사업자 정보를 불러오지 못했어요"
              onRetry={() => setLoadFailed(false)}
              retryLabel="다시 불러오기"
            />
          ) : (
            <LoadingState />
          )}
        </div>
      </main>
    );
  }

  const logo = (
    <div className="flex items-center gap-4">
      <div className="relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-[20px] bg-(--color-surface-muted)">
        {logoPreview ? (
          <Image fill src={logoPreview} alt="로고 미리보기" sizes="80px" className="object-cover" />
        ) : (
          <Store size={32} className="text-muted-foreground" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0">
        <label className="inline-flex min-h-11 cursor-pointer items-center font-bold text-(--color-primary-dark) has-focus-visible:outline-2 has-focus-visible:outline-primary">
          {logoUploading ? '업로드 중...' : '로고 사진 선택'}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={handleLogoUpload}
            disabled={logoUploading}
          />
        </label>
        <p className={HINT}>선택 사항 · JPG, PNG, WebP 권장</p>
      </div>
    </div>
  );

  return (
    // 설정에서 들어온 수정 화면은 다른 화면과 같은 머리 부품을 쓴다. 처음 가입할 때는 가운데 제목 그대로다.
    <main className={`min-h-dvh bg-frame ${isEdit ? '' : 'py-8'}`}>
      {isEdit && (
        <PageHeader
          title="사업자 프로필 수정"
          onBack={() => router.push('/settings')}
          containerSize="sm"
        />
      )}
      <div className="mx-auto max-w-[720px] px-3.5 pt-1 pb-8">
        {!isEdit && (
          <div className="mb-6 flex flex-col items-center gap-1.5 text-center">
            <h2 className="m-0 text-[26px] leading-[1.3] font-extrabold tracking-[-0.03em]">
              사업자 정보 등록
            </h2>
            <p className="m-0 text-base break-keep text-muted-foreground">
              서비스 시작 전 한 번만 입력합니다
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <WorkCard title="가게 로고">
            <div className="mt-3">{logo}</div>
          </WorkCard>

          <WorkCard title="사업자 정보">
            <div className="mt-3 flex flex-col gap-4">
              <TextField
                label="상호명"
                name="name"
                value={form.name}
                onChange={handleChange}
                required
                placeholder="예: 디어 오키드"
              />
              <TextField
                label="대표자명"
                name="ceoName"
                value={form.ceoName}
                onChange={handleChange}
                required
                placeholder="예: 홍길동"
              />
              <TextField
                label="연락처"
                name="phone"
                value={form.phone}
                onChange={handleChange}
                required
                placeholder="010-0000-0000"
              />
              <TextField
                label="소재지"
                name="address"
                value={form.address}
                onChange={handleChange}
                required
                placeholder="사업장 주소"
              />
              <TextField
                label={
                  <>
                    사업자등록번호 <span className="font-normal text-muted-foreground">(선택)</span>
                  </>
                }
                name="businessNumber"
                value={form.businessNumber}
                onChange={handleChange}
                placeholder="000-00-00000"
              />
            </div>
          </WorkCard>

          {error && (
            <p role="alert" className={`${ERROR_TEXT} text-center`}>
              {error}
            </p>
          )}

          {createdStoreId && !loading ? (
            <>
              <p className={`${HINT} text-center`}>
                가게를 등록했어요. 시작하기를 눌러 판매를 시작해주세요.
              </p>
              <Button
                type="button"
                onClick={() => void handleStart()}
                disabled={entering}
                className={CARD_BUTTON}
              >
                {entering ? '확인 중...' : '시작하기'}
              </Button>
            </>
          ) : (
            <Button type="submit" disabled={loading} className={CARD_BUTTON}>
              {loading ? '저장 중...' : isEdit ? '저장' : '저장 후 시작하기'}
            </Button>
          )}
        </form>

        {/* 가게 없는 계정은 모든 화면이 이곳으로 오므로 다른 계정으로 바꿀 수단을 둔다. */}
        {!isEdit && (
          <Button
            type="button"
            variant="ghost"
            className={`${SUB_BUTTON} mt-3 w-full`}
            onClick={() => void logout()}
          >
            다른 계정으로 로그인
          </Button>
        )}
      </div>
    </main>
  );
}
