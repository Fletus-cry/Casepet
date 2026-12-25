// Windows 桌面壁纸层：把 Electron 的壁纸窗口挂到桌面图标之下的 WorkerW / Progman。
// 仅在 win32 + koffi 可用时生效，失败时由调用方回退，不影响桌宠主流程。

import { createRequire } from 'node:module'

type NativeFn = (...args: any[]) => any

type KoffiLibrary = {
  func(signature: string): NativeFn
}

type KoffiApi = {
  load(path: string): KoffiLibrary
}

type NativeApi = {
  FindWindowW: NativeFn
  FindWindowExW: NativeFn
  SendMessageTimeoutW: NativeFn
  GetClassNameW: NativeFn
  GetParent: NativeFn
  SetParent: NativeFn
  GetWindowLongPtrW: NativeFn
  SetWindowLongPtrW: NativeFn
  SetWindowPos: NativeFn
  ShowWindow: NativeFn
  IsWindow: NativeFn
  IsWindowVisible: NativeFn
  GetClientRect: NativeFn
  GetSystemMetrics: NativeFn
}

export interface WallpaperHostTarget {
  host: bigint
  hostClass: string
  // 若宿主是 Progman 且图标视图是它的子窗口，壁纸需要排在图标视图之后（下方）
  insertAfter: bigint
}

export interface WallpaperAttachResult {
  ok: boolean
  host: string | null
  hostClass: string
  parentClass: string
  reason?: string
}

const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000
const WS_EX_TRANSPARENT = 0x00000020
const WS_EX_TOOLWINDOW = 0x00000080
const WS_EX_APPWINDOW = 0x00040000
const WS_EX_NOACTIVATE = 0x08000000
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020
const SWP_SHOWWINDOW = 0x0040
const SW_SHOWNOACTIVATE = 4
const SMTO_NORMAL = 0
const WM_SPAWN_WORKER = 0x052c
const HWND_TOP = 0n
const SM_CXVIRTUALSCREEN = 78
const SM_CYVIRTUALSCREEN = 79

let koffiModule: KoffiApi | null | undefined
let native: NativeApi | null | undefined

function loadKoffi(): KoffiApi | null {
  if (koffiModule !== undefined) return koffiModule
  try {
    const requireNative = createRequire(__filename)
    const loaded = requireNative('koffi') as KoffiApi & { default?: KoffiApi }
    koffiModule = loaded.default ?? loaded
  } catch (error) {
    console.error('[wallpaper-layer] koffi 加载失败，内部壁纸宿主不可用', error)
    koffiModule = null
  }
  return koffiModule
}

function loadNative(): NativeApi | null {
  if (native !== undefined) return native
  if (process.platform !== 'win32') {
    native = null
    return native
  }
  const koffi = loadKoffi()
  if (!koffi) {
    native = null
    return native
  }
  try {
    const user32 = koffi.load('user32.dll')
    native = {
      FindWindowW: user32.func('void* FindWindowW(str16, str16)'),
      FindWindowExW: user32.func('void* FindWindowExW(void*, void*, str16, str16)'),
      SendMessageTimeoutW: user32.func(
        'intptr_t SendMessageTimeoutW(void*, uint, uintptr_t, intptr_t, uint, uint, void*)'
      ),
      GetClassNameW: user32.func('int GetClassNameW(void*, void*, int)'),
      GetParent: user32.func('void* GetParent(void*)'),
      SetParent: user32.func('void* SetParent(void*, void*)'),
      GetWindowLongPtrW: user32.func('intptr_t GetWindowLongPtrW(void*, int)'),
      SetWindowLongPtrW: user32.func('intptr_t SetWindowLongPtrW(void*, int, intptr_t)'),
      SetWindowPos: user32.func('bool SetWindowPos(void*, void*, int, int, int, int, uint)'),
      ShowWindow: user32.func('bool ShowWindow(void*, int)'),
      IsWindow: user32.func('bool IsWindow(void*)'),
      IsWindowVisible: user32.func('bool IsWindowVisible(void*)'),
      GetClientRect: user32.func('bool GetClientRect(void*, void*)'),
      GetSystemMetrics: user32.func('int GetSystemMetrics(int)')
    }
  } catch (error) {
    console.error('[wallpaper-layer] user32 接口加载失败', error)
    native = null
  }
  return native
}

function className(api: NativeApi, hwnd: bigint): string {
  const buffer = Buffer.alloc(512)
  const length = api.GetClassNameW(hwnd, buffer, 256)
  if (!Number.isFinite(length) || length <= 0) return ''
  return buffer.toString('utf16le', 0, Math.min(Number(length), 255) * 2)
}

function asHwnd(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value === 0n ? null : value
  if (typeof value === 'number' && Number.isFinite(value) && value !== 0) {
    return BigInt(value)
  }
  return null
}

function styleOf(api: NativeApi, hwnd: bigint, index: number): bigint | null {
  try {
    const value = api.GetWindowLongPtrW(hwnd, index)
    if (typeof value === 'bigint') return value
    if (typeof value === 'number') return BigInt(value)
  } catch {
    // 窗口可能已销毁
  }
  return null
}

function spawnWorker(api: NativeApi, progman: bigint): void {
  try {
    // Win10/11 常用参数；先发 0，再发 0xD/0x1，覆盖不同 Shell 版本
    api.SendMessageTimeoutW(progman, WM_SPAWN_WORKER, 0n, 0n, SMTO_NORMAL, 1000, null)
    api.SendMessageTimeoutW(
      progman,
      WM_SPAWN_WORKER,
      0xd,
      0x1,
      SMTO_NORMAL,
      1000,
      null
    )
  } catch (error) {
    console.warn('[wallpaper-layer] 触发 WorkerW 失败', error)
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

let cachedTarget: WallpaperHostTarget | null = null

function targetAlive(api: NativeApi, target: WallpaperHostTarget): boolean {
  try {
    if (!api.IsWindow(target.host)) return false
    if (target.insertAfter !== HWND_TOP && !api.IsWindow(target.insertAfter)) {
      return false
    }
    return true
  } catch {
    return false
  }
}

interface IconHostInfo {
  iconHost: bigint
  iconDefView: bigint
  parent: bigint | null
}

function findIconHost(api: NativeApi, progman: bigint | null): IconHostInfo | null {
  let worker = asHwnd(api.FindWindowExW(null, null, 'WorkerW', null))
  let guard = 0
  while (worker && guard < 200) {
    const defView = asHwnd(api.FindWindowExW(worker, null, 'SHELLDLL_DefView', null))
    if (defView) return { iconHost: worker, iconDefView: defView, parent: null }
    worker = asHwnd(api.FindWindowExW(null, worker, 'WorkerW', null))
    guard += 1
  }

  // Win11 部分版本把 WorkerW 放在 Progman 下面，需要再搜索一层
  if (progman) {
    let childWorker = asHwnd(api.FindWindowExW(progman, null, 'WorkerW', null))
    guard = 0
    while (childWorker && guard < 200) {
      const defView = asHwnd(
        api.FindWindowExW(childWorker, null, 'SHELLDLL_DefView', null)
      )
      if (defView) {
        return { iconHost: childWorker, iconDefView: defView, parent: progman }
      }
      childWorker = asHwnd(api.FindWindowExW(progman, childWorker, 'WorkerW', null))
      guard += 1
    }
  }
  return null
}

function behindIconHost(api: NativeApi, icon: IconHostInfo): WallpaperHostTarget | null {
  // 图标宿主之后（z-order 下方）的 WorkerW 才是真正的壁纸层
  const behind = asHwnd(api.FindWindowExW(icon.parent, icon.iconHost, 'WorkerW', null))
  if (!behind) return null
  return { host: behind, hostClass: 'WorkerW', insertAfter: HWND_TOP }
}

function resolveWallpaperHost(api: NativeApi): WallpaperHostTarget | null {
  const progman = asHwnd(api.FindWindowW('Progman', null))
  const existingIcon = findIconHost(api, progman)
  if (existingIcon) {
    const behind = behindIconHost(api, existingIcon)
    if (behind) return behind
  }

  // DefView 直接挂在 Progman 下时，Progman 会绘制静态壁纸盖住子窗口；
  // 必须先触发 Explorer 生成独立的壁纸 WorkerW，再挂载到该层。
  if (progman) {
    spawnWorker(api, progman)
    const deadline = Date.now() + 800
    while (Date.now() < deadline) {
      sleepSync(40)
      const icon = findIconHost(api, progman)
      if (!icon) continue
      const behind = behindIconHost(api, icon)
      if (behind) return behind
    }
  }

  const icon = findIconHost(api, progman)
  if (icon) {
    // 没有独立壁纸 WorkerW 时，退回到图标宿主内并排到 SHELLDLL_DefView 之下
    return {
      host: icon.iconHost,
      hostClass: className(api, icon.iconHost),
      insertAfter: icon.iconDefView
    }
  }

  const topDefView = asHwnd(api.FindWindowW('SHELLDLL_DefView', null))
  if (topDefView) {
    const parent = asHwnd(api.GetParent(topDefView))
    if (parent) {
      return { host: parent, hostClass: className(api, parent), insertAfter: topDefView }
    }
  }

  if (progman) {
    const direct = asHwnd(api.FindWindowExW(progman, null, 'SHELLDLL_DefView', null))
    return { host: progman, hostClass: 'Progman', insertAfter: direct ?? HWND_TOP }
  }
  return null
}

/**
 * 找到图标宿主后面的壁纸层。
 * 顺序：Progman 下的 WorkerW（图标视图所在窗口的下一个 WorkerW）→ Progman 自身。
 * 宿主仍有效时复用缓存，避免每 5 秒保活都向 Progman 重发 0x052C。
 */
export function findWallpaperHost(force = false): WallpaperHostTarget | null {
  const api = loadNative()
  if (!api) return null
  if (!force && cachedTarget && targetAlive(api, cachedTarget)) {
    const progman = asHwnd(api.FindWindowW('Progman', null))
    const icon = findIconHost(api, progman)
    const behind = icon ? behindIconHost(api, icon) : null
    if (!behind || behind.host === cachedTarget.host) return cachedTarget
    // 桌面层已切换到独立壁纸 WorkerW，替换掉旧的 Progman / 图标宿主缓存
    cachedTarget = behind
    return behind
  }
  try {
    const target = resolveWallpaperHost(api)
    cachedTarget = target
    return target
  } catch (error) {
    console.error('[wallpaper-layer] 查找桌面壁纸层失败', error)
    cachedTarget = null
    return null
  }
}

export function invalidateWallpaperHost(): void {
  cachedTarget = null
}

function virtualScreenSize(api: NativeApi): { width: number; height: number } {
  return {
    width: Math.max(1, Number(api.GetSystemMetrics(SM_CXVIRTUALSCREEN)) || 1),
    height: Math.max(1, Number(api.GetSystemMetrics(SM_CYVIRTUALSCREEN)) || 1)
  }
}

function hostClientSize(
  api: NativeApi,
  host: bigint
): { width: number; height: number } {
  try {
    const buffer = Buffer.alloc(16)
    if (api.GetClientRect(host, buffer)) {
      const width = buffer.readInt32LE(8) - buffer.readInt32LE(0)
      const height = buffer.readInt32LE(12) - buffer.readInt32LE(4)
      if (width > 0 && height > 0) return { width, height }
    }
  } catch {
    // 宿主窗口可能刚被销毁
  }
  return virtualScreenSize(api)
}

export function positionWallpaperWindow(hwnd: bigint, target: WallpaperHostTarget): boolean {
  const api = loadNative()
  if (!api) return false
  try {
    const { width, height } = hostClientSize(api, target.host)
    const flags =
      SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW
    const ok = api.SetWindowPos(
      hwnd,
      target.insertAfter,
      0,
      0,
      width,
      height,
      flags
    )
    if (!ok) {
      console.warn('[wallpaper-layer] SetWindowPos 失败', {
        hwnd: hwnd.toString(),
        host: target.host.toString(),
        width,
        height
      })
    }
    return Boolean(ok)
  } catch (error) {
    console.error('[wallpaper-layer] 调整壁纸窗口失败', error)
    return false
  }
}

/**
 * 把顶层 BrowserWindow 挂到桌面壁纸层。
 * 同时设置 WS_CHILD、WS_EX_NOACTIVATE、WS_EX_TRANSPARENT，保证不抢焦点、不接收鼠标。
 */
export function attachWallpaperWindow(hwnd: bigint): WallpaperAttachResult {
  const api = loadNative()
  if (!api) {
    return { ok: false, host: null, hostClass: '', parentClass: '', reason: 'native unavailable' }
  }
  const target = findWallpaperHost()
  if (!target) {
    return { ok: false, host: null, hostClass: '', parentClass: '', reason: 'desktop host not found' }
  }

  try {
    const style = styleOf(api, hwnd, GWL_STYLE)
    if (style !== null) {
      const next = (style & ~BigInt(WS_POPUP)) | BigInt(WS_CHILD)
      api.SetWindowLongPtrW(hwnd, GWL_STYLE, next)
    }
    const exStyle = styleOf(api, hwnd, GWL_EXSTYLE)
    if (exStyle !== null) {
      const next =
        (exStyle | BigInt(WS_EX_NOACTIVATE) | BigInt(WS_EX_TRANSPARENT) | BigInt(WS_EX_TOOLWINDOW)) &
        ~BigInt(WS_EX_APPWINDOW)
      api.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next)
    }

    api.SetParent(hwnd, target.host)
    const positioned = positionWallpaperWindow(hwnd, target)
    api.ShowWindow(hwnd, SW_SHOWNOACTIVATE)

    const parent = asHwnd(api.GetParent(hwnd))
    const parentClass = parent ? className(api, parent) : ''
    const attached = parent === target.host
    if (!attached) {
      console.warn('[wallpaper-layer] SetParent 未生效', {
        hwnd: hwnd.toString(),
        expected: target.host.toString(),
        parent: parent?.toString() ?? null,
        parentClass
      })
    }
    return {
      ok: attached && positioned,
      host: target.host.toString(),
      hostClass: target.hostClass,
      parentClass,
      reason: attached ? undefined : 'SetParent failed'
    }
  } catch (error) {
    console.error('[wallpaper-layer] 挂载壁纸窗口失败', error)
    return {
      ok: false,
      host: target.host.toString(),
      hostClass: target.hostClass,
      parentClass: '',
      reason: error instanceof Error ? error.message : String(error)
    }
  }
}

export function wallpaperWindowAttached(hwnd: bigint): boolean {
  const api = loadNative()
  if (!api) return false
  try {
    if (!api.IsWindow(hwnd)) return false
    const parent = asHwnd(api.GetParent(hwnd))
    if (!parent) return false
    const parentClass = className(api, parent)
    if (parentClass !== 'WorkerW' && parentClass !== 'Progman') return false
    const target = findWallpaperHost()
    // 被 Explorer 挪到图标宿主或旧 Progman 下时不算正确挂载，需要重新挂到壁纸 WorkerW
    return target ? parent === target.host : true
  } catch {
    return false
  }
}

export function wallpaperParentClass(hwnd: bigint): string {
  const api = loadNative()
  if (!api) return ''
  try {
    if (!api.IsWindow(hwnd)) return ''
    const parent = asHwnd(api.GetParent(hwnd))
    return parent ? className(api, parent) : ''
  } catch {
    return ''
  }
}

export function wallpaperWindowVisible(hwnd: bigint): boolean {
  const api = loadNative()
  if (!api) return false
  try {
    return Boolean(api.IsWindow(hwnd)) && Boolean(api.IsWindowVisible(hwnd))
  } catch {
    return false
  }
}

export function detachWallpaperWindow(hwnd: bigint): void {
  const api = loadNative()
  if (!api) return
  try {
    if (!api.IsWindow(hwnd)) return
    api.SetParent(hwnd, null)
  } catch {
    // 应用退出阶段窗口可能已被销毁
  }
}

export function probeWallpaperLayer(): Record<string, unknown> {
  const api = loadNative()
  if (!api) return { supported: false, reason: 'native unavailable' }
  try {
    const progman = asHwnd(api.FindWindowW('Progman', null))
    const target = findWallpaperHost(true)
    const workers: string[] = []
    let worker = asHwnd(api.FindWindowExW(null, null, 'WorkerW', null))
    let guard = 0
    while (worker && guard < 32) {
      const defView = asHwnd(api.FindWindowExW(worker, null, 'SHELLDLL_DefView', null))
      workers.push(
        `${worker.toString()}:${className(api, worker)}${defView ? '+DefView' : ''}`
      )
      worker = asHwnd(api.FindWindowExW(null, worker, 'WorkerW', null))
      guard += 1
    }
    return {
      supported: true,
      progman: progman?.toString() ?? null,
      host: target?.host.toString() ?? null,
      hostClass: target?.hostClass ?? '',
      workers
    }
  } catch (error) {
    return { supported: true, error: String(error) }
  }
}
