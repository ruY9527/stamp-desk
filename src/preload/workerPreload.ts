/**
 * 【FEAT-29】无头渲染 Worker 专用 Preload 脚本
 * 保持 contextIsolation: true / nodeIntegration: false 安全边界，仅桥接任务收发。
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('headlessBridge', {
  onJob: (cb: (job: unknown) => void) => {
    ipcRenderer.on('headless-worker:job', (_event, job) => cb(job))
  },
  sendResult: (payload: unknown) => {
    ipcRenderer.send('headless-worker:result', payload)
  },
  notifyReady: () => {
    ipcRenderer.send('headless-worker:ready')
  },
})
