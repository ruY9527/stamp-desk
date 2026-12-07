/**
 * 【FEAT-16】Vitest 独立配置
 *
 * 不复用 vite.config.ts：后者 root='src/renderer' 且带 electron 插件，
 * 会让测试搜索落在渲染进程目录、并触发主进程/preload 构建副作用。
 * 这里只测试项目根 tests/ 下的纯函数单测，node 环境即可（无需 jsdom）。
 */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globals: false,
  },
})
