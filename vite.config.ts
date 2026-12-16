import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron'
import electronRenderer from 'vite-plugin-electron-renderer'
import path from 'path'

/**
 * Vite 配置文件
 * 集成 Electron 和 React 开发环境
 */
export default defineConfig({
  plugins: [
    react(),
    electron([
      {
        // Electron 主进程入口
        entry: '../main/index.ts',
        vite: {
          build: {
            outDir: '../../dist-electron/main',
            rollupOptions: {
              // 【FEAT-14】签名依赖为纯 JS，随 node_modules 走运行时 require，
              // 与 pdf-lib 一并 external，避免打进主进程 bundle
              external: [
                'electron',
                'pdf-lib',
                'node-forge',
                '@signpdf/signpdf',
                '@signpdf/signer-p12',
                '@signpdf/placeholder-pdf-lib',
                '@signpdf/utils',
              ],
            },
          },
        },
      },
      {
        // Preload 脚本入口
        entry: '../preload/index.ts',
        onstart(args) {
          args.reload()
        },
        vite: {
          build: {
            outDir: '../../dist-electron/preload',
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
      {
        // 【FEAT-29】无头渲染 Worker 专用 Preload
        entry: '../preload/workerPreload.ts',
        vite: {
          build: {
            outDir: '../../dist-electron/preload',
            rollupOptions: {
              external: ['electron'],
            },
          },
        },
      },
    ]),
    electronRenderer(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer/src'),
      // 【BUG-10】共享类型别名：渲染进程可直接 import from '@shared/index'
      '@shared': path.resolve(__dirname, 'src/types'),
    },
  },
  root: 'src/renderer',
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'src/renderer/index.html'),
        worker: path.resolve(__dirname, 'src/renderer/worker.html'),
      },
    },
  },
})
