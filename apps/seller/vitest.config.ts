import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// 화면 조각을 그려 보는 시험이 앱과 같은 '@/' 주소를 쓸 수 있게 한다(tsconfig.json의 paths와 같다).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
