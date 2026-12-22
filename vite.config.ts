import { readFileSync } from 'node:fs';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  define: { __UI_VERSION__: JSON.stringify(version) },
  plugins: [
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/lib/paraglide',
      strategy: ['baseLocale'],
    }),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ pages: 'dist', assets: 'dist', fallback: 'index.html', strict: false }),
      appDir: '_ui',
    }),
  ],
  server: {
    proxy: {
      '/_api': 'http://127.0.0.1:8081',
      '/version': 'http://127.0.0.1:8081',
      '/a/': 'http://127.0.0.1:8080',
      '/v/': 'http://127.0.0.1:8080',
    },
  },
  test: { environment: 'node', include: ['server/**/*.test.ts', 'src/**/*.test.ts'] },
});
