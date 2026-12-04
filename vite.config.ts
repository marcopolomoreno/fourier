import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

const host = process.env.TAURI_DEV_HOST;

/** A política de conteúdo do site: só o que vem da própria pasta (no app, a do `tauri.conf.json`). */
const WEB_CSP = "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

/** O que só o site leva: a política de conteúdo, o ícone da aba e a descrição. */
function webPage(): Plugin {
  return {
    name: 'fourier-web',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'icone.png', source: readFileSync(new URL('./src-tauri/icons/128x128.png', import.meta.url)) });
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync(new URL('./LICENSE', import.meta.url)) });
    },
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: WEB_CSP }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'description', content: 'Fourier: análise de dados e gráficos científicos no navegador.' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'icon', type: 'image/png', href: './icone.png' }, injectTo: 'head' },
    ],
  };
}

// Configuração recomendada pelo Tauri: porta fixa e sem limpar o terminal.
// `--mode web` (npm run build:web) gera o site em `dist-web/`, com caminhos relativos.
export default defineConfig(({ mode }) => ({
  clearScreen: false,
  base: mode === 'web' ? './' : '/',
  plugins: mode === 'web' ? [webPage()] : [],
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
    target: mode === 'web' ? ['chrome105', 'edge105', 'firefox110', 'safari15.4'] : process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15.4',
    outDir: mode === 'web' ? 'dist-web' : 'dist',
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  test: { include: ['tests/**/*.test.ts'] },
}));
