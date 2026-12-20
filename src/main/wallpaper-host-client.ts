// 主进程侧的独立壁纸宿主客户端：发现/拉起后台进程、同步配置、停止并维护登录自启。

import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { basename, join } from 'node:path'
import type { DynamicWallpaperConfig } from '../shared/wallpapers'
import {
  WALLPAPER_WORKER_FLAG,
  WALLPAPER_WORKER_LOGIN_NAME,
  WALLPAPER_WORKER_STATE_FILE,
  type WallpaperWorkerState,
  type WallpaperWorkerStatus
} from './wallpaper-worker-protocol'

const WORKER_BOOT_TIMEOUT_MS = 20000

class WallpaperHostStartError extends Error {}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function statePath(): string {
  return join(app.getPath('userData'), WALLPAPER_WORKER_STATE_FILE)
}

async function readWorkerState(): Promise<WallpaperWorkerState | null> {
  try {
    const raw = await fs.readFile(statePath(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<WallpaperWorkerState>
    if (
      typeof parsed.pid !== 'number' ||
      !Number.isInteger(parsed.pid) ||
      parsed.pid <= 0 ||
      typeof parsed.port !== 'number' ||
      !Number.isInteger(parsed.port) ||
      parsed.port <= 0 ||
      parsed.port > 65535 ||
      typeof parsed.token !== 'string' ||
      !parsed.token
    ) {
      return null
    }
    return {
      pid: parsed.pid,
      port: parsed.port,
      token: parsed.token,
      startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : 0
    }
  } catch {
    return null
  }
}

async function removeStateFileIfPid(pid: number): Promise<void> {
  const current = await readWorkerState()
  if (current && current.pid !== pid) return
  await fs.unlink(statePath()).catch(() => {})
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function requestWorker<T>(
  state: WallpaperWorkerState,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutMs = 1500
): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8')
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port: state.port,
        path,
        method,
        timeout: timeoutMs,
        headers: {
          'x-casepet-wallpaper-token': state.token,
          ...(payload
            ? {
                'Content-Type': 'application/json; charset=utf-8',
                'Content-Length': payload.length
              }
            : {})
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8')
            resolve((text ? JSON.parse(text) : null) as T)
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        })
        res.on('error', reject)
      }
    )
    req.on('timeout', () => req.destroy(new Error('壁纸宿主响应超时')))
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

export async function getWallpaperWorkerStatus(
  timeoutMs = 900
): Promise<WallpaperWorkerStatus | null> {
  const state = await readWorkerState()
  if (!state) return null
  try {
    const status = await requestWorker<WallpaperWorkerStatus>(
      state,
      'GET',
      '/status',
      undefined,
      timeoutMs
    )
    if (!status || status.ok !== true || status.pid !== state.pid) return null
    return status
  } catch {
    if (!isPidAlive(state.pid)) await removeStateFileIfPid(state.pid)
    return null
  }
}

function workerLaunchCommand(): { command: string; args: string[] } {
  if (app.isPackaged) {
    return { command: process.execPath, args: [WALLPAPER_WORKER_FLAG] }
  }
  return { command: process.execPath, args: [app.getAppPath(), WALLPAPER_WORKER_FLAG] }
}

function spawnWallpaperWorker(): ChildProcess {
  const { command, args } = workerLaunchCommand()
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(command, args, {
    cwd: app.getAppPath(),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env
  })
  child.unref()
  return child
}

async function waitForWorkerReady(
  timeoutMs: number,
  child?: ChildProcess
): Promise<WallpaperWorkerStatus | null> {
  let observedChildExit: number | null | undefined
  let observedChildError: Error | null = null
  child?.once('exit', (code) => {
    observedChildExit = code
  })
  child?.once('error', (error) => {
    observedChildError = error
  })
  const deadline = Date.now() + timeoutMs
  let missingStateChecks = 0
  while (Date.now() < deadline) {
    if (observedChildError) {
      throw new WallpaperHostStartError(
        `壁纸宿主进程启动失败：${(observedChildError as Error).message}`
      )
    }
    if (child && observedChildExit !== undefined) {
      throw new WallpaperHostStartError(
        `壁纸宿主进程提前退出${observedChildExit === null ? '' : `（退出码 ${observedChildExit}）`}`
      )
    }
    const state = await readWorkerState()
    if (!state) {
      if (!child) {
        missingStateChecks += 1
        if (missingStateChecks >= 8) return null
      }
      await delay(120)
      continue
    }
    missingStateChecks = 0
    if (!child || state.pid === child.pid) {
      if (!isPidAlive(state.pid)) {
        await removeStateFileIfPid(state.pid)
      } else {
        try {
          const status = await requestWorker<WallpaperWorkerStatus>(
            state,
            'GET',
            '/status',
            undefined,
            600
          )
          if (status?.ok === true && status.pid === state.pid && status.initialized) {
            return status
          }
        } catch {
          // 宿主仍在启动或正在重启控制通道
        }
      }
    }
    await delay(120)
  }
  return null
}

async function ensureWallpaperWorker(): Promise<WallpaperWorkerStatus> {
  const existing = await getWallpaperWorkerStatus(800)
  if (existing) {
    if (existing.initialized) return existing
    const ready = await waitForWorkerReady(WORKER_BOOT_TIMEOUT_MS)
    if (ready) return ready
    const latest = await readWorkerState()
    if (latest && isPidAlive(latest.pid)) {
      throw new WallpaperHostStartError('壁纸宿主初始化超时，请稍后重试')
    }
    if (latest) await removeStateFileIfPid(latest.pid)
  }

  const state = await readWorkerState()
  if (state) {
    if (isPidAlive(state.pid)) {
      const ready = await waitForWorkerReady(2000)
      if (ready) return ready
    }
    await removeStateFileIfPid(state.pid)
  }

  const child = spawnWallpaperWorker()
  const ready = await waitForWorkerReady(WORKER_BOOT_TIMEOUT_MS, child)
  if (!ready) {
    throw new WallpaperHostStartError('壁纸宿主进程启动超时，请稍后重试')
  }
  return ready
}

export async function syncWallpaperWorkerConfig(
  config: DynamicWallpaperConfig
): Promise<WallpaperWorkerStatus> {
  if (process.platform !== 'win32') {
    throw new Error('内置桌面壁纸宿主目前仅支持 Windows')
  }
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await ensureWallpaperWorker()
      const state = await readWorkerState()
      if (!state) throw new Error('壁纸宿主状态文件丢失')
      const response = await requestWorker<
        WallpaperWorkerStatus & { error?: string; lastError?: string | null }
      >(state, 'POST', '/config', { config }, 25000)
      if (response?.ok) return response
      throw new WallpaperHostStartError(
        response?.error ?? response?.lastError ?? '壁纸宿主启动失败'
      )
    } catch (error) {
      lastError = error
      const lockContention =
        error instanceof WallpaperHostStartError && /提前退出（退出码 0）/.test(error.message)
      if (error instanceof WallpaperHostStartError && attempt > 0 && !lockContention) throw error
      if (error instanceof WallpaperHostStartError && /无法挂载|启动超时|仅支持/.test(error.message)) {
        throw error
      }
      await delay(lockContention ? 450 : 150)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export async function stopWallpaperWorker(): Promise<void> {
  const state = await readWorkerState()
  if (!state) return
  let reachable = false
  try {
    await requestWorker(state, 'POST', '/stop', {}, 2000)
    reachable = true
  } catch {
    // 宿主可能已退出或状态文件已过期
  }
  if (reachable) {
    const deadline = Date.now() + 2500
    while (Date.now() < deadline && isPidAlive(state.pid)) {
      await delay(100)
    }
  }
  if (!isPidAlive(state.pid)) await removeStateFileIfPid(state.pid)
}

export async function getWallpaperWorkerHostInfo(): Promise<{
  running: boolean
  attached: boolean
  hostClass: string
  hwnd: string | null
}> {
  const status = await getWallpaperWorkerStatus(700)
  if (!status) {
    return { running: false, attached: false, hostClass: '', hwnd: null }
  }
  return {
    running: status.running,
    attached: status.attached,
    hostClass: status.hostClass,
    hwnd: status.hwnd
  }
}

function loginItemSupported(): boolean {
  return (
    process.platform === 'win32' &&
    app.isPackaged &&
    basename(process.execPath).toLowerCase() !== 'electron.exe'
  )
}

function loginExecutablePath(): string {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE
  return portable && existsSync(portable) ? portable : process.execPath
}

export function setWallpaperWorkerLoginItem(enabled: boolean): void {
  if (!loginItemSupported()) return
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      // Electron 在 Windows 不会自动为 Run 键的命令加引号，路径含空格时必须自行包裹
      path: `"${loginExecutablePath()}"`,
      args: [WALLPAPER_WORKER_FLAG],
      name: WALLPAPER_WORKER_LOGIN_NAME
    })
  } catch (error) {
    console.warn('[wallpaper-worker] 设置壁纸宿主开机自启失败', error)
  }
}
