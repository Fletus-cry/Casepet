// 独立动态壁纸宿主进程：由 Casepet 主程序或系统登录项以 --wallpaper-host 启动。
// 脱离主程序生命周期，关闭 Casepet 后仍保持壁纸窗口并随系统事件自恢复。

import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { promises as fs, readFileSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import {
  normalizeDynamicWallpaper,
  type DynamicWallpaperConfig
} from '../shared/wallpapers'
import { readDynamicWallpaperSettings } from './dynamic-wallpaper-settings'
import {
  currentWallpaperHostInfo,
  startWallpaperHost,
  stopWallpaperHost
} from './wallpaper-host'
import {
  WALLPAPER_WORKER_STATE_FILE,
  type WallpaperWorkerState,
  type WallpaperWorkerStatus
} from './wallpaper-worker-protocol'
import { loadWallpaperRegistry, registerWallpaperProtocol } from './wallpaper'

const MAX_BODY_BYTES = 2 * 1024 * 1024

let server: Server | null = null
let port = 0
let token = ''
let initialized = false
let lastError: string | null = null
let shuttingDown = false
let exitTimer: NodeJS.Timeout | null = null
let operation: Promise<void> = Promise.resolve()

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function statePath(): string {
  return join(app.getPath('userData'), WALLPAPER_WORKER_STATE_FILE)
}

function lockPath(): string {
  return join(app.getPath('userData'), 'wallpaper-host.lock')
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function readLockPid(): Promise<number | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const raw = await fs.readFile(lockPath(), 'utf8')
      const parsed = JSON.parse(raw) as { pid?: unknown }
      if (typeof parsed.pid === 'number') return parsed.pid
    } catch {
      // 新建的锁文件可能尚未写完，稍后重试
    }
    const stat = await fs.stat(lockPath()).catch(() => null)
    if (!stat) return null
    await delay(80)
  }
  return null
}

async function acquireWorkerLock(): Promise<boolean> {
  const file = lockPath()
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await fs.writeFile(
        file,
        JSON.stringify({ pid: process.pid, startedAt: Date.now() }),
        { encoding: 'utf8', flag: 'wx' }
      )
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return true
    }
    const pid = await readLockPid()
    if (pid && pid !== process.pid && isPidAlive(pid)) return false
    const stat = await fs.stat(file).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs < 1000) {
      await delay(250)
      continue
    }
    await fs.unlink(file).catch(() => {})
    await delay(60)
  }
  return false
}

async function releaseWorkerLock(): Promise<void> {
  try {
    const raw = await fs.readFile(lockPath(), 'utf8')
    const parsed = JSON.parse(raw) as { pid?: unknown }
    if (parsed.pid === process.pid) await fs.unlink(lockPath())
  } catch {
    // 锁可能已被清理
  }
}

function releaseWorkerLockSync(): void {
  try {
    const raw = readFileSync(lockPath(), 'utf8')
    const parsed = JSON.parse(raw) as { pid?: unknown }
    if (parsed.pid === process.pid) unlinkSync(lockPath())
  } catch {
    // 忽略清理失败
  }
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'dynamic-wallpaper.json')
}

async function writeStateFile(): Promise<void> {
  const file = statePath()
  const state: WallpaperWorkerState = {
    pid: process.pid,
    port,
    token,
    startedAt: Date.now()
  }
  const temp = `${file}.${process.pid}.tmp`
  await fs.writeFile(temp, JSON.stringify(state, null, 2), 'utf8')
  await fs.rename(temp, file)
}

async function removeStateFile(): Promise<void> {
  try {
    const file = statePath()
    const raw = await fs.readFile(file, 'utf8')
    const parsed = JSON.parse(raw) as Partial<WallpaperWorkerState>
    if (parsed.pid === process.pid) await fs.unlink(file)
  } catch {
    // 状态文件可能已被清理或尚未写入
  }
}

function removeStateFileSync(): void {
  try {
    const file = statePath()
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<WallpaperWorkerState>
    if (parsed.pid === process.pid) unlinkSync(file)
  } catch {
    // 忽略清理失败
  }
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = operation.then(task, task)
  operation = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

function currentStatus(): WallpaperWorkerStatus {
  const info = currentWallpaperHostInfo()
  return {
    ok: true,
    pid: process.pid,
    initialized,
    ready: initialized && info.running && info.attached && !lastError,
    running: info.running,
    attached: info.attached,
    hostClass: info.hostClass,
    hwnd: info.hwnd,
    lastError
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store'
  })
  res.end(payload)
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : null)
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    req.on('error', reject)
  })
}

function authorized(req: IncomingMessage): boolean {
  const value = req.headers['x-casepet-wallpaper-token']
  return typeof value === 'string' && value === token
}

async function bootFromConfig(): Promise<{ enabled: boolean }> {
  try {
    const registry = loadWallpaperRegistry(true).registry
    const settings = await readDynamicWallpaperSettings(settingsPath(), registry)
    if (!settings.dynamic.enabled) {
      return { enabled: false }
    }
    await startWallpaperHost(settings.dynamic)
    lastError = null
    return { enabled: true }
  } catch (error) {
    lastError = errorText(error)
    console.error('[wallpaper-worker] 恢复动态壁纸失败', error)
    return { enabled: true }
  } finally {
    initialized = true
  }
}

async function handleConfig(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJsonBody(req)
  const rawConfig =
    body && typeof body === 'object' && 'config' in body
      ? (body as { config?: unknown }).config
      : body
  await enqueue(async () => {
    if (shuttingDown) {
      sendJson(res, 503, { ok: false, error: '壁纸宿主正在退出' })
      return
    }
    try {
      const registry = loadWallpaperRegistry(true).registry
      const config: DynamicWallpaperConfig = normalizeDynamicWallpaper(rawConfig, registry)
      await startWallpaperHost(config)
      lastError = null
      if (exitTimer) {
        clearTimeout(exitTimer)
        exitTimer = null
      }
      sendJson(res, 200, currentStatus())
    } catch (error) {
      lastError = errorText(error)
      sendJson(res, 200, { ...currentStatus(), ok: false, error: lastError })
    }
  })
}

async function shutdownWorker(): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  if (exitTimer) {
    clearTimeout(exitTimer)
    exitTimer = null
  }
  await stopWallpaperHost()
  try {
    server?.closeAllConnections?.()
  } catch {
    // 忽略关闭连接失败
  }
  try {
    server?.close()
  } catch {
    // 忽略关闭服务失败
  }
  await removeStateFile()
  await releaseWorkerLock()
  setImmediate(() => app.quit())
}

function requestHandler(req: IncomingMessage, res: ServerResponse): void {
  void (async () => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (!authorized(req)) {
        sendJson(res, 401, { ok: false, error: '未授权' })
        return
      }
      if (url.pathname === '/status' && req.method === 'GET') {
        sendJson(res, 200, currentStatus())
        return
      }
      if (url.pathname === '/config' && req.method === 'POST') {
        await handleConfig(req, res)
        return
      }
      if (url.pathname === '/stop' && req.method === 'POST') {
        sendJson(res, 200, { ok: true, pid: process.pid })
        setTimeout(() => void shutdownWorker(), 80)
        return
      }
      sendJson(res, 404, { ok: false, error: 'Not found' })
    } catch (error) {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: errorText(error) })
      } else {
        res.end()
      }
    }
  })()
}

export async function runWallpaperHostWorker(): Promise<void> {
  await app.whenReady()
  if (!(await acquireWorkerLock())) {
    app.exit(0)
    return
  }
  registerWallpaperProtocol()

  token = randomUUID()
  server = createServer(requestHandler)
  server.on('error', (error) => {
    console.error('[wallpaper-worker] 控制通道启动失败', error)
    app.exit(1)
  })

  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject)
    server!.listen(0, '127.0.0.1', () => {
      const address = server!.address()
      if (address && typeof address === 'object') port = address.port
      resolve()
    })
  })

  await writeStateFile()

  // 壁纸窗口在恢复期间可能被销毁，不能因此退出后台宿主
  app.on('window-all-closed', () => {})
  app.on('before-quit', () => {
    void stopWallpaperHost()
    removeStateFileSync()
    releaseWorkerLockSync()
  })

  void enqueue(async () => {
    const boot = await bootFromConfig()
    if (!boot.enabled && !shuttingDown) {
      exitTimer = setTimeout(() => void shutdownWorker(), 500)
    }
  })
}
