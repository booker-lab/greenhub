import {
  HERO_FRAME,
  HERO_MEDIA,
  HERO_NOTE,
  HERO_PHOTO,
  HERO_TEXT,
} from '@/components/HomeRoundHero';
import { tileGridClass } from '@/components/RoundTile';

const BLOCK = { background: 'var(--color-apricot)', borderRadius: 'var(--radius)' } as const;

// 회차 홈을 불러오는 동안의 자리. 큰 사진·손글씨 카드·제목·마감 띠·아치 타일이 뜰 자리와 크기가 같다.
export default function HomeSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label}>
      <div className={HERO_FRAME}>
        <div className={HERO_MEDIA}>
          <div
            className={`${HERO_PHOTO} aspect-[390/380]`}
            style={{ background: 'var(--color-apricot)' }}
          />
          <div
            className={`${HERO_NOTE} h-[120px] rotate-[-1.4deg]`}
            style={{ background: 'var(--color-surface)' }}
          />
        </div>
        <div className={HERO_TEXT}>
          <div
            className="h-[86px] w-[250px] home-wide:h-[127px] home-wide:w-[370px]"
            style={BLOCK}
          />
          <div
            className="mt-2 h-[50px] w-[230px] home-wide:mt-4 home-wide:h-[56px]"
            style={BLOCK}
          />
          <div
            className="mt-[18px] mb-[52px] h-[52px] home-wide:mt-[26px] home-wide:w-[360px]"
            style={BLOCK}
          />
        </div>
      </div>
      <div className="mx-auto mt-7 max-w-[1280px] px-5 home-wide:mt-10 home-wide:px-14">
        <div className="mb-4 h-7 w-[110px]" style={BLOCK} />
        <div className={tileGridClass(4)}>
          {['a', 'b', 'c', 'd'].map((key) => (
            <div key={key}>
              <div
                className="aspect-[0.786] rounded-t-full home-wide:aspect-[0.945]"
                style={{ background: 'var(--color-apricot)' }}
              />
              <div className="mt-3 h-[52px] w-3/5" style={BLOCK} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
