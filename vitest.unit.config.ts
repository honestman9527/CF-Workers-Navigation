import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const alias = {
  '@': path.join(projectRoot, 'src/web'),
  '@shared': path.join(projectRoot, 'src/shared'),
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit-node',
          environment: 'node',
          include: ['test/unit/shared/**/*.test.ts', 'test/unit/worker/**/*.test.ts'],
        },
      },
      {
        resolve: { alias },
        test: {
          name: 'unit-web',
          environment: 'jsdom',
          include: ['test/unit/web/**/*.test.{ts,tsx}'],
          setupFiles: ['./test/unit/web/setup.ts'],
        },
      },
    ],
  },
});
