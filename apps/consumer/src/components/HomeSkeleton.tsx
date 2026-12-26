import {
  HERO_FRAME,
  HERO_MEDIA,
  HERO_NOTE,
  HERO_PHOTO,
  HERO_PHOTO_IMAGE,
  HERO_TEXT,
} from '@/components/HomeRoundHero';
import ResilientImage from '@/components/ResilientImage';
import { FULL_TILE_GRID } from '@/components/RoundTile';

const BLOCK = { background: 'var(--color-apricot)', borderRadius: 'var(--radius)' } as const;

/** 상품 타일이 뜰 자리. 홈과 상품 탭이 함께 쓴다. */
export function TileGridSkeleton() {
  return (
    <div className={FULL_TILE_GRID}>
      {['a', 'b', 'c', 'd'].map((key) => (
        <div key={key}>
          <div
            className="aspect-[0.786] rounded-(--photo-radius) pc:aspect-square"
            style={{ background: 'var(--color-apricot)' }}
          />
          <div className="mt-3 h-[52px] w-3/5" style={BLOCK} />
        </div>
      ))}
    </div>
  );
}

// 회차 홈을 불러오는 동안의 자리. 큰 사진·손글씨 카드·제목·마감 띠·상품 타일이 뜰 자리와 크기가 같다.
// 아래 사업자 정보가 첫 화면에 보였다가 밀려나지 않게 화면 높이만큼은 늘 차지한다.
// photo는 서버가 미리 고른 큰 사진이다(app/home-server.ts). 있으면 첫 HTML부터 보여, 코드와 회차를 받는 동안 기다리지 않는다.
export default function HomeSkeleton({
  label,
  photo = null,
}: {
  label: string;
  photo?: string | null;
}) {
  return (
    <div role="status" aria-label={label} className="min-h-dvh">
      <div className={HERO_FRAME}>
        <div className={HERO_MEDIA}>
          <div
            className={`${HERO_PHOTO} aspect-[390/380]`}
            style={{ background: 'var(--color-apricot)' }}
          >
            {photo && <ResilientImage {...HERO_PHOTO_IMAGE} src={photo} alt="" />}
          </div>
          <div
            className={`${HERO_NOTE} h-[120px] rotate-[-1.4deg]`}
            style={{ background: 'var(--color-surface)' }}
          />
        </div>
        <div className={HERO_TEXT}>
          <div
            className="h-[86px] w-[250px] pc:h-[107px] pc:w-[320px] pc:min-[1200px]:h-[127px] pc:min-[1200px]:w-[370px]"
            style={BLOCK}
          />
          <div
            className="mt-2 h-[50px] w-[230px] pc:mt-4 pc:h-[56px]"
            style={BLOCK}
          />
          <div
            className="mt-[18px] mb-[52px] h-[52px] pc:mt-[26px] pc:mb-[52px] pc:w-[360px]"
            style={BLOCK}
          />
        </div>
      </div>
      <div className="mx-auto mt-7 max-w-[1280px] px-5 pc:mt-9 pc:px-14">
        <div
          className="mb-4 h-7 w-[110px]"
          style={{ ...BLOCK, borderRadius: 'var(--radius-sm)' }}
        />
        <TileGridSkeleton />
      </div>
    </div>
  );
}
