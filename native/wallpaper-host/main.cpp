// Casepet 原生动态壁纸宿主：纯 Win32 + GDI+，启动快、内存小。
// 以桌面 WorkerW 子窗口渲染时段壁纸并交叉淡入淡出，同时提供本地 HTTP 控制通道。

#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <objidl.h>
#include <gdiplus.h>
#include <shlobj.h>
#include <bcrypt.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <cwctype>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr UINT kWmReload = WM_APP + 1;
constexpr UINT kWmStop = WM_APP + 2;
constexpr UINT_PTR kTimerTick = 1;
constexpr UINT_PTR kTimerAnim = 2;
constexpr UINT kWmSpawnWorker = 0x052C;
constexpr int kMaxSlots = 24;

struct SlotConfig {
  int minutes = 0;
  std::wstring path;
};

struct RuntimeConfig {
  bool enabled = true;
  int transitionMs = 4000;
  std::wstring timezone = L"system";
  std::wstring standalonePath;
  std::vector<SlotConfig> slots;
};

struct FileSig {
  uint64_t writeTime = 0;
  uint64_t size = 0;
  bool valid = false;
};

struct StatusSnapshot {
  bool initialized = false;
  bool running = false;
  bool attached = false;
  std::wstring hostClass;
  std::wstring lastError;
  uint64_t hwnd = 0;
};

struct HostTarget {
  bool valid = false;
  HWND host = nullptr;
  HWND insertAfter = HWND_TOP;
  std::wstring hostClass;
};

struct IconHost {
  bool found = false;
  HWND iconHost = nullptr;
  HWND defView = nullptr;
  HWND parent = nullptr;
};

HINSTANCE g_instance = nullptr;
HANDLE g_instanceMutex = nullptr;
std::wstring g_dataDir;
std::wstring g_runtimePath;
std::wstring g_statePath;
std::wstring g_backupPath;
std::wstring g_logPath;

HMODULE g_gdiplusModule = nullptr;
ULONG_PTR g_gdiplusToken = 0;

HWND g_controlHwnd = nullptr;
HWND g_wallpaperHwnd = nullptr;
HWND g_attachedHost = nullptr;
bool g_attached = false;
bool g_initialized = false;
bool g_quitting = false;
bool g_windowSpawnTried = false;
DWORD g_mainThreadId = 0;

std::mutex g_statusMutex;
StatusSnapshot g_status;
std::string g_token;

RuntimeConfig g_runtime;
FileSig g_runtimeSig;
bool g_runtimeLoaded = false;
std::wstring g_requestedPath;
bool g_requestedValid = false;
std::wstring g_configError;
std::wstring g_imageError;
std::wstring g_attachError;

std::unique_ptr<Gdiplus::Image> g_currentImage;
std::unique_ptr<Gdiplus::Image> g_oldImage;
std::wstring g_currentPath;
bool g_transitioning = false;
uint64_t g_transitionStart = 0;
int g_transitionDuration = 0;
std::wstring g_desiredPath;
uint64_t g_lastSystemSyncAt = 0;

HDC g_memDC = nullptr;
HBITMAP g_backBitmap = nullptr;
HGDIOBJ g_backOldBitmap = nullptr;
int g_backWidth = 0;
int g_backHeight = 0;

SOCKET g_listenSocket = INVALID_SOCKET;
std::thread g_httpThread;
std::atomic<bool> g_httpStop{false};

std::mutex g_syncMutex;
std::condition_variable g_syncCv;
std::wstring g_syncRequestedPath;
bool g_syncHasRequest = false;
bool g_syncStopRequested = false;
std::thread g_syncThread;

const wchar_t* kWndClass = L"CasepetWallpaperNativeWindow";

std::string WideToUtf8(const std::wstring& value) {
  if (value.empty()) return {};
  int length = WideCharToMultiByte(
      CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
  if (length <= 0) return {};
  std::string out(static_cast<size_t>(length), '\0');
  WideCharToMultiByte(
      CP_UTF8, 0, value.data(), static_cast<int>(value.size()), &out[0], length, nullptr, nullptr);
  return out;
}

std::wstring Utf8ToWide(const std::string& value) {
  if (value.empty()) return {};
  int length = MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0);
  if (length <= 0) return {};
  std::wstring out(static_cast<size_t>(length), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), &out[0], length);
  return out;
}

std::wstring ClassNameOf(HWND hwnd) {
  if (!hwnd) return {};
  wchar_t buffer[256] = {};
  int length = GetClassNameW(hwnd, buffer, 256);
  if (length <= 0) return {};
  return std::wstring(buffer, static_cast<size_t>(std::min(length, 255)));
}

void LogLine(const std::wstring& message) {
  if (g_logPath.empty()) return;
  FILE* file = nullptr;
  if (_wfopen_s(&file, g_logPath.c_str(), L"ab") != 0 || !file) return;
  SYSTEMTIME now;
  GetLocalTime(&now);
  char prefix[64];
  int n = std::snprintf(
      prefix, sizeof(prefix), "[%04d-%02d-%02d %02d:%02d:%02d] ",
      now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
  if (n > 0) fwrite(prefix, 1, static_cast<size_t>(n), file);
  std::string utf8 = WideToUtf8(message);
  fwrite(utf8.data(), 1, utf8.size(), file);
  fwrite("\r\n", 1, 2, file);
  fclose(file);
}

std::wstring AppDataDir() {
  wchar_t path[MAX_PATH] = {};
  if (SUCCEEDED(SHGetFolderPathW(nullptr, CSIDL_APPDATA, nullptr, 0, path))) {
    return path;
  }
  const wchar_t* env = _wgetenv(L"APPDATA");
  return env ? env : L"";
}

void InitPaths() {
  g_dataDir = AppDataDir() + L"\\uttu-desktop-pet";
  CreateDirectoryW(g_dataDir.c_str(), nullptr);
  g_runtimePath = g_dataDir + L"\\dynamic-wallpaper-runtime.txt";
  g_statePath = g_dataDir + L"\\wallpaper-host.json";
  g_backupPath = g_dataDir + L"\\dynamic-wallpaper-os-backup.json";
  g_logPath = g_dataDir + L"\\wallpaper-host.log";
}

bool ReadAllBytes(const std::wstring& path, std::string& out) {
  FILE* file = nullptr;
  if (_wfopen_s(&file, path.c_str(), L"rb") != 0 || !file) return false;
  if (fseek(file, 0, SEEK_END) != 0) {
    fclose(file);
    return false;
  }
  long size = ftell(file);
  if (size < 0 || size > 8 * 1024 * 1024) {
    fclose(file);
    return false;
  }
  rewind(file);
  out.resize(static_cast<size_t>(size));
  if (size > 0 && fread(&out[0], 1, static_cast<size_t>(size), file) != static_cast<size_t>(size)) {
    fclose(file);
    return false;
  }
  fclose(file);
  return true;
}

bool WriteBytesAtomic(const std::wstring& path, const std::string& content) {
  std::wstring temp = path + L"." + std::to_wstring(GetCurrentProcessId()) + L".tmp";
  FILE* file = nullptr;
  if (_wfopen_s(&file, temp.c_str(), L"wb") != 0 || !file) return false;
  bool ok = content.empty() || fwrite(content.data(), 1, content.size(), file) == content.size();
  if (fclose(file) != 0) ok = false;
  if (!ok) {
    DeleteFileW(temp.c_str());
    return false;
  }
  if (!MoveFileExW(temp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
    DeleteFileW(temp.c_str());
    return false;
  }
  return true;
}

FileSig GetFileSig(const std::wstring& path) {
  WIN32_FILE_ATTRIBUTE_DATA data{};
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &data)) return {};
  FileSig sig;
  sig.writeTime =
      (static_cast<uint64_t>(data.ftLastWriteTime.dwHighDateTime) << 32) |
      data.ftLastWriteTime.dwLowDateTime;
  sig.size = (static_cast<uint64_t>(data.nFileSizeHigh) << 32) | data.nFileSizeLow;
  sig.valid = true;
  return sig;
}

bool SameSig(const FileSig& a, const FileSig& b) {
  return a.valid == b.valid && a.writeTime == b.writeTime && a.size == b.size;
}

std::string JsonEscape(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 8);
  for (unsigned char c : input) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buffer[8];
          std::snprintf(buffer, sizeof(buffer), "\\u%04x", c);
          out += buffer;
        } else {
          out += static_cast<char>(c);
        }
        break;
    }
  }
  return out;
}

std::wstring CurrentError() {
  if (!g_attachError.empty()) return g_attachError;
  if (!g_configError.empty()) return g_configError;
  return g_imageError;
}

std::string CurrentErrorUtf8() {
  return WideToUtf8(CurrentError());
}

void UpdateStatus() {
  StatusSnapshot snapshot;
  snapshot.initialized = g_initialized;
  HWND hwnd = g_wallpaperHwnd;
  if (hwnd && IsWindow(hwnd)) {
    snapshot.running = true;
    snapshot.hwnd = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(hwnd));
    HWND parent = GetParent(hwnd);
    if (parent) snapshot.hostClass = ClassNameOf(parent);
    snapshot.attached =
        g_attached && g_attachedHost && parent == g_attachedHost && IsWindow(g_attachedHost);
  }
  snapshot.lastError = CurrentError();
  std::lock_guard<std::mutex> lock(g_statusMutex);
  g_status = snapshot;
}

std::string BuildStatusJson(bool ok, const std::string* errorOverride = nullptr) {
  StatusSnapshot snapshot;
  {
    std::lock_guard<std::mutex> lock(g_statusMutex);
    snapshot = g_status;
  }
  std::string error = errorOverride ? *errorOverride : WideToUtf8(snapshot.lastError);
  bool hasError = !error.empty();
  bool ready = snapshot.initialized && snapshot.running && snapshot.attached && !hasError;
  std::string hostClass = WideToUtf8(snapshot.hostClass);
  std::string json = "{";
  json += "\"ok\":" + std::string(ok ? "true" : "false");
  json += ",\"pid\":" + std::to_string(GetCurrentProcessId());
  json += ",\"initialized\":" + std::string(snapshot.initialized ? "true" : "false");
  json += ",\"ready\":" + std::string(ready ? "true" : "false");
  json += ",\"running\":" + std::string(snapshot.running ? "true" : "false");
  json += ",\"attached\":" + std::string(snapshot.attached ? "true" : "false");
  json += ",\"hostClass\":\"" + JsonEscape(hostClass) + "\"";
  json += ",\"hwnd\":" + (snapshot.hwnd ? "\"" + std::to_string(snapshot.hwnd) + "\"" : "null");
  json += ",\"lastError\":" + (hasError ? "\"" + JsonEscape(error) + "\"" : "null");
  if (!ok) {
    json += ",\"error\":\"" + JsonEscape(hasError ? error : WideToUtf8(L"壁纸宿主启动失败")) + "\"";
  }
  json += "}";
  return json;
}

int ParseClockMinutes(const std::wstring& value) {
  size_t colon = value.find(L':');
  if (colon == std::wstring::npos) return -1;
  int hour = _wtoi(value.substr(0, colon).c_str());
  int minute = _wtoi(value.substr(colon + 1).c_str());
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return -1;
  return hour * 60 + minute;
}

bool ParseRuntimeText(const std::string& text, RuntimeConfig& out) {
  RuntimeConfig cfg;
  size_t start = 0;
  while (start <= text.size()) {
    size_t end = text.find('\n', start);
    if (end == std::string::npos) end = text.size();
    std::string line = text.substr(start, end - start);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    start = end + 1;
    if (line.empty()) continue;
    size_t eq = line.find('=');
    if (eq == std::string::npos) continue;
    std::string key = line.substr(0, eq);
    std::string value = line.substr(eq + 1);
    if (key == "enabled") {
      cfg.enabled = value == "1" || value == "true";
    } else if (key == "transitionMs") {
      int ms = std::atoi(value.c_str());
      cfg.transitionMs = std::max(0, std::min(15000, ms));
    } else if (key == "timezone") {
      cfg.timezone = Utf8ToWide(value);
      if (cfg.timezone.empty()) cfg.timezone = L"system";
    } else if (key == "standalonePath") {
      cfg.standalonePath = Utf8ToWide(value);
    } else if (key == "slot") {
      size_t bar = value.find('|');
      if (bar == std::string::npos) continue;
      std::wstring time = Utf8ToWide(value.substr(0, bar));
      int minutes = ParseClockMinutes(time);
      std::wstring path = Utf8ToWide(value.substr(bar + 1));
      if (minutes >= 0 && !path.empty() && cfg.slots.size() < kMaxSlots) {
        cfg.slots.push_back({minutes, path});
      }
    }
  }
  std::stable_sort(
      cfg.slots.begin(), cfg.slots.end(),
      [](const SlotConfig& a, const SlotConfig& b) { return a.minutes < b.minutes; });
  out = cfg;
  return true;
}

int DayOfWeek(int year, int month, int day) {
  static const int t[] = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4};
  if (month < 3) year -= 1;
  return (year + year / 4 - year / 100 + year / 400 + t[month - 1] + day) % 7;
}

int DaysInMonth(int year, int month) {
  static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month == 2) {
    bool leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    return leap ? 29 : 28;
  }
  return days[month - 1];
}

int LastSundayDay(int year, int month) {
  int last = DaysInMonth(year, month);
  int dow = DayOfWeek(year, month, last);
  return last - dow;
}

int NthSundayDay(int year, int month, int nth) {
  int firstDow = DayOfWeek(year, month, 1);
  int firstSunday = 1 + ((7 - firstDow) % 7);
  return firstSunday + (nth - 1) * 7;
}

uint64_t UtcFileTime(const SYSTEMTIME& utc) {
  FILETIME ft{};
  if (!SystemTimeToFileTime(&utc, &ft)) return 0;
  return (static_cast<uint64_t>(ft.dwHighDateTime) << 32) | ft.dwLowDateTime;
}

int MinutesInTimezone(const std::wstring& timezone) {
  SYSTEMTIME now;
  GetLocalTime(&now);
  if (timezone.empty() || _wcsicmp(timezone.c_str(), L"system") == 0) {
    return now.wHour * 60 + now.wMinute;
  }
  int utcMinutes = 0;
  int offsetMinutes = 0;
  if (_wcsicmp(timezone.c_str(), L"UTC") == 0) {
    GetSystemTime(&now);
    utcMinutes = now.wHour * 60 + now.wMinute;
    offsetMinutes = 0;
  } else if (_wcsicmp(timezone.c_str(), L"Asia/Shanghai") == 0) {
    GetSystemTime(&now);
    utcMinutes = now.wHour * 60 + now.wMinute;
    offsetMinutes = 8 * 60;
  } else if (_wcsicmp(timezone.c_str(), L"Asia/Tokyo") == 0) {
    GetSystemTime(&now);
    utcMinutes = now.wHour * 60 + now.wMinute;
    offsetMinutes = 9 * 60;
  } else if (_wcsicmp(timezone.c_str(), L"Europe/London") == 0) {
    GetSystemTime(&now);
    utcMinutes = now.wHour * 60 + now.wMinute;
    SYSTEMTIME start{};
    start.wYear = now.wYear;
    start.wMonth = 3;
    start.wDay = static_cast<WORD>(LastSundayDay(now.wYear, 3));
    start.wHour = 1;
    SYSTEMTIME end{};
    end.wYear = now.wYear;
    end.wMonth = 10;
    end.wDay = static_cast<WORD>(LastSundayDay(now.wYear, 10));
    end.wHour = 1;
    uint64_t current = UtcFileTime(now);
    offsetMinutes = (current >= UtcFileTime(start) && current < UtcFileTime(end)) ? 60 : 0;
  } else if (_wcsicmp(timezone.c_str(), L"America/New_York") == 0) {
    GetSystemTime(&now);
    utcMinutes = now.wHour * 60 + now.wMinute;
    SYSTEMTIME start{};
    start.wYear = now.wYear;
    start.wMonth = 3;
    start.wDay = static_cast<WORD>(NthSundayDay(now.wYear, 3, 2));
    start.wHour = 7;
    SYSTEMTIME end{};
    end.wYear = now.wYear;
    end.wMonth = 11;
    end.wDay = static_cast<WORD>(NthSundayDay(now.wYear, 11, 1));
    end.wHour = 6;
    uint64_t current = UtcFileTime(now);
    offsetMinutes = (current >= UtcFileTime(start) && current < UtcFileTime(end)) ? -4 * 60 : -5 * 60;
  } else {
    GetLocalTime(&now);
    return now.wHour * 60 + now.wMinute;
  }
  int total = utcMinutes + offsetMinutes;
  total %= 1440;
  if (total < 0) total += 1440;
  return total;
}

std::wstring ResolveDesiredPath(const RuntimeConfig& cfg) {
  if (!cfg.standalonePath.empty()) return cfg.standalonePath;
  if (cfg.slots.empty()) return {};
  int minutes = MinutesInTimezone(cfg.timezone);
  int active = -1;
  int activeMinutes = -1;
  for (size_t i = 0; i < cfg.slots.size(); ++i) {
    int value = cfg.slots[i].minutes;
    if (value <= minutes && value >= activeMinutes) {
      active = static_cast<int>(i);
      activeMinutes = value;
    }
  }
  if (active < 0) {
    int latest = -1;
    for (size_t i = 0; i < cfg.slots.size(); ++i) {
      int value = cfg.slots[i].minutes;
      if (value >= latest) {
        latest = value;
        active = static_cast<int>(i);
      }
    }
  }
  if (active < 0) return {};
  return cfg.slots[static_cast<size_t>(active)].path;
}

std::unique_ptr<Gdiplus::Image> LoadImageFile(const std::wstring& path) {
  if (path.empty()) return nullptr;
  if (GetFileAttributesW(path.c_str()) == INVALID_FILE_ATTRIBUTES) return nullptr;
  auto image = std::make_unique<Gdiplus::Image>(path.c_str());
  if (!image || image->GetLastStatus() != Gdiplus::Ok) return nullptr;
  if (image->GetWidth() == 0 || image->GetHeight() == 0) return nullptr;
  return image;
}

bool ApplyDesiredPath(const std::wstring& path, bool forceImmediate = false) {
  if (path.empty()) {
    g_imageError = L"未找到可用的壁纸文件";
    UpdateStatus();
    return false;
  }
  if (g_requestedValid && path == g_requestedPath && g_currentImage) return true;
  auto nextImage = LoadImageFile(path);
  if (!nextImage) {
    g_imageError = L"无法加载壁纸图片";
    LogLine(L"加载壁纸失败: " + path);
    UpdateStatus();
    return false;
  }
  g_imageError.clear();
  g_requestedPath = path;
  g_requestedValid = true;
  if (!g_currentImage || forceImmediate || g_runtime.transitionMs <= 0 || g_currentPath.empty()) {
    g_currentImage = std::move(nextImage);
    g_currentPath = path;
    g_oldImage.reset();
    g_transitioning = false;
    if (g_controlHwnd) KillTimer(g_controlHwnd, kTimerAnim);
  } else {
    g_oldImage = std::move(g_currentImage);
    g_currentImage = std::move(nextImage);
    g_currentPath = path;
    g_transitionStart = GetTickCount64();
    g_transitionDuration = g_runtime.transitionMs;
    g_transitioning = true;
    if (g_controlHwnd) SetTimer(g_controlHwnd, kTimerAnim, 16, nullptr);
  }
  if (g_wallpaperHwnd && IsWindow(g_wallpaperHwnd)) InvalidateRect(g_wallpaperHwnd, nullptr, FALSE);
  UpdateStatus();
  return true;
}

bool ReloadRuntime(bool force) {
  FileSig sig = GetFileSig(g_runtimePath);
  if (!sig.valid) {
    g_configError = L"未找到动态壁纸运行配置";
    UpdateStatus();
    return false;
  }
  if (!force && g_runtimeLoaded && SameSig(sig, g_runtimeSig)) {
    return true;
  }
  std::string bytes;
  if (!ReadAllBytes(g_runtimePath, bytes)) {
    g_configError = L"读取动态壁纸运行配置失败";
    UpdateStatus();
    return false;
  }
  RuntimeConfig parsed;
  ParseRuntimeText(bytes, parsed);
  std::wstring desired = ResolveDesiredPath(parsed);
  if (desired.empty()) {
    g_configError = L"动态壁纸配置中没有可用壁纸";
    UpdateStatus();
    return false;
  }
  g_runtime = parsed;
  g_runtimeSig = sig;
  g_runtimeLoaded = true;
  g_configError.clear();
  g_desiredPath = desired;
  ApplyDesiredPath(desired);
  return true;
}

bool ReadRuntimeBoot(RuntimeConfig& cfg) {
  FileSig sig = GetFileSig(g_runtimePath);
  std::string bytes;
  if (!sig.valid || !ReadAllBytes(g_runtimePath, bytes)) return false;
  ParseRuntimeText(bytes, cfg);
  g_runtime = cfg;
  g_runtimeSig = sig;
  g_runtimeLoaded = true;
  return true;
}

void DrawCover(
    Gdiplus::Graphics& graphics,
    Gdiplus::Image* image,
    int width,
    int height,
    float alpha) {
  if (!image || width <= 0 || height <= 0) return;
  using Gdiplus::REAL;
  REAL iw = static_cast<REAL>(image->GetWidth());
  REAL ih = static_cast<REAL>(image->GetHeight());
  if (iw <= 0 || ih <= 0) return;
  REAL scale = std::max(static_cast<REAL>(width) / iw, static_cast<REAL>(height) / ih);
  REAL cropWidth = static_cast<REAL>(width) / scale;
  REAL cropHeight = static_cast<REAL>(height) / scale;
  REAL srcX = (iw - cropWidth) / 2.0f;
  REAL srcY = (ih - cropHeight) / 2.0f;
  Gdiplus::RectF dest(0, 0, static_cast<REAL>(width), static_cast<REAL>(height));
  if (alpha >= 0.999f) {
    graphics.DrawImage(
        image, dest, srcX, srcY, cropWidth, cropHeight, Gdiplus::UnitPixel);
    return;
  }
  if (alpha <= 0.001f) return;
  Gdiplus::ColorMatrix matrix{};
  matrix.m[0][0] = 1.0f;
  matrix.m[1][1] = 1.0f;
  matrix.m[2][2] = 1.0f;
  matrix.m[3][3] = alpha;
  matrix.m[4][4] = 1.0f;
  Gdiplus::ImageAttributes attributes;
  attributes.SetColorMatrix(
      &matrix, Gdiplus::ColorMatrixFlagsDefault, Gdiplus::ColorAdjustTypeBitmap);
  graphics.DrawImage(
      image, dest, srcX, srcY, cropWidth, cropHeight, Gdiplus::UnitPixel, &attributes);
}

void EnsureBackBuffer(HDC reference, int width, int height) {
  if (width <= 0) width = 1;
  if (height <= 0) height = 1;
  if (g_memDC && g_backWidth == width && g_backHeight == height) return;
  if (g_memDC) {
    if (g_backOldBitmap) SelectObject(g_memDC, g_backOldBitmap);
    DeleteDC(g_memDC);
    g_memDC = nullptr;
  }
  if (g_backBitmap) {
    DeleteObject(g_backBitmap);
    g_backBitmap = nullptr;
    g_backOldBitmap = nullptr;
  }
  g_memDC = CreateCompatibleDC(reference);
  if (!g_memDC) return;
  g_backBitmap = CreateCompatibleBitmap(reference, width, height);
  if (!g_backBitmap) {
    DeleteDC(g_memDC);
    g_memDC = nullptr;
    return;
  }
  g_backOldBitmap = SelectObject(g_memDC, g_backBitmap);
  g_backWidth = width;
  g_backHeight = height;
}

void PaintWallpaper(HWND hwnd) {
  PAINTSTRUCT ps{};
  HDC hdc = BeginPaint(hwnd, &ps);
  if (!hdc) return;
  RECT rc{};
  GetClientRect(hwnd, &rc);
  int width = rc.right - rc.left;
  int height = rc.bottom - rc.top;
  if (width <= 0 || height <= 0) {
    EndPaint(hwnd, &ps);
    return;
  }
  EnsureBackBuffer(hdc, width, height);
  if (g_memDC) {
    Gdiplus::Graphics graphics(g_memDC);
    graphics.SetCompositingMode(Gdiplus::CompositingModeSourceCopy);
    graphics.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
    graphics.SetPixelOffsetMode(Gdiplus::PixelOffsetModeHighQuality);
    graphics.Clear(Gdiplus::Color(255, 5, 7, 10));
    graphics.SetCompositingMode(Gdiplus::CompositingModeSourceOver);
    float alpha = 1.0f;
    if (g_transitioning && g_oldImage && g_currentImage && g_transitionDuration > 0) {
      uint64_t elapsed = GetTickCount64() - g_transitionStart;
      alpha = static_cast<float>(elapsed) / static_cast<float>(g_transitionDuration);
      if (alpha >= 1.0f) {
        alpha = 1.0f;
        g_transitioning = false;
        g_oldImage.reset();
        if (g_controlHwnd) KillTimer(g_controlHwnd, kTimerAnim);
      }
    }
    if (g_transitioning && g_oldImage && g_currentImage) {
      DrawCover(graphics, g_oldImage.get(), width, height, 1.0f);
      DrawCover(graphics, g_currentImage.get(), width, height, alpha);
    } else if (g_currentImage) {
      DrawCover(graphics, g_currentImage.get(), width, height, 1.0f);
    }
    BitBlt(hdc, 0, 0, width, height, g_memDC, 0, 0, SRCCOPY);
  }
  EndPaint(hwnd, &ps);
}

IconHost FindIconHost(HWND progman) {
  IconHost icon;
  HWND worker = nullptr;
  for (int guard = 0; guard < 200; ++guard) {
    worker = FindWindowExW(nullptr, worker, L"WorkerW", nullptr);
    if (!worker) break;
    HWND defView = FindWindowExW(worker, nullptr, L"SHELLDLL_DefView", nullptr);
    if (defView) {
      icon.found = true;
      icon.iconHost = worker;
      icon.defView = defView;
      icon.parent = nullptr;
      return icon;
    }
  }
  if (progman) {
    HWND childWorker = nullptr;
    for (int guard = 0; guard < 200; ++guard) {
      childWorker = FindWindowExW(progman, childWorker, L"WorkerW", nullptr);
      if (!childWorker) break;
      HWND defView = FindWindowExW(childWorker, nullptr, L"SHELLDLL_DefView", nullptr);
      if (defView) {
        icon.found = true;
        icon.iconHost = childWorker;
        icon.defView = defView;
        icon.parent = progman;
        return icon;
      }
    }
  }
  return icon;
}

HostTarget MakeBehindTarget(HWND behind) {
  HostTarget target;
  target.valid = true;
  target.host = behind;
  target.insertAfter = HWND_TOP;
  target.hostClass = L"WorkerW";
  return target;
}

HostTarget ResolveHost(bool allowSpawn) {
  HWND progman = FindWindowW(L"Progman", nullptr);
  IconHost icon = FindIconHost(progman);
  if (icon.found) {
    HWND behind = FindWindowExW(icon.parent, icon.iconHost, L"WorkerW", nullptr);
    if (behind) return MakeBehindTarget(behind);
  }
  if (progman && allowSpawn) {
    SendMessageTimeoutW(progman, kWmSpawnWorker, 0, 0, SMTO_NORMAL, 1000, nullptr);
    SendMessageTimeoutW(progman, kWmSpawnWorker, 0xD, 1, SMTO_NORMAL, 1000, nullptr);
    uint64_t deadline = GetTickCount64() + 900;
    while (GetTickCount64() < deadline) {
      Sleep(30);
      icon = FindIconHost(progman);
      if (!icon.found) continue;
      HWND behind = FindWindowExW(icon.parent, icon.iconHost, L"WorkerW", nullptr);
      if (behind) return MakeBehindTarget(behind);
    }
  }
  icon = FindIconHost(progman);
  if (icon.found) {
    HostTarget target;
    target.valid = true;
    target.host = icon.iconHost;
    target.insertAfter = icon.defView;
    target.hostClass = ClassNameOf(icon.iconHost);
    return target;
  }
  HWND topDefView = FindWindowW(L"SHELLDLL_DefView", nullptr);
  if (topDefView) {
    HWND parent = GetParent(topDefView);
    if (parent) {
      HostTarget target;
      target.valid = true;
      target.host = parent;
      target.insertAfter = topDefView;
      target.hostClass = ClassNameOf(parent);
      return target;
    }
  }
  if (progman) {
    HostTarget target;
    target.valid = true;
    target.host = progman;
    HWND direct = FindWindowExW(progman, nullptr, L"SHELLDLL_DefView", nullptr);
    target.insertAfter = direct ? direct : HWND_TOP;
    target.hostClass = L"Progman";
    return target;
  }
  return {};
}

void GetHostClientSize(const HostTarget& target, int& width, int& height) {
  RECT rc{};
  if (target.host && GetClientRect(target.host, &rc)) {
    width = rc.right - rc.left;
    height = rc.bottom - rc.top;
    if (width > 0 && height > 0) return;
  }
  width = std::max(1, static_cast<int>(GetSystemMetrics(SM_CXVIRTUALSCREEN)));
  height = std::max(1, static_cast<int>(GetSystemMetrics(SM_CYVIRTUALSCREEN)));
}

HWND CreateWallpaperWindow() {
  int width = std::max(1, static_cast<int>(GetSystemMetrics(SM_CXVIRTUALSCREEN)));
  int height = std::max(1, static_cast<int>(GetSystemMetrics(SM_CYVIRTUALSCREEN)));
  HWND hwnd = CreateWindowExW(
      0, kWndClass, L"CasepetWallpaper", WS_POPUP, 0, 0, width, height,
      nullptr, nullptr, g_instance, nullptr);
  if (hwnd) {
    g_windowSpawnTried = false;
    g_attached = false;
    g_attachedHost = nullptr;
  }
  return hwnd;
}

bool EnsureWallpaper(bool allowSpawn) {
  if (!g_controlHwnd) return false;
  if (!g_wallpaperHwnd || !IsWindow(g_wallpaperHwnd)) {
    g_wallpaperHwnd = nullptr;
    g_attached = false;
    g_attachedHost = nullptr;
    g_wallpaperHwnd = CreateWallpaperWindow();
    if (!g_wallpaperHwnd) {
      g_attachError = L"创建壁纸窗口失败";
      UpdateStatus();
      return false;
    }
  }
  HWND hwnd = g_wallpaperHwnd;
  HostTarget target = ResolveHost(allowSpawn);
  if (allowSpawn) g_windowSpawnTried = true;
  if (!target.valid) {
    g_attachError = L"未找到桌面壁纸层";
    g_attached = false;
    g_attachedHost = nullptr;
    UpdateStatus();
    return false;
  }
  int width = 1;
  int height = 1;
  GetHostClientSize(target, width, height);
  HWND parent = GetParent(hwnd);
  bool correctParent = parent == target.host && IsWindow(target.host);
  if (!correctParent) {
    LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
    SetWindowLongPtrW(hwnd, GWL_STYLE, (style & ~static_cast<LONG_PTR>(WS_POPUP)) | WS_CHILD);
    LONG_PTR exStyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    exStyle = (exStyle | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW) &
              ~static_cast<LONG_PTR>(WS_EX_APPWINDOW);
    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, exStyle);
    SetParent(hwnd, target.host);
    BOOL positioned = SetWindowPos(
        hwnd, target.insertAfter, 0, 0, width, height,
        SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    HWND actualParent = GetParent(hwnd);
    bool attached = actualParent == target.host;
    if (!attached || !positioned) {
      g_attachError = L"无法挂载到桌面壁纸层";
      g_attached = false;
      g_attachedHost = nullptr;
      LogLine(
          L"挂载失败 parentClass=" + ClassNameOf(actualParent) +
          L" expected=" + target.hostClass + L" positioned=" +
          (positioned ? L"1" : L"0"));
      UpdateStatus();
      return false;
    }
    g_attached = true;
    g_attachedHost = target.host;
    g_attachError.clear();
  } else {
    RECT rc{};
    GetClientRect(hwnd, &rc);
    int currentWidth = rc.right - rc.left;
    int currentHeight = rc.bottom - rc.top;
    if (currentWidth != width || currentHeight != height) {
      SetWindowPos(
          hwnd, target.insertAfter, 0, 0, width, height,
          SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    }
    if (!IsWindowVisible(hwnd)) ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    g_attached = true;
    g_attachedHost = target.host;
    g_attachError.clear();
  }
  InvalidateRect(hwnd, nullptr, FALSE);
  UpdateWindow(hwnd);
  UpdateStatus();
  return true;
}

std::wstring NormalizePathForCompare(const std::wstring& path) {
  std::wstring out;
  out.reserve(path.size());
  wchar_t previous = 0;
  for (wchar_t c : path) {
    if (c == L'/') c = L'\\';
    if (c == L'\\' && previous == L'\\') continue;
    out.push_back(static_cast<wchar_t>(towlower(c)));
    previous = c;
  }
  return out;
}

bool SamePath(const std::wstring& a, const std::wstring& b) {
  if (a.empty() || b.empty()) return false;
  return NormalizePathForCompare(a) == NormalizePathForCompare(b);
}

std::wstring GetSystemWallpaperPath() {
  wchar_t buffer[2048] = {};
  if (!SystemParametersInfoW(SPI_GETDESKWALLPAPER, 2048, buffer, 0)) return {};
  std::wstring path(buffer);
  while (!path.empty() && (path.back() == L'\r' || path.back() == L'\n' || path.back() == L' ')) {
    path.pop_back();
  }
  return path;
}

bool SetSystemWallpaperStyle() {
  HKEY key = nullptr;
  if (RegCreateKeyExW(
          HKEY_CURRENT_USER, L"Control Panel\\Desktop", 0, nullptr, 0,
          KEY_SET_VALUE, nullptr, &key, nullptr) != ERROR_SUCCESS) {
    return false;
  }
  const wchar_t* style = L"10";
  const wchar_t* tile = L"0";
  RegSetValueExW(
      key, L"WallpaperStyle", 0, REG_SZ,
      reinterpret_cast<const BYTE*>(style),
      static_cast<DWORD>((wcslen(style) + 1) * sizeof(wchar_t)));
  RegSetValueExW(
      key, L"TileWallpaper", 0, REG_SZ,
      reinterpret_cast<const BYTE*>(tile),
      static_cast<DWORD>((wcslen(tile) + 1) * sizeof(wchar_t)));
  RegCloseKey(key);
  return true;
}

bool SetSystemWallpaperPath(const std::wstring& path) {
  if (path.empty() || GetFileAttributesW(path.c_str()) == INVALID_FILE_ATTRIBUTES) return false;
  SetSystemWallpaperStyle();
  return SystemParametersInfoW(
             SPI_SETDESKWALLPAPER, 0, const_cast<wchar_t*>(path.c_str()),
             SPIF_UPDATEINIFILE | SPIF_SENDCHANGE) != FALSE;
}

void WriteBackupFile(const std::wstring& path) {
  auto now = std::chrono::system_clock::now();
  auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
  std::string json = "{\n  \"path\": \"" + JsonEscape(WideToUtf8(path)) +
                     "\",\n  \"savedAt\": " + std::to_string(ms) + "\n}\n";
  if (!WriteBytesAtomic(g_backupPath, json)) {
    LogLine(L"保存系统壁纸备份失败");
  }
}

std::wstring ReadBackupFile() {
  std::string bytes;
  if (!ReadAllBytes(g_backupPath, bytes)) return {};
  size_t key = bytes.find("\"path\"");
  if (key == std::string::npos) return {};
  size_t colon = bytes.find(':', key + 6);
  if (colon == std::string::npos) return {};
  size_t quote = bytes.find('"', colon + 1);
  if (quote == std::string::npos) return {};
  std::string value;
  bool escaped = false;
  for (size_t i = quote + 1; i < bytes.size(); ++i) {
    char c = bytes[i];
    if (escaped) {
      switch (c) {
        case '"': value.push_back('"'); break;
        case '\\': value.push_back('\\'); break;
        case '/': value.push_back('/'); break;
        case 'n': value.push_back('\n'); break;
        case 'r': value.push_back('\r'); break;
        case 't': value.push_back('\t'); break;
        case 'b': value.push_back('\b'); break;
        case 'f': value.push_back('\f'); break;
        case 'u': {
          if (i + 4 < bytes.size()) {
            unsigned int code = 0;
            for (int j = 1; j <= 4; ++j) {
              char h = bytes[i + j];
              code <<= 4;
              if (h >= '0' && h <= '9') code |= static_cast<unsigned int>(h - '0');
              else if (h >= 'a' && h <= 'f') code |= static_cast<unsigned int>(h - 'a' + 10);
              else if (h >= 'A' && h <= 'F') code |= static_cast<unsigned int>(h - 'A' + 10);
            }
            wchar_t wide = static_cast<wchar_t>(code);
            value += WideToUtf8(std::wstring(1, wide));
            i += 4;
          }
          break;
        }
        default:
          value.push_back(c);
          break;
      }
      escaped = false;
      continue;
    }
    if (c == '\\') {
      escaped = true;
      continue;
    }
    if (c == '"') break;
    value.push_back(c);
  }
  return Utf8ToWide(value);
}

void SyncSystemWallpaper(const std::wstring& desired) {
  if (desired.empty()) return;
  std::wstring current = GetSystemWallpaperPath();
  if (SamePath(current, desired)) return;
  if (GetFileAttributesW(g_backupPath.c_str()) == INVALID_FILE_ATTRIBUTES) {
    WriteBackupFile(current);
  }
  if (SetSystemWallpaperPath(desired)) {
    LogLine(L"已同步系统壁纸: " + desired);
  }
}

void SystemSyncLoop() {
  for (;;) {
    std::wstring path;
    {
      std::unique_lock<std::mutex> lock(g_syncMutex);
      g_syncCv.wait(lock, [] { return g_syncStopRequested || g_syncHasRequest; });
      if (g_syncStopRequested) break;
      path = g_syncRequestedPath;
      g_syncHasRequest = false;
    }
    if (!path.empty()) SyncSystemWallpaper(path);
  }
}

void StartSystemSyncThread() {
  if (g_syncThread.joinable()) return;
  g_syncStopRequested = false;
  g_syncHasRequest = false;
  g_syncThread = std::thread(SystemSyncLoop);
}

void StopSystemSyncThread() {
  {
    std::lock_guard<std::mutex> lock(g_syncMutex);
    g_syncStopRequested = true;
    g_syncHasRequest = false;
  }
  g_syncCv.notify_all();
  if (g_syncThread.joinable()) g_syncThread.join();
}

void RequestSystemSync(const std::wstring& path) {
  if (path.empty()) return;
  std::lock_guard<std::mutex> lock(g_syncMutex);
  if (g_syncStopRequested) return;
  g_syncRequestedPath = path;
  g_syncHasRequest = true;
  g_syncCv.notify_one();
}

void RestoreSystemWallpaperBackup() {
  if (GetFileAttributesW(g_backupPath.c_str()) == INVALID_FILE_ATTRIBUTES) return;
  std::wstring original = ReadBackupFile();
  if (!original.empty() && GetFileAttributesW(original.c_str()) != INVALID_FILE_ATTRIBUTES) {
    std::wstring current = GetSystemWallpaperPath();
    if (!SamePath(current, original)) {
      SetSystemWallpaperPath(original);
      LogLine(L"已恢复系统壁纸: " + original);
    }
  }
  DeleteFileW(g_backupPath.c_str());
}

void UpdateSystemWallpaperIfNeeded() {
  if (!g_attached || g_requestedPath.empty()) return;
  uint64_t now = GetTickCount64();
  if (now - g_lastSystemSyncAt < 1000) return;
  g_lastSystemSyncAt = now;
  RequestSystemSync(g_requestedPath);
}

void Tick() {
  if (g_quitting) return;
  ReloadRuntime(false);
  bool missing = !g_wallpaperHwnd || !IsWindow(g_wallpaperHwnd);
  bool allowSpawn = (missing || !g_attached) && !g_windowSpawnTried;
  EnsureWallpaper(allowSpawn);
  if (g_runtimeLoaded) {
    std::wstring desired = ResolveDesiredPath(g_runtime);
    if (!desired.empty() && desired != g_desiredPath) g_desiredPath = desired;
    if (!desired.empty()) ApplyDesiredPath(desired);
  }
  UpdateSystemWallpaperIfNeeded();
  UpdateStatus();
}

void AnimTick() {
  if (g_transitioning) {
    uint64_t elapsed = GetTickCount64() - g_transitionStart;
    if (elapsed >= static_cast<uint64_t>(g_transitionDuration)) {
      g_transitioning = false;
      g_oldImage.reset();
      if (g_controlHwnd) KillTimer(g_controlHwnd, kTimerAnim);
    }
  }
  if (g_wallpaperHwnd && IsWindow(g_wallpaperHwnd)) {
    InvalidateRect(g_wallpaperHwnd, nullptr, FALSE);
  }
}

void ReloadAndEnsure() {
  ReloadRuntime(true);
  bool wasAttached = g_attached;
  EnsureWallpaper(!wasAttached);
  if (g_runtimeLoaded) {
    std::wstring desired = ResolveDesiredPath(g_runtime);
    if (!desired.empty()) {
      g_desiredPath = desired;
      ApplyDesiredPath(desired);
    }
  }
  UpdateSystemWallpaperIfNeeded();
  UpdateStatus();
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
  if (hwnd == g_controlHwnd) {
    switch (message) {
      case WM_TIMER:
        if (wParam == kTimerTick) Tick();
        else if (wParam == kTimerAnim) AnimTick();
        return 0;
      case kWmReload:
        ReloadAndEnsure();
        return g_attached ? 1 : 0;
      case kWmStop:
        g_quitting = true;
        PostQuitMessage(0);
        return 0;
      case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
      default:
        return DefWindowProcW(hwnd, message, wParam, lParam);
    }
  }
  if (hwnd == g_wallpaperHwnd || message == WM_PAINT || message == WM_ERASEBKGND) {
    switch (message) {
      case WM_ERASEBKGND:
        return 1;
      case WM_PAINT:
        PaintWallpaper(hwnd);
        return 0;
      case WM_DISPLAYCHANGE:
        if (g_wallpaperHwnd == hwnd) {
          g_attached = false;
          g_attachedHost = nullptr;
          g_windowSpawnTried = false;
        }
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
      case WM_DESTROY:
      case WM_NCDESTROY:
        if (g_wallpaperHwnd == hwnd) {
          g_wallpaperHwnd = nullptr;
          g_attached = false;
          g_attachedHost = nullptr;
          g_windowSpawnTried = false;
          UpdateStatus();
        }
        return 0;
      default:
        break;
    }
  }
  return DefWindowProcW(hwnd, message, wParam, lParam);
}

std::string GenerateToken() {
  unsigned char bytes[16] = {};
  if (BCryptGenRandom(
          nullptr, bytes, sizeof(bytes), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
    uint64_t seed = GetTickCount64() ^ static_cast<uint64_t>(GetCurrentProcessId());
    for (size_t i = 0; i < sizeof(bytes); ++i) {
      seed = seed * 6364136223846793005ULL + 1442695040888963407ULL;
      bytes[i] = static_cast<unsigned char>(seed >> 33);
    }
  }
  static const char* hex = "0123456789abcdef";
  std::string token;
  token.reserve(32);
  for (unsigned char byte : bytes) {
    token.push_back(hex[(byte >> 4) & 0xF]);
    token.push_back(hex[byte & 0xF]);
  }
  return token;
}

void WriteStateFile(uint16_t port) {
  auto now = std::chrono::system_clock::now();
  auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
  std::string json = "{\n  \"pid\": " + std::to_string(GetCurrentProcessId()) +
                     ",\n  \"port\": " + std::to_string(port) +
                     ",\n  \"token\": \"" + g_token +
                     "\",\n  \"startedAt\": " + std::to_string(ms) + "\n}\n";
  if (!WriteBytesAtomic(g_statePath, json)) {
    LogLine(L"写入控制状态文件失败");
  }
}

void RemoveStateFile() {
  DeleteFileW(g_statePath.c_str());
}

bool SendAll(SOCKET socket, const std::string& data) {
  size_t sent = 0;
  while (sent < data.size()) {
    int n = send(
        socket, data.data() + sent, static_cast<int>(data.size() - sent), 0);
    if (n <= 0) return false;
    sent += static_cast<size_t>(n);
  }
  return true;
}

void SendHttpResponse(SOCKET socket, int status, const char* reason, const std::string& body) {
  std::string response = "HTTP/1.1 " + std::to_string(status) + " " + reason + "\r\n";
  response += "Content-Type: application/json; charset=utf-8\r\n";
  response += "Content-Length: " + std::to_string(body.size()) + "\r\n";
  response += "Cache-Control: no-store\r\n";
  response += "Connection: close\r\n\r\n";
  response += body;
  SendAll(socket, response);
}

std::string LowerAscii(std::string value) {
  for (char& c : value) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  }
  return value;
}

void HandleHttpClient(SOCKET client) {
  std::string request;
  request.reserve(2048);
  char buffer[4096];
  size_t headerEnd = std::string::npos;
  while (request.size() < 64 * 1024) {
    int n = recv(client, buffer, sizeof(buffer), 0);
    if (n <= 0) return;
    request.append(buffer, static_cast<size_t>(n));
    headerEnd = request.find("\r\n\r\n");
    if (headerEnd != std::string::npos) break;
  }
  if (headerEnd == std::string::npos) return;

  size_t lineEnd = request.find("\r\n");
  if (lineEnd == std::string::npos) return;
  std::string requestLine = request.substr(0, lineEnd);
  size_t firstSpace = requestLine.find(' ');
  size_t secondSpace = requestLine.find(' ', firstSpace == std::string::npos ? 0 : firstSpace + 1);
  if (firstSpace == std::string::npos || secondSpace == std::string::npos) return;
  std::string method = requestLine.substr(0, firstSpace);
  std::string path = requestLine.substr(firstSpace + 1, secondSpace - firstSpace - 1);

  std::string headerText = request.substr(0, headerEnd);
  std::string lowerHeader = LowerAscii(headerText);
  size_t contentLengthPos = lowerHeader.find("content-length:");
  size_t contentLength = 0;
  if (contentLengthPos != std::string::npos) {
    size_t valueStart = contentLengthPos + std::strlen("content-length:");
    size_t valueEnd = headerText.find("\r\n", valueStart);
    std::string value = headerText.substr(
        valueStart, valueEnd == std::string::npos ? std::string::npos : valueEnd - valueStart);
    contentLength = static_cast<size_t>(std::strtoull(value.c_str(), nullptr, 10));
    if (contentLength > 2 * 1024 * 1024) return;
  }
  size_t bodyHave = request.size() - (headerEnd + 4);
  while (bodyHave < contentLength) {
    int n = recv(client, buffer, sizeof(buffer), 0);
    if (n <= 0) break;
    bodyHave += static_cast<size_t>(n);
  }

  const char* tokenHeader = "x-casepet-wallpaper-token:";
  size_t tokenPos = lowerHeader.find(tokenHeader);
  std::string tokenValue;
  if (tokenPos != std::string::npos) {
    size_t valueStart = tokenPos + std::strlen(tokenHeader);
    size_t valueEnd = headerText.find("\r\n", valueStart);
    std::string value = headerText.substr(
        valueStart, valueEnd == std::string::npos ? std::string::npos : valueEnd - valueStart);
    size_t begin = value.find_first_not_of(" \t");
    size_t end = value.find_last_not_of(" \t");
    if (begin != std::string::npos && end != std::string::npos) {
      tokenValue = value.substr(begin, end - begin + 1);
    }
  }
  if (tokenValue != g_token) {
    SendHttpResponse(client, 401, "Unauthorized", "{\"ok\":false,\"error\":\"未授权\"}");
    return;
  }

  if (method == "GET" && path == "/status") {
    SendHttpResponse(client, 200, "OK", BuildStatusJson(true));
    return;
  }
  if (method == "POST" && path == "/config") {
    if (g_controlHwnd && IsWindow(g_controlHwnd)) {
      DWORD_PTR result = 0;
      SendMessageTimeoutW(
          g_controlHwnd, kWmReload, 0, 0, SMTO_ABORTIFHUNG, 5000, &result);
    }
    StatusSnapshot snapshot;
    {
      std::lock_guard<std::mutex> lock(g_statusMutex);
      snapshot = g_status;
    }
    std::string error = WideToUtf8(snapshot.lastError);
    bool ok = snapshot.initialized && snapshot.attached && error.empty();
    if (!ok && error.empty()) {
      error = WideToUtf8(L"壁纸宿主未能挂载到桌面壁纸层");
    }
    SendHttpResponse(
        client, 200, "OK",
        BuildStatusJson(ok, ok ? nullptr : &error));
    return;
  }
  if (method == "POST" && path == "/stop") {
    SendHttpResponse(
        client, 200, "OK",
        "{\"ok\":true,\"pid\":" + std::to_string(GetCurrentProcessId()) + "}");
    if (g_controlHwnd && IsWindow(g_controlHwnd)) {
      PostMessageW(g_controlHwnd, kWmStop, 0, 0);
    } else if (g_mainThreadId) {
      PostThreadMessageW(g_mainThreadId, kWmStop, 0, 0);
    }
    return;
  }
  SendHttpResponse(client, 404, "Not Found", "{\"ok\":false,\"error\":\"Not found\"}");
}

void HttpServerLoop(SOCKET listenSocket) {
  while (!g_httpStop.load()) {
    fd_set readSet;
    FD_ZERO(&readSet);
    FD_SET(listenSocket, &readSet);
    timeval timeout{};
    timeout.tv_sec = 0;
    timeout.tv_usec = 200000;
    int selected = select(0, &readSet, nullptr, nullptr, &timeout);
    if (g_httpStop.load()) break;
    if (selected <= 0) continue;
    SOCKET client = accept(listenSocket, nullptr, nullptr);
    if (client == INVALID_SOCKET) continue;
    DWORD recvTimeout = 2000;
    setsockopt(
        client, SOL_SOCKET, SO_RCVTIMEO,
        reinterpret_cast<const char*>(&recvTimeout), sizeof(recvTimeout));
    HandleHttpClient(client);
    closesocket(client);
  }
}

bool StartHttpServer() {
  g_listenSocket = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (g_listenSocket == INVALID_SOCKET) return false;
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = 0;
  if (bind(g_listenSocket, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) {
    closesocket(g_listenSocket);
    g_listenSocket = INVALID_SOCKET;
    return false;
  }
  int addressLength = sizeof(address);
  if (getsockname(g_listenSocket, reinterpret_cast<sockaddr*>(&address), &addressLength) != 0) {
    closesocket(g_listenSocket);
    g_listenSocket = INVALID_SOCKET;
    return false;
  }
  if (listen(g_listenSocket, 16) != 0) {
    closesocket(g_listenSocket);
    g_listenSocket = INVALID_SOCKET;
    return false;
  }
  uint16_t port = ntohs(address.sin_port);
  WriteStateFile(port);
  g_httpStop.store(false);
  g_httpThread = std::thread(HttpServerLoop, g_listenSocket);
  return true;
}

void StopHttpServer() {
  g_httpStop.store(true);
  if (g_listenSocket != INVALID_SOCKET) {
    closesocket(g_listenSocket);
    g_listenSocket = INVALID_SOCKET;
  }
  if (g_httpThread.joinable()) g_httpThread.join();
  RemoveStateFile();
}

void CleanupGraphics() {
  if (g_memDC) {
    if (g_backOldBitmap) SelectObject(g_memDC, g_backOldBitmap);
    DeleteDC(g_memDC);
    g_memDC = nullptr;
  }
  if (g_backBitmap) {
    DeleteObject(g_backBitmap);
    g_backBitmap = nullptr;
    g_backOldBitmap = nullptr;
  }
  g_backWidth = 0;
  g_backHeight = 0;
  g_oldImage.reset();
  g_currentImage.reset();
}

void ShutdownEverything() {
  g_quitting = true;
  if (g_controlHwnd) {
    KillTimer(g_controlHwnd, kTimerTick);
    KillTimer(g_controlHwnd, kTimerAnim);
  }
  if (g_wallpaperHwnd && IsWindow(g_wallpaperHwnd)) {
    SetParent(g_wallpaperHwnd, nullptr);
    DestroyWindow(g_wallpaperHwnd);
    g_wallpaperHwnd = nullptr;
  }
  g_attached = false;
  g_attachedHost = nullptr;
  CleanupGraphics();
  StopSystemSyncThread();
  RestoreSystemWallpaperBackup();
  StopHttpServer();
  if (g_controlHwnd && IsWindow(g_controlHwnd)) {
    DestroyWindow(g_controlHwnd);
    g_controlHwnd = nullptr;
  }
  if (g_gdiplusToken) {
    Gdiplus::GdiplusShutdown(g_gdiplusToken);
    g_gdiplusToken = 0;
  }
  if (g_gdiplusModule) {
    FreeLibrary(g_gdiplusModule);
    g_gdiplusModule = nullptr;
  }
  WSACleanup();
  if (g_instanceMutex) {
    ReleaseMutex(g_instanceMutex);
    CloseHandle(g_instanceMutex);
    g_instanceMutex = nullptr;
  }
}

void SetDpiAwareness() {
  HMODULE user32 = GetModuleHandleW(L"user32.dll");
  if (user32) {
    using SetProcessDpiAwarenessContextFn = BOOL(WINAPI*)(DPI_AWARENESS_CONTEXT);
    auto fn = reinterpret_cast<SetProcessDpiAwarenessContextFn>(
        GetProcAddress(user32, "SetProcessDpiAwarenessContext"));
    if (fn) {
      const DPI_AWARENESS_CONTEXT perMonitorV2 =
          reinterpret_cast<DPI_AWARENESS_CONTEXT>(-4);
      if (fn(perMonitorV2)) return;
    }
  }
  SetProcessDPIAware();
}

void RegisterWindowClass() {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW;
  wc.lpfnWndProc = WndProc;
  wc.hInstance = g_instance;
  wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  wc.hbrBackground = nullptr;
  wc.lpszClassName = kWndClass;
  RegisterClassExW(&wc);
}

void EnsureGdiplus() {
  g_gdiplusModule = LoadLibraryW(L"gdiplus.dll");
  if (!g_gdiplusModule) return;
  Gdiplus::GdiplusStartupInput input;
  Gdiplus::GdiplusStartup(&g_gdiplusToken, &input, nullptr);
}

}  // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
  g_instance = instance;
  SetDpiAwareness();
  InitPaths();

  g_instanceMutex = CreateMutexW(nullptr, TRUE, L"Local\\CasepetWallpaperHostSingleInstance");
  if (!g_instanceMutex || GetLastError() == ERROR_ALREADY_EXISTS) {
    if (g_instanceMutex) CloseHandle(g_instanceMutex);
    return 0;
  }
  g_mainThreadId = GetCurrentThreadId();

  WSADATA wsaData{};
  if (WSAStartup(MAKEWORD(2, 2), &wsaData) != 0) {
    ShutdownEverything();
    return 1;
  }

  EnsureGdiplus();
  if (!g_gdiplusToken) {
    LogLine(L"GDI+ 初始化失败");
    ShutdownEverything();
    return 1;
  }

  RegisterWindowClass();
  g_controlHwnd = CreateWindowExW(
      0, kWndClass, L"CasepetWallpaperControl", WS_POPUP, 0, 0, 1, 1,
      nullptr, nullptr, instance, nullptr);
  if (!g_controlHwnd) {
    LogLine(L"创建控制窗口失败");
    ShutdownEverything();
    return 1;
  }

  RuntimeConfig bootConfig;
  if (!ReadRuntimeBoot(bootConfig) || !bootConfig.enabled) {
    LogLine(L"缺少运行配置或动态壁纸未启用，宿主退出");
    ShutdownEverything();
    return 0;
  }
  std::wstring desired = ResolveDesiredPath(bootConfig);
  if (desired.empty()) {
    LogLine(L"运行配置中没有可用壁纸，宿主退出");
    ShutdownEverything();
    return 0;
  }
  g_desiredPath = desired;
  ApplyDesiredPath(desired, true);

  auto bootStart = std::chrono::steady_clock::now();
  g_token = GenerateToken();
  if (!StartHttpServer()) {
    LogLine(L"启动 HTTP 控制通道失败");
    ShutdownEverything();
    return 1;
  }

  EnsureWallpaper(true);
  g_initialized = true;
  UpdateStatus();
  SetTimer(g_controlHwnd, kTimerTick, 500, nullptr);
  StartSystemSyncThread();
  if (g_attached) RequestSystemSync(desired);
  g_lastSystemSyncAt = GetTickCount64();
  auto bootMs = std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::steady_clock::now() - bootStart)
                    .count();
  LogLine(
      L"宿主启动完成，用时 " + std::to_wstring(bootMs) + L"ms，attached=" +
      (g_attached ? L"1" : L"0") + L" hwnd=" +
      std::to_wstring(reinterpret_cast<uintptr_t>(g_wallpaperHwnd)));

  MSG message{};
  while (GetMessageW(&message, nullptr, 0, 0) > 0) {
    if (message.message == kWmStop) break;
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }

  ShutdownEverything();
  return 0;
}
