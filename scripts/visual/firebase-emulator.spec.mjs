import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveFirebaseCommand } from './firebase-emulator.mjs';

const root = path.resolve('repo root');
const bin = path.join(root, 'scripts', 'node_modules', '.bin');

describe('firebase 명령 찾기', () => {
  it('저장소 scripts에 설치된 것을 먼저 쓴다(공백이 있는 경로도 셸에서 끊기지 않게 따옴표로 싼다)', () => {
    const fileExists = (file) => file.startsWith(bin);
    assert.equal(
      resolveFirebaseCommand({ root, env: {}, platform: 'win32', fileExists }),
      `"${path.join(bin, 'firebase.CMD')}"`,
    );
    assert.equal(
      resolveFirebaseCommand({ root, env: {}, platform: 'linux', fileExists }),
      path.join(bin, 'firebase'),
    );
  });

  it('설치돼 있지 않으면 PATH의 명령을 쓴다', () => {
    const fileExists = () => false;
    assert.equal(
      resolveFirebaseCommand({ root, env: {}, platform: 'win32', fileExists }),
      'firebase.cmd',
    );
    assert.equal(
      resolveFirebaseCommand({ root, env: {}, platform: 'linux', fileExists }),
      'firebase',
    );
  });

  it('GREENHUB_FIREBASE_COMMAND로 정한 명령이 가장 먼저다(dev:local과 같다)', () => {
    assert.equal(
      resolveFirebaseCommand({
        root,
        env: { GREENHUB_FIREBASE_COMMAND: '/opt/firebase' },
        platform: 'linux',
        fileExists: () => true,
      }),
      '/opt/firebase',
    );
  });
});
