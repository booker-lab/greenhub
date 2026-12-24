// "받아 보시는 크기" 그림의 자리 계산. 화분과 500ml 물병을 같은 비율로 놓는다.
// 키·화분 지름·물병은 실제 비율이고, 잎과 꽃은 그 안에 맞춘 그림이다.

export const DRAWING = { width: 340, height: 236, ground: 206, bottleX: 284, rulerX: 44 } as const;
/** 500ml 생수병의 대략 크기(cm). */
export const BOTTLE = { heightCm: 21, widthCm: 6.5 } as const;

const TOP = 18;
const PLANT_X = 150;
/** 식물이 가운데에서 좌우로 쓸 수 있는 폭. 키 줄과 물병에 닿지 않는다. */
const PLANT_HALF = 88;
/** 키 줄이 이보다 짧으면 "키 약 00cm"를 세로로 쓸 자리가 없다. */
const RULER_TEXT_LENGTH = 100;

export interface SizeDrawingInput {
  heightCm: number;
  potDiameterCm: number | null;
  stemCount: number | null;
  bloomCount: number | null;
}

interface Point {
  x: number;
  y: number;
}

export interface SizeDrawing {
  /** 1cm가 그림에서 차지하는 길이. */
  scale: number;
  plantTop: number;
  pot: { x: number; top: number; width: number; bottomWidth: number };
  leaf: { half: number; rise: number };
  stems: string[];
  flowers: Array<Point & { r: number }>;
  bottle: { x: number; top: number; width: number; height: number };
  rulerTextUpright: boolean;
}

// 꽃대마다 끝의 높이(전체 꽃대 길이의 비율), 좌우로 휘는 정도. 가장 높은 꽃대가 맨 앞이다.
const STEM_SHAPES = [
  { rise: 1, lean: 0.02, bow: -0.2 },
  { rise: 0.78, lean: 0.46, bow: 0.12 },
  { rise: 0.66, lean: -0.5, bow: -0.2 },
] as const;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const round = (value: number) => Math.round(value * 10) / 10;

export function sizeDrawing(input: SizeDrawingInput): SizeDrawing {
  const { heightCm } = input;
  const potCm = input.potDiameterCm ?? clamp(heightCm * 0.2, 7, 15);
  // 잎은 화분보다 조금 넓게 벌어진다.
  const leafHalfCm = Math.max(potCm * 0.65, Math.min(heightCm * 0.36, 22));
  const scale = Math.min(
    (DRAWING.ground - TOP) / Math.max(heightCm, BOTTLE.heightCm),
    PLANT_HALF / leafHalfCm,
  );

  const plantHeight = heightCm * scale;
  const plantTop = DRAWING.ground - plantHeight;
  const potHeight = Math.min(potCm * 0.8, heightCm * 0.35) * scale;
  const potTop = DRAWING.ground - potHeight;
  const stemLength = plantHeight - potHeight;
  const r = Math.min(3.6 * scale, stemLength * 0.13, 12);

  const stemCount = clamp(input.stemCount ?? 1, 1, STEM_SHAPES.length);
  const perStem = clamp(Math.round((input.bloomCount ?? stemCount * 5) / stemCount), 1, 6);
  const stems: string[] = [];
  const flowers: SizeDrawing['flowers'] = [];
  for (const { rise, lean, bow } of STEM_SHAPES.slice(0, stemCount)) {
    const reach = PLANT_HALF - r * 2;
    const end = {
      x: PLANT_X + clamp(stemLength * lean, -reach, reach),
      y: potTop - stemLength * rise + r,
    };
    const bend = {
      x: PLANT_X + clamp(stemLength * bow, -reach, reach),
      y: potTop - stemLength * rise * 0.7,
    };
    stems.push(
      `M${PLANT_X} ${round(potTop)}Q${round(bend.x)} ${round(bend.y)} ${round(end.x)} ${round(end.y)}`,
    );
    for (let i = 0; i < perStem; i += 1) {
      // 꽃은 꽃대 끝에서 아래로 번갈아 달린다. 맨 끝 꽃의 위가 곧 식물의 키다.
      const t = 1 - (perStem === 1 ? 0 : (i / (perStem - 1)) * 0.55);
      const side = i === 0 ? 0 : (i % 2 === 0 ? 1 : -1) * r * 0.8;
      flowers.push({
        x: round((1 - t) ** 2 * PLANT_X + 2 * (1 - t) * t * bend.x + t ** 2 * end.x + side),
        y: round((1 - t) ** 2 * potTop + 2 * (1 - t) * t * bend.y + t ** 2 * end.y),
        r: round(r),
      });
    }
  }

  return {
    scale,
    plantTop: round(plantTop),
    pot: {
      x: PLANT_X,
      top: round(potTop),
      width: round(potCm * scale),
      bottomWidth: round(potCm * scale * 0.74),
    },
    leaf: { half: round(leafHalfCm * scale), rise: round(Math.min(20, stemLength * 0.3)) },
    stems,
    flowers,
    bottle: {
      x: DRAWING.bottleX,
      top: round(DRAWING.ground - BOTTLE.heightCm * scale),
      width: round(BOTTLE.widthCm * scale),
      height: round(BOTTLE.heightCm * scale),
    },
    rulerTextUpright: plantHeight >= RULER_TEXT_LENGTH,
  };
}
