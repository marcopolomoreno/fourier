import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

const host = process.env.TAURI_DEV_HOST;

// Configuração recomendada pelo Tauri: porta fixa e sem limpar o terminal.
export default defineConfig({
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    watch: { ignored: ['**/src-tauri/**', '**/artigos/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    // O mínimo no Mac é o macOS 12.3 (WebKit do Safari 15.4); no Windows o WebView2 é Chromium.
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15.4',
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  test: { include: ['tests/**/*.test.ts'] },
});
