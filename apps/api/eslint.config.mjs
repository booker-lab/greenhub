// @ts-check
import eslint from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // 2026-12-06 전수 판정: 운영 코드 0건, 테스트의 맡기고 기다리지 않는 호출은 `void`로 표시했다.
      // 기다리지 않은 Promise의 거절은 프로세스 수준 오류가 되므로 오류로 막는다.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      // any를 허용하는 정책(no-explicit-any off)과 맞춰 any 전파 지점은 타입 부채 경고로만 남긴다.
      '@typescript-eslint/no-unsafe-assignment': 'warn',
      '@typescript-eslint/no-unsafe-call': 'warn',
      '@typescript-eslint/no-unsafe-member-access': 'warn',
      '@typescript-eslint/no-unsafe-return': 'warn',
      // 타입 없는 값(Firestore 필드·외부 응답·오류 코드)은 `src/common/text-field.ts`의 textField()로 읽는다.
      // String()은 객체를 '[object Object]'로 바꿔 저장·발송·로그에 섞는다. 2026-12-06 34건을 모두 바꿨다.
      '@typescript-eslint/no-base-to-string': 'error',
      // await 없는 async는 Promise를 돌려줘야 하는 계약(트랜잭션 콜백, 인터페이스 구현)을 맞추고 실패를
      // reject로 알리려는 것이다. 지우면 동기 throw로 바뀐다. 2026-12-06 12건이 모두 이 형태라 끈다.
      // 기다리지 않은 Promise는 no-floating-promises가 잡는다.
      '@typescript-eslint/require-await': 'off',
      // `_` 접두 이름은 의도적으로 쓰지 않는 값(구조분해로 필드 걸러내기, 시그니처 맞추기)이다.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    files: ['**/*.spec.ts', 'test/**/*.ts'],
    rules: {
      // expect(mock.method)는 메서드를 호출하지 않고 참조만 넘기므로 해당하지 않는다.
      '@typescript-eslint/unbound-method': 'off',
      // 테스트는 jest.mock 뒤 모듈 로드 시점을 맞추려고 require()를 지연 호출한다.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
);
