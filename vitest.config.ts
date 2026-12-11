import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __PINPR_DEV__: false,
    __PINPR_STANDALONE__: false,
  },
  test: {
    environment: 'happy-dom',
    globals: true,
    include: ['src/__tests__/**/*.test.ts'],
  },
});
