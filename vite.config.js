import { defineConfig } from 'vite';

// GitHub Pages のサブパス配下でもそのまま動くよう、相対パスで出力する
export default defineConfig(({ command }) => ({
  base: './',
  // 並行作業中に他モジュールの保存で再読込されないよう、自動更新は切る
  server: { hmr: false },
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      // dev.html は開発サーバー専用。公開物には含めない
      input: command === 'build' ? { main: 'index.html' } : { main: 'index.html', dev: 'dev.html' },
    },
  },
}));
