import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __PINPR_DEV__: false,
    __PINPR_STANDALONE__: false,
    __PINPR_VERSION__: JSON.stringify('0.2.0'),
  },
  test: {
    environment: 'happy-dom',
    globals: true,
    include: ['src/__tests__/**/*.test.ts'],
  },
});
