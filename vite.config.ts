import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1000 },
  // 봇 매치를 통째로 돌리는 테스트가 느린 CI에서 기본 5초를 넘지 않게 여유를 둔다
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
});
