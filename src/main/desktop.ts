import { BrowserWindow } from 'electron'
import { createRequire } from 'node:module'
import type { Rect } from '../shared/types'

type NativeFn = (...args: any[]) => any

type KoffiLibrary = {
  func(signature: string): NativeFn
}

type KoffiApi = {
  load(path: string): KoffiLibrary
}

let koffiModule: KoffiApi | null | undefined

/**
 * 延迟加载 koffi：如果目标机器缺少 VC 运行库或原生模块加载失败，
 * 只降级桌面模式，不允许它在主进程启动阶段把整个应用带崩。
 */
function loadKoffi(): KoffiApi | null {
  if (koffiModule !== undefined) return koffiModule
  try {
    const requireNative = createRequire(__filename)
    const loaded = requireNative('koffi') as KoffiApi & { default?: KoffiApi }
    koffiModule = loaded.default ?? loaded
  } catch (error) {
    console.error('[desktop] koffi 原生模块加载失败，桌面模式已降级', error)
    koffiModule = null
  }
  return koffiModule
}

type NativeApi = {
  user32: any
  gdi32: any
  FindWindowW: NativeFn
  FindWindowExW: NativeFn
  GetWindow: NativeFn
  GetClassNameW: NativeFn
  SetWindowLongPtrW: NativeFn
  GetWindowLongPtrW: NativeFn
  SetParent: NativeFn
  GetParent: NativeFn
  GetAncestor: NativeFn
  IsWindow: NativeFn
  IsWindowVisible: NativeFn
  IsIconic: NativeFn
  ShowWindow: NativeFn
  SetWindowPos: NativeFn
  SetWindowRgn: NativeFn
  GetWindowRgnBox: NativeFn
  CreateRectRgn: NativeFn
  CombineRgn: NativeFn
  DeleteObject: NativeFn
}

const GWLP_HWNDPARENT = -8
const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const GW_OWNER = 4
const GW_HWNDPREV = 3
const SW_SHOWNOACTIVATE = 4
const RGN_OR = 2
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOACTIVATE = 0x0010
const HWND_BOTTOM = 1n
const WS_EX_TOPMOST = 0x00000008
const WS_CHILD = 0x40000000
const WS_POPUP = 0x80000000

type DesktopLayerMode = 'owner' | 'parent' | 'bottom' | 'above'

function desktopLayerMode(): DesktopLayerMode {
  const value = (process.env.PET_DESKTOP_LAYER ?? '').toLowerCase()
  if (value === 'above' || value === 'bottom' || value === 'parent' || value === 'owner') return value
  return 'parent'
}

let native: NativeApi | null | undefined
let cachedHost: bigint | null = null

function loadNative(): NativeApi | null {
  if (native !== undefined) return native
  if (process.platform !== 'win32') {
    native = null
    return native
  }
  try {
    const koffi = loadKoffi()
    if (!koffi) {
      native = null
      return native
    }
    const user32 = koffi.load('user32.dll')
    const gdi32 = koffi.load('gdi32.dll')
    native = {
      user32,
      gdi32,
      FindWindowW: user32.func('void* FindWindowW(str16, str16)'),
      FindWindowExW: user32.func('void* FindWindowExW(void*, void*, str16, str16)'),
      GetWindow: user32.func('void* GetWindow(void*, uint)'),
      GetClassNameW: user32.func('int GetClassNameW(void*, void*, int)'),
      SetWindowLongPtrW: user32.func('intptr_t SetWindowLongPtrW(void*, int, intptr_t)'),
      GetWindowLongPtrW: user32.func('intptr_t GetWindowLongPtrW(void*, int)'),
      SetParent: user32.func('void* SetParent(void*, void*)'),
      GetParent: user32.func('void* GetParent(void*)'),
      GetAncestor: user32.func('void* GetAncestor(void*, uint)'),
      IsWindow: user32.func('bool IsWindow(void*)'),
      IsWindowVisible: user32.func('bool IsWindowVisible(void*)'),
      IsIconic: user32.func('bool IsIconic(void*)'),
      ShowWindow: user32.func('bool ShowWindow(void*, int)'),
      SetWindowPos: user32.func('bool SetWindowPos(void*, void*, int, int, int, int, uint)'),
      SetWindowRgn: user32.func('int SetWindowRgn(void*, void*, bool)'),
      GetWindowRgnBox: user32.func('int GetWindowRgnBox(void*, void*)'),
      CreateRectRgn: gdi32.func('void* CreateRectRgn(int, int, int, int)'),
      CombineRgn: gdi32.func('int CombineRgn(void*, void*, void*, int)'),
      DeleteObject: gdi32.func('bool DeleteObject(void*)')
    }
  } catch (error) {
    console.error('[desktop] 原生接口加载失败', error)
    native = null
  }
  return native
}

export function windowHandle(win: BrowserWindow): bigint | null {
  try {
    const buffer = win.getNativeWindowHandle()
    if (buffer.length >= 8) return buffer.readBigUInt64LE(0)
    if (buffer.length >= 4) return BigInt(buffer.readUInt32LE(0))
    return null
  } catch {
    return null
  }
}

function className(api: NativeApi, hwnd: bigint): string {
  const buffer = Buffer.alloc(512)
  const length = api.GetClassNameW(hwnd, buffer, 256)
  if (!Number.isFinite(length) || length <= 0) return ''
  return buffer.toString('utf16le', 0, Math.min(Number(length), 255) * 2)
}

/**
 * 找到桌面图标层的宿主窗口。优先 SHELLDLL_DefView（图标视图），
 * 找不到时退回 Progman。
 */
export function findDesktopHost(): bigint | null {
  const api = loadNative()
  if (!api) return null
  try {
    const progman = api.FindWindowW('Progman', null) as bigint | null
    if (progman) {
      const direct = api.FindWindowExW(progman, null, 'SHELLDLL_DefView', null) as bigint | null
      if (direct) {
        cachedHost = direct
        return direct
      }
    }

    let worker = api.FindWindowExW(null, null, 'WorkerW', null) as bigint | null
    let guard = 0
    while (worker && guard < 200) {
      const defView = api.FindWindowExW(
        worker,
        null,
        'SHELLDLL_DefView',
        null
      ) as bigint | null
      if (defView) {
        cachedHost = defView
        return defView
      }
      worker = api.FindWindowExW(null, worker, 'WorkerW', null) as bigint | null
      guard += 1
    }

    const topLevel = api.FindWindowW('SHELLDLL_DefView', null) as bigint | null
    if (topLevel) {
      cachedHost = topLevel
      return topLevel
    }

    if (progman) {
      cachedHost = progman
      return progman
    }
  } catch (error) {
    console.error('[desktop] 查找桌面宿主失败', error)
  }
  return null
}

export type DesktopLayerInfo = {
  hwnd: string | null
  host: string | null
  hostClass: string
  owner: string | null
  parent: string | null
  mode: DesktopLayerMode
  style: string | null
  exStyle: string | null
  topmost: boolean
  child: boolean
  ok: boolean
}

function styleOf(api: NativeApi, hwnd: bigint, index: number): bigint | null {
  try {
    const value = api.GetWindowLongPtrW(hwnd, index)
    return typeof value === 'bigint' ? value : BigInt(Number(value))
  } catch {
    return null
  }
}

function findProgman(api: NativeApi): bigint | null {
  try {
    return (api.FindWindowW('Progman', null) as bigint | null) ?? null
  } catch {
    return null
  }
}

/**
 * 放到桌面（Progman）正上方、所有普通窗口下方。
 * 这是“壁纸层”的 z-order 位置：应用窗口会盖住它，显示桌面时它仍可见。
 */
function placeAboveDesktop(api: NativeApi, hwnd: bigint): boolean {
  const root = findDesktopRoot()
  if (!root) return false
  try {
    const above = (api.GetWindow(root, GW_HWNDPREV) as bigint | null) ?? null
    if (above === hwnd) return true
    if (!above) return false
    api.SetWindowPos(hwnd, above, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
    return (api.GetWindow(root, GW_HWNDPREV) as bigint | null) === hwnd
  } catch {
    return false
  }
}

function findIconList(api: NativeApi, host: bigint): bigint | null {
  try {
    return (api.FindWindowExW(host, null, 'SysListView32', null) as bigint | null) ?? null
  } catch {
    return null
  }
}

/**
 * 作为桌面子窗口时，把宠物放到图标列表之上（输入和绘制都在图标层上方）。
 */
/**
 * 小型输入层使用独立顶层窗口，放在桌面根窗口之上、普通应用窗口之下。
 * 相比作为 DefView 子窗口，z-order 更稳定，不会被图标列表盖住。
 */
export function attachDesktopOverlay(win: BrowserWindow): boolean {
  const api = loadNative()
  const hwnd = windowHandle(win)
  if (!api || !hwnd) return false
  try {
    api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0n)
    const ok = placeAboveDesktop(api, hwnd)
    console.log('[desktop] 输入层 above 设置', ok)
    return ok
  } catch (error) {
    console.error('[desktop] 输入层 above 设置失败', error)
    return false
  }
}

function placeAboveIconList(api: NativeApi, hwnd: bigint, host: bigint): boolean {
  try {
    api.SetWindowPos(hwnd, 0n, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
    const list = findIconList(api, host)
    if (list) {
      api.SetWindowPos(list, hwnd, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
    }
    return (api.GetWindow(host, 5) as bigint | null) === hwnd
  } catch {
    return false
  }
}

function layerInfo(
  api: NativeApi,
  hwnd: bigint,
  host: bigint | null,
  mode: DesktopLayerMode,
  ok: boolean
): DesktopLayerInfo {
  const owner = (api.GetWindow(hwnd, GW_OWNER) as bigint | null) ?? null
  const parent = (api.GetParent(hwnd) as bigint | null) ?? null
  const style = styleOf(api, hwnd, GWL_STYLE)
  const exStyle = styleOf(api, hwnd, GWL_EXSTYLE)
  return {
    hwnd: hwnd.toString(),
    host: host?.toString() ?? null,
    hostClass: host ? className(api, host) : '',
    owner: owner?.toString() ?? null,
    parent: parent?.toString() ?? null,
    mode,
    style: style?.toString() ?? null,
    exStyle: exStyle?.toString() ?? null,
    topmost: Boolean(exStyle && Number(exStyle) & WS_EX_TOPMOST),
    child: Boolean(style && Number(style) & WS_CHILD),
    ok
  }
}

/**
 * 桌面图标宿主（SHELLDLL_DefView）所在的顶层窗口。
 * Win10/11 上它通常是 WorkerW，而不是 Progman；做 z-order 必须以它为准。
 */
export function findDesktopRoot(): bigint | null {
  const api = loadNative()
  if (!api) return null
  const host = findDesktopHost()
  if (!host) return findProgman(api)
  try {
    const root = api.GetAncestor(host, 2) as bigint | null
    return root ?? host
  } catch {
    return host
  }
}

/**
 * 把窗口挂到桌面图标宿主下：位于桌面图标之上、普通应用窗口之下。
 * 返回值仅用于诊断。
 */
export function attachDesktopOwner(win: BrowserWindow): DesktopLayerInfo {
  const api = loadNative()
  const hwnd = windowHandle(win)
  const mode = desktopLayerMode()
  if (!api || !hwnd) {
    return {
      hwnd: hwnd?.toString() ?? null,
      host: null,
      hostClass: '',
      owner: null,
      parent: null,
      mode,
      style: null,
      exStyle: null,
      topmost: false,
      child: false,
      ok: false
    }
  }
  if (mode === 'above') {
    try {
      api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0n)
      const root = findDesktopRoot()
      const ok = placeAboveDesktop(api, hwnd)
      const info = layerInfo(api, hwnd, root, mode, ok)
      console.log('[desktop] above 设置', JSON.stringify(info))
      return info
    } catch (error) {
      console.error('[desktop] above 设置失败', error)
      return layerInfo(api, hwnd, null, mode, false)
    }
  }

  if (mode === 'bottom') {
    try {
      api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0n)
      api.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
      const info = layerInfo(api, hwnd, null, mode, true)
      console.log('[desktop] bottom 设置', JSON.stringify(info))
      return info
    } catch (error) {
      console.error('[desktop] bottom 设置失败', error)
      return layerInfo(api, hwnd, null, mode, false)
    }
  }

  const host = findDesktopHost()
  if (!host) return layerInfo(api, hwnd, null, mode, false)

  try {
    if (mode === 'parent') {
      const style = styleOf(api, hwnd, GWL_STYLE)
      if (style !== null) {
        const next = (style & ~BigInt(WS_POPUP)) | BigInt(WS_CHILD)
        api.SetWindowLongPtrW(hwnd, GWL_STYLE, next)
      }
      api.SetParent(hwnd, host)
      placeAboveIconList(api, hwnd, host)
    } else {
      api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, host)
      api.SetWindowPos(hwnd, host, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
    }
    const parent = (api.GetParent(hwnd) as bigint | null) ?? null
    const owner = (api.GetWindow(hwnd, GW_OWNER) as bigint | null) ?? null
    const ok =
      mode === 'parent'
        ? Boolean(parent && parent === host && (api.GetWindow(host, 5) as bigint | null) === hwnd)
        : Boolean(owner && owner === host)
    const info = layerInfo(api, hwnd, host, mode, ok)
    console.log('[desktop] layer 设置', JSON.stringify(info))
    return info
  } catch (error) {
    console.error('[desktop] layer 设置失败', error)
    return layerInfo(api, hwnd, host, mode, false)
  }
}

export function isWindowVisible(win: BrowserWindow): boolean {
  const api = loadNative()
  const hwnd = windowHandle(win)
  if (!api || !hwnd) return false
  try {
    return Boolean(api.IsWindowVisible(hwnd))
  } catch {
    return false
  }
}

/**
 * Win+D / 显示桌面 / Explorer 重启后的保活。
 * 返回本次是否执行了恢复动作。
 */
export function ensureDesktopVisible(win: BrowserWindow): boolean {
  const api = loadNative()
  const hwnd = windowHandle(win)
  if (!api || !hwnd) return false
  const mode = desktopLayerMode()
  try {
    if (!api.IsWindow(hwnd)) return false

    let acted = false
    const visible = Boolean(api.IsWindowVisible(hwnd))

    if (mode === 'above') {
      const owner = api.GetWindow(hwnd, GW_OWNER) as bigint | null
      if (owner) {
        api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0n)
        acted = true
      }
      if (api.IsIconic(hwnd)) {
        api.ShowWindow(hwnd, 9)
        acted = true
      } else if (!visible) {
        api.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
        acted = true
      }
      const root = findDesktopRoot()
      if (root && (api.GetWindow(root, GW_HWNDPREV) as bigint | null) !== hwnd) {
        if (placeAboveDesktop(api, hwnd)) acted = true
      }
    } else if (mode === 'bottom') {
      const owner = api.GetWindow(hwnd, GW_OWNER) as bigint | null
      if (owner) {
        api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0n)
        acted = true
      }
      if (api.IsIconic(hwnd)) {
        api.ShowWindow(hwnd, 9)
        acted = true
      } else if (!visible) {
        api.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
        acted = true
      }
      // 每次保活都压回普通窗口的底部，避免 showInactive 把它抬到应用窗口之上
      api.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE)
    } else {
      let host = cachedHost
      if (!host || !api.IsWindow(host)) host = findDesktopHost()
      if (!host) return false

      if (mode === 'parent') {
        const parent = api.GetParent(hwnd) as bigint | null
        const topChild = api.GetWindow(host, 5) as bigint | null
        if (!parent || parent !== host || topChild !== hwnd) {
          const style = styleOf(api, hwnd, GWL_STYLE)
          if (style !== null) {
            api.SetWindowLongPtrW(
              hwnd,
              GWL_STYLE,
              (style & ~BigInt(WS_POPUP)) | BigInt(WS_CHILD)
            )
          }
          api.SetParent(hwnd, host)
          placeAboveIconList(api, hwnd, host)
          acted = true
        }
      } else {
        const owner = api.GetWindow(hwnd, GW_OWNER) as bigint | null
        if (!owner || owner !== host) {
          api.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, host)
          acted = true
        }
      }

      if (!visible) {
        api.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
        acted = true
      }

      if (acted) {
        api.SetWindowPos(
          hwnd,
          mode === 'parent' ? 0n : host,
          0,
          0,
          0,
          0,
          SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
        )
      }
    }

    if (acted) {
      console.log(
        '[desktop] 恢复桌面窗口',
        JSON.stringify({
          hwnd: hwnd.toString(),
          mode,
          visible: Boolean(api.IsWindowVisible(hwnd))
        })
      )
    }
    return acted
  } catch (error) {
    console.error('[desktop] 桌面窗口保活失败', error)
    return false
  }
}

export type RegionRequest = {
  rects: Rect[]
  scaleFactor: number
}

/**
 * 用窗口区域实现鼠标穿透。rects 是渲染进程的 CSS 像素坐标。
 * 区域坐标必须乘 DPI 缩放，转换成物理像素。
 */
export function applyWindowRegion(win: BrowserWindow, request: RegionRequest | null): boolean {
  const api = loadNative()
  const hwnd = windowHandle(win)
  if (!api || !hwnd) return false
  try {
    const sf = request?.scaleFactor && request.scaleFactor > 0 ? request.scaleFactor : 1
    const rects = (request?.rects ?? [])
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .slice(0, 32)

    let region: bigint | null = null
    if (!rects.length) {
      region = api.CreateRectRgn(0, 0, 0, 0) as bigint
    } else {
      for (const rect of rects) {
        const left = Math.round(rect.x * sf)
        const top = Math.round(rect.y * sf)
        const right = Math.round((rect.x + rect.width) * sf)
        const bottom = Math.round((rect.y + rect.height) * sf)
        if (right <= left || bottom <= top) continue
        const piece = api.CreateRectRgn(left, top, right, bottom) as bigint
        if (!region) {
          region = piece
        } else {
          api.CombineRgn(region, region, piece, RGN_OR)
          api.DeleteObject(piece)
        }
      }
    }

    if (!region) region = api.CreateRectRgn(0, 0, 0, 0) as bigint
    const result = api.SetWindowRgn(hwnd, region, true)
    if (!result) {
      // 失败时区域仍归我们所有，需要释放
      api.DeleteObject(region)
      console.warn('[desktop] SetWindowRgn 失败', JSON.stringify({ hwnd: hwnd.toString(), rects }))
      return false
    }
    return true
  } catch (error) {
    console.error('[desktop] 设置窗口区域失败', error)
    return false
  }
}

export function clearWindowRegion(win: BrowserWindow): void {
  const api = loadNative()
  const hwnd = windowHandle(win)
  if (!api || !hwnd) return
  try {
    api.SetWindowRgn(hwnd, null, true)
  } catch {
    // 窗口可能已销毁
  }
}

export function probeDesktop(): Record<string, unknown> {
  const api = loadNative()
  if (!api) return { supported: false, reason: 'native api unavailable' }
  try {
    const progman = api.FindWindowW('Progman', null) as bigint | null
    const host = findDesktopHost()
    const root = findDesktopRoot()
    return {
      supported: true,
      progman: progman?.toString() ?? null,
      progmanClass: progman ? className(api, progman) : '',
      host: host?.toString() ?? null,
      hostClass: host ? className(api, host) : '',
      root: root?.toString() ?? null,
      rootClass: root ? className(api, root) : ''
    }
  } catch (error) {
    return { supported: true, error: String(error) }
  }
}
