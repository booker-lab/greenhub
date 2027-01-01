import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../../../../test-support/load-source.mjs';

const { BOTTLE, DRAWING, sizeDrawing } = createSourceLoader()(
  '@/app/products/[id]/_lib/size-drawing',
);

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) <= 0.2, `${message}: ${actual} ≠ ${expected}`);

test('키 10~120cm, 화분 5~40cm에서 키·화분·물병이 같은 비율이고 그림 밖이나 서로에게 닿지 않는다', () => {
  for (const heightCm of [10, 15, 21, 30, 60, 90, 120]) {
    for (const potDiameterCm of [5, 12, 25, 40, null]) {
      for (const stemCount of [1, 2, 3, null]) {
        for (const bloomCount of [1, 14, 60, null]) {
          const at = `키 ${heightCm} 화분 ${potDiameterCm} 꽃대 ${stemCount} 꽃 ${bloomCount}`;
          const d = sizeDrawing({ heightCm, potDiameterCm, stemCount, bloomCount });

          near(DRAWING.ground - d.plantTop, heightCm * d.scale, `${at} 키`);
          near(d.bottle.height, BOTTLE.heightCm * d.scale, `${at} 물병 높이`);
          near(d.bottle.width, BOTTLE.widthCm * d.scale, `${at} 물병 폭`);
          if (potDiameterCm) near(d.pot.width, potDiameterCm * d.scale, `${at} 화분`);

          // 가장 높은 꽃의 위가 곧 키다.
          near(Math.min(...d.flowers.map(({ y, r }) => y - r)), d.plantTop, `${at} 꽃 끝`);
          assert.equal(d.stems.length, stemCount ?? 1, at);

          const bottleLeft = d.bottle.x - d.bottle.width / 2;
          const right = Math.max(
            d.pot.x + Math.max(d.pot.width / 2, d.leaf.half),
            ...d.flowers.map(({ x, r }) => x + r),
          );
          const left = Math.min(
            d.pot.x - Math.max(d.pot.width / 2, d.leaf.half),
            ...d.flowers.map(({ x, r }) => x - r),
          );
          assert.ok(left > DRAWING.rulerX + 6, `${at} 왼쪽 ${left}`);
          assert.ok(right < bottleLeft, `${at} 오른쪽 ${right}`);
          assert.ok(d.bottle.x + d.bottle.width / 2 < DRAWING.width, at);
          assert.ok(Math.min(d.plantTop, d.bottle.top) >= 17.9, at);
          for (const value of JSON.stringify(d).match(/null|NaN/g) ?? [])
            assert.fail(`${at} ${value}`);
        }
      }
    }
  }
});

test('키 줄이 짧으면 글자를 줄 위에 가로로 쓴다', () => {
  const upright = (heightCm) =>
    sizeDrawing({ heightCm, potDiameterCm: 12, stemCount: 1, bloomCount: 5 }).rulerTextUpright;
  assert.equal(upright(60), true);
  assert.equal(upright(10), false);
});
