// Antigravity Hakimi Native Floating Pet Host for Windows 10 / 11
// Zero external dependencies: compiles with Windows built-in .NET Framework 4.x csc.exe
// and hosts the preinstalled Microsoft Edge WebView2 Runtime in borderless per-pixel transparent
// TopMost windows with 120Hz drag/stroll, multi-monitor support & pixel-exact click-through.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HakimiFloatingPetWin
{
    #region Win32 & COM Structs

    [StructLayout(LayoutKind.Sequential)]
    struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
        public int Width { get { return Right - Left; } }
        public int Height { get { return Bottom - Top; } }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MARGINS
    {
        public int Left;
        public int Right;
        public int Top;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct COREWEBVIEW2_COLOR
    {
        public byte A;
        public byte R;
        public byte G;
        public byte B;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PROCESSENTRY32
    {
        public uint dwSize;
        public uint cntUsage;
        public uint th32ProcessID;
        public IntPtr th32DefaultHeapID;
        public uint th32ModuleID;
        public uint cntThreads;
        public uint th32ParentProcessID;
        public int pcPriClassBase;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
        public string szExeFile;
    }

    #endregion

    #region WebView2 COM Interfaces (exact vtable layouts from Microsoft WebView2.h)

    [ComImport, Guid("4e8a3389-c9d8-4bd2-b6b5-124fee6cc14d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler
    {
        [PreserveSig]
        int Invoke(int errorCode, [MarshalAs(UnmanagedType.Interface)] ICoreWebView2Environment result);
    }

    [ComImport, Guid("6c4819f3-c9b7-4260-8127-c9f5bde7f68c"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2CreateCoreWebView2ControllerCompletedHandler
    {
        [PreserveSig]
        int Invoke(int errorCode, [MarshalAs(UnmanagedType.Interface)] ICoreWebView2Controller result);
    }

    [ComImport, Guid("b96d755e-0319-4e92-a296-23436f46a1fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2Environment
    {
        [PreserveSig]
        int CreateCoreWebView2Controller(IntPtr parentWindow, ICoreWebView2CreateCoreWebView2ControllerCompletedHandler handler);
        [PreserveSig]
        int CreateWebResourceResponse(IntPtr content, int statusCode, [MarshalAs(UnmanagedType.LPWStr)] string reasonPhrase, [MarshalAs(UnmanagedType.LPWStr)] string headers, out IntPtr response);
        [PreserveSig]
        int get_BrowserVersionString([MarshalAs(UnmanagedType.LPWStr)] out string versionInfo);
        [PreserveSig]
        int add_NewBrowserVersionAvailable(IntPtr handler, out long token);
        [PreserveSig]
        int remove_NewBrowserVersionAvailable(long token);
    }

    [ComImport, Guid("4d00c0d1-9434-4eb6-8078-8697a560334f"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2Controller
    {
        [PreserveSig] int get_IsVisible([MarshalAs(UnmanagedType.Bool)] out bool isVisible);
        [PreserveSig] int put_IsVisible([MarshalAs(UnmanagedType.Bool)] bool isVisible);
        [PreserveSig] int get_Bounds(out RECT bounds);
        [PreserveSig] int put_Bounds(RECT bounds);
        [PreserveSig] int get_ZoomFactor(out double zoomFactor);
        [PreserveSig] int put_ZoomFactor(double zoomFactor);
        [PreserveSig] int add_ZoomFactorChanged(IntPtr handler, out long token);
        [PreserveSig] int remove_ZoomFactorChanged(long token);
        [PreserveSig] int SetBoundsAndZoomFactor(RECT bounds, double zoomFactor);
        [PreserveSig] int MoveFocus(int reason);
        [PreserveSig] int add_MoveFocusRequested(IntPtr handler, out long token);
        [PreserveSig] int remove_MoveFocusRequested(long token);
        [PreserveSig] int add_GotFocus(IntPtr handler, out long token);
        [PreserveSig] int remove_GotFocus(long token);
        [PreserveSig] int add_LostFocus(IntPtr handler, out long token);
        [PreserveSig] int remove_LostFocus(long token);
        [PreserveSig] int add_AcceleratorKeyPressed(IntPtr handler, out long token);
        [PreserveSig] int remove_AcceleratorKeyPressed(long token);
        [PreserveSig] int get_ParentWindow(out IntPtr parentWindow);
        [PreserveSig] int put_ParentWindow(IntPtr parentWindow);
        [PreserveSig] int NotifyParentWindowPositionChanged();
        [PreserveSig] int Close();
        [PreserveSig] int get_CoreWebView2([MarshalAs(UnmanagedType.Interface)] out ICoreWebView2 coreWebView2);
    }

    [ComImport, Guid("c979903e-d4ca-4228-92eb-47ee3fa96eab"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2Controller2 : ICoreWebView2Controller
    {
        [PreserveSig] new int get_IsVisible([MarshalAs(UnmanagedType.Bool)] out bool isVisible);
        [PreserveSig] new int put_IsVisible([MarshalAs(UnmanagedType.Bool)] bool isVisible);
        [PreserveSig] new int get_Bounds(out RECT bounds);
        [PreserveSig] new int put_Bounds(RECT bounds);
        [PreserveSig] new int get_ZoomFactor(out double zoomFactor);
        [PreserveSig] new int put_ZoomFactor(double zoomFactor);
        [PreserveSig] new int add_ZoomFactorChanged(IntPtr handler, out long token);
        [PreserveSig] new int remove_ZoomFactorChanged(long token);
        [PreserveSig] new int SetBoundsAndZoomFactor(RECT bounds, double zoomFactor);
        [PreserveSig] new int MoveFocus(int reason);
        [PreserveSig] new int add_MoveFocusRequested(IntPtr handler, out long token);
        [PreserveSig] new int remove_MoveFocusRequested(long token);
        [PreserveSig] new int add_GotFocus(IntPtr handler, out long token);
        [PreserveSig] new int remove_GotFocus(long token);
        [PreserveSig] new int add_LostFocus(IntPtr handler, out long token);
        [PreserveSig] new int remove_LostFocus(long token);
        [PreserveSig] new int add_AcceleratorKeyPressed(IntPtr handler, out long token);
        [PreserveSig] new int remove_AcceleratorKeyPressed(long token);
        [PreserveSig] new int get_ParentWindow(out IntPtr parentWindow);
        [PreserveSig] new int put_ParentWindow(IntPtr parentWindow);
        [PreserveSig] new int NotifyParentWindowPositionChanged();
        [PreserveSig] new int Close();
        [PreserveSig] new int get_CoreWebView2([MarshalAs(UnmanagedType.Interface)] out ICoreWebView2 coreWebView2);
        [PreserveSig] int get_DefaultBackgroundColor(out COREWEBVIEW2_COLOR value);
        [PreserveSig] int put_DefaultBackgroundColor(COREWEBVIEW2_COLOR value);
    }

    [ComImport, Guid("e562e4f0-d7fa-43ac-8d71-c05150499f00"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2Settings
    {
        [PreserveSig] int get_IsScriptEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_IsScriptEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_IsWebMessageEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_IsWebMessageEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_AreDefaultScriptDialogsEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_AreDefaultScriptDialogsEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_IsStatusBarEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_IsStatusBarEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_AreDevToolsEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_AreDevToolsEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_AreDefaultContextMenusEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_AreDefaultContextMenusEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_AreHostObjectsAllowed([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_AreHostObjectsAllowed([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_IsZoomControlEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_IsZoomControlEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
        [PreserveSig] int get_IsBuiltInErrorPageEnabled([MarshalAs(UnmanagedType.Bool)] out bool value);
        [PreserveSig] int put_IsBuiltInErrorPageEnabled([MarshalAs(UnmanagedType.Bool)] bool value);
    }

    [ComImport, Guid("76eceacb-0462-4d94-ac83-423a6793775e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2
    {
        [PreserveSig] int get_Settings([MarshalAs(UnmanagedType.Interface)] out ICoreWebView2Settings settings);
        [PreserveSig] int get_Source([MarshalAs(UnmanagedType.LPWStr)] out string uri);
        [PreserveSig] int Navigate([MarshalAs(UnmanagedType.LPWStr)] string uri);
        [PreserveSig] int NavigateToString([MarshalAs(UnmanagedType.LPWStr)] string htmlContent);
        [PreserveSig] int add_NavigationStarting(IntPtr h, out long t);
        [PreserveSig] int remove_NavigationStarting(long t);
        [PreserveSig] int add_ContentLoading(IntPtr h, out long t);
        [PreserveSig] int remove_ContentLoading(long t);
        [PreserveSig] int add_SourceChanged(IntPtr h, out long t);
        [PreserveSig] int remove_SourceChanged(long t);
        [PreserveSig] int add_HistoryChanged(IntPtr h, out long t);
        [PreserveSig] int remove_HistoryChanged(long t);
        [PreserveSig] int add_NavigationCompleted(IntPtr h, out long t);
        [PreserveSig] int remove_NavigationCompleted(long t);
        [PreserveSig] int add_FrameNavigationStarting(IntPtr h, out long t);
        [PreserveSig] int remove_FrameNavigationStarting(long t);
        [PreserveSig] int add_FrameNavigationCompleted(IntPtr h, out long t);
        [PreserveSig] int remove_FrameNavigationCompleted(long t);
        [PreserveSig] int add_ScriptDialogOpening(IntPtr h, out long t);
        [PreserveSig] int remove_ScriptDialogOpening(long t);
        [PreserveSig] int add_PermissionRequested(IntPtr h, out long t);
        [PreserveSig] int remove_PermissionRequested(long t);
        [PreserveSig] int add_ProcessFailed(ICoreWebView2ProcessFailedEventHandler h, out long t);
        [PreserveSig] int remove_ProcessFailed(long t);
        [PreserveSig] int AddScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string js, IntPtr h);
        [PreserveSig] int RemoveScriptToExecuteOnDocumentCreated([MarshalAs(UnmanagedType.LPWStr)] string id);
        [PreserveSig] int ExecuteScript([MarshalAs(UnmanagedType.LPWStr)] string js, ICoreWebView2ExecuteScriptCompletedHandler h);
        [PreserveSig] int CapturePreview(int fmt, IntPtr stream, IntPtr h);
        [PreserveSig] int Reload();
        [PreserveSig] int PostWebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] string json);
        [PreserveSig] int PostWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] string str);
        [PreserveSig] int add_WebMessageReceived(ICoreWebView2WebMessageReceivedEventHandler h, out long t);
        [PreserveSig] int remove_WebMessageReceived(long t);
    }

    [ComImport, Guid("57213f19-00e6-49fa-8e07-898ea01ecbd2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2WebMessageReceivedEventHandler
    {
        [PreserveSig] int Invoke(ICoreWebView2 sender, ICoreWebView2WebMessageReceivedEventArgs args);
    }

    [ComImport, Guid("0f99a40c-e962-4207-9e92-e3d542eff849"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2WebMessageReceivedEventArgs
    {
        [PreserveSig] int get_Source([MarshalAs(UnmanagedType.LPWStr)] out string value);
        [PreserveSig] int get_WebMessageAsJson([MarshalAs(UnmanagedType.LPWStr)] out string value);
        [PreserveSig] int TryGetWebMessageAsString([MarshalAs(UnmanagedType.LPWStr)] out string value);
    }

    [ComImport, Guid("49511172-cc67-4bca-9923-137112f4c4cc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2ExecuteScriptCompletedHandler
    {
        [PreserveSig] int Invoke(int errorCode, [MarshalAs(UnmanagedType.LPWStr)] string result);
    }

    [ComImport, Guid("8155a9a4-1474-4a86-8cae-151b0fa6b8ca"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2ProcessFailedEventArgs
    {
        [PreserveSig] int get_ProcessFailedKind(out int kind);
    }

    [ComImport, Guid("79e0aea4-990b-42d9-aa1d-0fcc2e5bc7f1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICoreWebView2ProcessFailedEventHandler
    {
        [PreserveSig] int Invoke(ICoreWebView2 sender, ICoreWebView2ProcessFailedEventArgs args);
    }

    #endregion

    #region Win32 P/Invoke

    static class Native
    {
        public const int GWL_EXSTYLE = -20;
        public const int GWL_STYLE = -16;
        public const long WS_CAPTION = 0x00C00000L;
        public const int DWMWA_CLOAKED = 14;
        public const long WS_EX_TOPMOST = 0x00000008L;
        public const long WS_EX_TRANSPARENT = 0x00000020L;
        public const long WS_EX_TOOLWINDOW = 0x00000080L;
        public const long WS_EX_LAYERED = 0x00080000L;
        public const long WS_EX_NOACTIVATE = 0x08000000L;

        public const uint LWA_ALPHA = 0x00000002;
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_SHOWWINDOW = 0x0040;
        public const uint SWP_HIDEWINDOW = 0x0080;

        public const int SW_HIDE = 0;
        public const int SW_SHOW = 5;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_RESTORE = 9;

        public const int WM_ERASEBKGND = 0x0014;
        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int WM_DISPLAYCHANGE = 0x007E;
        public const int WM_DPICHANGED = 0x02E0;
        public const int WM_DWMCOMPOSITIONCHANGED = 0x031E;
        public const int MA_NOACTIVATE = 3;

        public const int VK_LBUTTON = 0x01;
        public const int VK_RBUTTON = 0x02;
        public const int SM_SWAPBUTTON = 23;
        public const uint MONITOR_DEFAULTTONEAREST = 2;
        public const uint GW_OWNER = 4;
        public const int DWMWA_NCRENDERING_POLICY = 2;
        public const int DWMNCRP_DISABLED = 1;
        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        public const int DWMWCP_DONOTROUND = 1;
        public const int DWMWA_BORDER_COLOR = 34;
        public const uint DWMWA_COLOR_NONE = 0xFFFFFFFEu;

        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        public const uint TH32CS_SNAPPROCESS = 0x00000002u;
        public static readonly IntPtr INVALID_HANDLE_VALUE = new IntPtr(-1);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr LoadLibrary(string lpFileName);

        [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
        public static extern IntPtr GetProcAddress(IntPtr hModule, string procName);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

        [DllImport("kernel32.dll")]
        public static extern bool ProcessIdToSessionId(uint processId, out uint sessionId);

        [DllImport("kernel32.dll", EntryPoint = "Process32FirstW", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", EntryPoint = "Process32NextW", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll")]
        public static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetProcessWorkingSetSize(IntPtr hProcess, IntPtr dwMinimumWorkingSetSize, IntPtr dwMaximumWorkingSetSize);

        [DllImport("dwmapi.dll")]
        public static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS pMarInset);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")]
        public static extern int DwmGetWindowAttributeInt(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("user32.dll")]
        public static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint pcrKey, out byte pbAlpha, out uint pdwFlags);

        [DllImport("user32.dll")]
        public static extern int GetWindowRgnBox(IntPtr hWnd, out RECT lprc);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern bool QueryFullProcessImageName(IntPtr hProcess, uint dwFlags, StringBuilder lpExeName, ref uint lpdwSize);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

        [DllImport("user32.dll")]
        public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
        public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
        public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        public static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AllowSetForegroundWindow(int dwProcessId);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll", EntryPoint = "GetWindowTextLengthW", CharSet = CharSet.Unicode)]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", EntryPoint = "GetClassNameW", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("shcore.dll")]
        public static extern int SetProcessDpiAwareness(int awareness);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool DestroyIcon(IntPtr hIcon);

        [DllImport("shcore.dll")]
        public static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        [DllImport("winmm.dll")]
        public static extern uint timeBeginPeriod(uint uPeriod);

        [DllImport("winmm.dll")]
        public static extern uint timeEndPeriod(uint uPeriod);

        public static void EnablePerMonitorDpi()
        {
            try
            {
                // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
                if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
            }
            catch { }
            try
            {
                if (SetProcessDpiAwareness(2) == 0) return;
            }
            catch { }
            try { SetProcessDPIAware(); } catch { }
        }

        public static double GetDpiScale(IntPtr hwnd)
        {
            try
            {
                if (hwnd != IntPtr.Zero)
                {
                    uint dpi = GetDpiForWindow(hwnd);
                    if (dpi >= 72 && dpi <= 480) return dpi / 96.0;
                }
            }
            catch { }
            return 1.0;
        }

        public static double GetDpiScaleForPoint(POINT pt, double fallbackScale)
        {
            try
            {
                IntPtr mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
                if (mon != IntPtr.Zero)
                {
                    uint dpiX, dpiY;
                    if (GetDpiForMonitor(mon, 0, out dpiX, out dpiY) == 0 && dpiX >= 72 && dpiX <= 480)
                    {
                        return dpiX / 96.0;
                    }
                }
            }
            catch { }
            return fallbackScale;
        }

        public static RECT GetWorkAreaForPoint(POINT pt)
        {
            IntPtr mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            return GetWorkAreaForMonitor(mon);
        }

        public static RECT GetWorkAreaForWindow(IntPtr hwnd)
        {
            IntPtr mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            return GetWorkAreaForMonitor(mon);
        }

        private static RECT GetWorkAreaForMonitor(IntPtr mon)
        {
            var mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (mon != IntPtr.Zero && GetMonitorInfo(mon, ref mi))
            {
                return mi.rcWork;
            }
            var wa = Screen.PrimaryScreen.WorkingArea;
            return new RECT { Left = wa.Left, Top = wa.Top, Right = wa.Right, Bottom = wa.Bottom };
        }
    }

    #endregion

    #region Helper Callback Wrappers

    sealed class ActionEnvHandler : ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler
    {
        private readonly Action<int, ICoreWebView2Environment> _cb;
        public ActionEnvHandler(Action<int, ICoreWebView2Environment> cb) { _cb = cb; }
        public int Invoke(int errorCode, ICoreWebView2Environment result)
        {
            if (_cb != null) _cb(errorCode, result);
            return 0;
        }
    }

    sealed class ActionCtrlHandler : ICoreWebView2CreateCoreWebView2ControllerCompletedHandler
    {
        private readonly Action<int, ICoreWebView2Controller> _cb;
        public ActionCtrlHandler(Action<int, ICoreWebView2Controller> cb) { _cb = cb; }
        public int Invoke(int errorCode, ICoreWebView2Controller result)
        {
            if (_cb != null) _cb(errorCode, result);
            return 0;
        }
    }

    sealed class ActionMsgHandler : ICoreWebView2WebMessageReceivedEventHandler
    {
        private readonly Action<string> _cb;
        public ActionMsgHandler(Action<string> cb) { _cb = cb; }
        public int Invoke(ICoreWebView2 sender, ICoreWebView2WebMessageReceivedEventArgs args)
        {
            try
            {
                string json;
                if (args != null && args.get_WebMessageAsJson(out json) == 0 && !string.IsNullOrEmpty(json))
                {
                    if (_cb != null) _cb(json);
                }
            }
            catch { }
            return 0;
        }
    }

    sealed class ActionExecHandler : ICoreWebView2ExecuteScriptCompletedHandler
    {
        private readonly Action<int, string> _cb;
        public ActionExecHandler(Action<int, string> cb) { _cb = cb; }
        public int Invoke(int errorCode, string result)
        {
            if (_cb != null) _cb(errorCode, result);
            return 0;
        }
    }

    sealed class ActionProcessFailedHandler : ICoreWebView2ProcessFailedEventHandler
    {
        private readonly Action<ICoreWebView2, int> _cb;
        public ActionProcessFailedHandler(Action<ICoreWebView2, int> cb) { _cb = cb; }
        public int Invoke(ICoreWebView2 sender, ICoreWebView2ProcessFailedEventArgs args)
        {
            int kind = -1;
            try { if (args != null) args.get_ProcessFailedKind(out kind); } catch { }
            try { if (_cb != null) _cb(sender, kind); } catch { }
            return 0;
        }
    }

    #endregion

    #region Transparent Borderless Form

    sealed class FloatingHostForm : Form
    {
        private readonly bool _noActivate;
        public ICoreWebView2Controller Controller;
        public Action OnDpiScaleChanged;
        public Action OnDwmCompositionChanged;
        public Action OnDisplayChanged;

        public FloatingHostForm(bool noActivate)
        {
            _noActivate = noActivate;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.Black;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint, true);
        }

        protected override bool ShowWithoutActivation
        {
            get { return _noActivate; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= (int)(Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST | Native.WS_EX_LAYERED);
                if (_noActivate) cp.ExStyle |= (int)Native.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyGlassTransparency();
        }

        public void ApplyGlassTransparency()
        {
            if (!IsHandleCreated || IsDisposed || Disposing) return;
            // WS_EX_LAYERED is set by CreateParams. Do not reset the extended style or
            // force a frame change here: that can disturb click-through and re-enter sizing.
            try { Native.SetLayeredWindowAttributes(Handle, 0, 255, Native.LWA_ALPHA); } catch { }
            // Disable DWM non-client drop shadow, rounded frame shadow, and 1px Win11 border around transparent HWND
            try
            {
                int ncDisabled = Native.DWMNCRP_DISABLED;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_NCRENDERING_POLICY, ref ncDisabled, sizeof(int));
            }
            catch { }
            try
            {
                int noRound = Native.DWMWCP_DONOTROUND;
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_WINDOW_CORNER_PREFERENCE, ref noRound, sizeof(int));
            }
            catch { }
            try
            {
                int noBorder = unchecked((int)Native.DWMWA_COLOR_NONE);
                Native.DwmSetWindowAttribute(Handle, Native.DWMWA_BORDER_COLOR, ref noBorder, sizeof(int));
            }
            catch { }
            try
            {
                var m = new MARGINS { Left = -1, Right = -1, Top = -1, Bottom = -1 };
                Native.DwmExtendFrameIntoClientArea(Handle, ref m);
            }
            catch { }
            try { Invalidate(false); } catch { }
        }

        protected override void OnPaintBackground(PaintEventArgs e) { }

        protected override void OnPaint(PaintEventArgs e)
        {
            try { e.Graphics.Clear(Color.FromArgb(0, 0, 0, 0)); } catch { }
        }

        public bool SyncWebViewBounds()
        {
            if (Controller == null || !IsHandleCreated || IsDisposed || Disposing) return true;
            try
            {
                var r = new RECT { Left = 0, Top = 0, Right = ClientSize.Width, Bottom = ClientSize.Height };
                int hrBounds = Controller.put_Bounds(r);
                int hrPos = Controller.NotifyParentWindowPositionChanged();
                return hrBounds >= 0 && hrPos >= 0;
            }
            catch
            {
                return false;
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            SyncWebViewBounds();
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            base.OnLocationChanged(e);
            if (Controller != null)
            {
                try { Controller.NotifyParentWindowPositionChanged(); } catch { }
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_ERASEBKGND)
            {
                m.Result = new IntPtr(1);
                return;
            }
            if (_noActivate && m.Msg == Native.WM_MOUSEACTIVATE)
            {
                m.Result = new IntPtr(Native.MA_NOACTIVATE);
                return;
            }
            if (m.Msg == Native.WM_DPICHANGED)
            {
                base.WndProc(ref m);
                if (OnDpiScaleChanged != null) OnDpiScaleChanged();
                return;
            }
            if (m.Msg == Native.WM_DWMCOMPOSITIONCHANGED)
            {
                base.WndProc(ref m);
                if (OnDwmCompositionChanged != null) OnDwmCompositionChanged();
                return;
            }
            if (m.Msg == Native.WM_DISPLAYCHANGE)
            {
                base.WndProc(ref m);
                if (OnDisplayChanged != null) OnDisplayChanged();
                return;
            }
            base.WndProc(ref m);
        }
    }

    #endregion

    #region Main Floating Pet Host Controller

    // Accessed on the UI thread only. One burst gets one prompt, non-disruptive
    // repaint and one visibility cycle after the last notification has settled.
    sealed class SurfaceRecovery
    {
        private const int MAX_COM_RETRIES = 3;
        private long _settleAt;
        private bool _firstPass;
        private long _lastGpuExit = -1;
        private string _lastGpuSource;
        private string _restartReason;
        private int _comRetryCount;
        public bool Pending { get; private set; }
        public bool NeedsRestart { get { return _restartReason != null; } }
        public string DeferredRestartReason { get; private set; }

        public void Queue(long now, int settleMs, string restartReason)
        {
            if (!Pending) _firstPass = true;
            Pending = true;
            _comRetryCount = 0;
            _settleAt = Math.Max(_settleAt, now + settleMs);
            if (restartReason != null) _restartReason = restartReason;
        }

        public bool QueueGpuExit(long now, string source)
        {
            // Pet and panel share a WebView2 environment. A single GPU exit is
            // reported to both controllers; pair the companion callback even if
            // UI-thread scheduling delays the second controller notification.
            long elapsed = now - _lastGpuExit;
            if (_lastGpuSource != null && _lastGpuSource != source && (Pending || elapsed <= 5000))
            {
                _lastGpuSource = null;
                return false;
            }
            bool repeated = _lastGpuExit >= 0 && elapsed <= 60000;
            _lastGpuExit = now;
            _lastGpuSource = source;
            Queue(now, 450, repeated ? "repeated-gpu-process-exit" : null);
            return true;
        }

        // Negative means wait for a show, resume or end of drag, without polling a timer.
        public int Delay(long now, bool visible, bool interacting)
        {
            if (!Pending || !visible) return -1;
            if (_firstPass) return 0;
            if (interacting) return -1;
            return (int)Math.Max(0, _settleAt - now);
        }

        public bool BeginRefresh()
        {
            bool cycle = !_firstPass;
            _firstPass = false;
            return cycle;
        }

        public bool RetryAfterComFailure(long now, int retryDelayMs)
        {
            if (_comRetryCount >= MAX_COM_RETRIES) return false;
            _comRetryCount++;
            Pending = true;
            _firstPass = false;
            _settleAt = Math.Max(_settleAt, now + retryDelayMs);
            return true;
        }

        public string Complete()
        {
            Pending = false;
            _comRetryCount = 0;
            string reason = _restartReason;
            _restartReason = null;
            return reason;
        }

        // Evaluates completion of a settled visibility cycle: retries bounded COM
        // failures, executes safe restarts immediately, or defers destructive host
        // restarts (e.g. while panel edits are open, pet is cloaked/covered, or dragging).
        public bool EvaluateCycleCompletion(bool comOk, long now, bool restartEligible, bool canRestartNow, out string restartToExecute)
        {
            restartToExecute = null;
            if (!comOk && RetryAfterComFailure(now, 450))
            {
                return false;
            }
            string reason = Complete();
            if (!restartEligible)
            {
                DeferredRestartReason = null;
                return true;
            }
            if (reason == null) return true;
            if (canRestartNow)
            {
                DeferredRestartReason = null;
                restartToExecute = reason;
            }
            else
            {
                DeferredRestartReason = reason;
            }
            return true;
        }

        public string FlushDeferredRestart(bool restartEligible, bool canRestartNow)
        {
            if (DeferredRestartReason == null) return null;
            if (!restartEligible)
            {
                DeferredRestartReason = null;
                return null;
            }
            if (!canRestartNow) return null;
            string reason = DeferredRestartReason;
            DeferredRestartReason = null;
            return reason;
        }

        public void ClearEscalation(bool clearPending)
        {
            _restartReason = null;
            DeferredRestartReason = null;
            if (clearPending)
            {
                Pending = false;
                _firstPass = false;
                _comRetryCount = 0;
            }
        }

        // Pure geometry helper for fullscreen coverage: clips off-screen docked margins
        // against the visible desktop bounds before subtracting covering windows.
        public static bool IsBoundsCovered(RECT target, RECT clipBounds, IList<RECT> covers)
        {
            int l = Math.Max(target.Left, clipBounds.Left);
            int t = Math.Max(target.Top, clipBounds.Top);
            int r = Math.Min(target.Right, clipBounds.Right);
            int b = Math.Min(target.Bottom, clipBounds.Bottom);
            if (r - l < 12 || b - t < 12) return true;
            var rest = new List<RECT>();
            rest.Add(new RECT { Left = l, Top = t, Right = r, Bottom = b });
            if (covers != null)
            {
                for (int ci = 0; ci < covers.Count && rest.Count > 0; ci++)
                {
                    RECT c = covers[ci];
                    for (int i = rest.Count - 1; i >= 0; i--)
                    {
                        RECT a = rest[i];
                        int il = Math.Max(a.Left, c.Left), it = Math.Max(a.Top, c.Top);
                        int ir = Math.Min(a.Right, c.Right), ib = Math.Min(a.Bottom, c.Bottom);
                        if (il >= ir || it >= ib) continue;
                        rest.RemoveAt(i);
                        if (a.Right - a.Left >= 12 && it - a.Top >= 12)
                            rest.Add(new RECT { Left = a.Left, Top = a.Top, Right = a.Right, Bottom = it });
                        if (a.Right - a.Left >= 12 && a.Bottom - ib >= 12)
                            rest.Add(new RECT { Left = a.Left, Top = ib, Right = a.Right, Bottom = a.Bottom });
                        if (il - a.Left >= 12 && ib - it >= 12)
                            rest.Add(new RECT { Left = a.Left, Top = it, Right = il, Bottom = ib });
                        if (a.Right - ir >= 12 && ib - it >= 12)
                            rest.Add(new RECT { Left = ir, Top = it, Right = a.Right, Bottom = ib });
                    }
                }
            }
            return rest.Count == 0;
        }

        // Pure placement helpers for mixed-DPI restart restoration: locate the original
        // monitor using the saved physical size before rescaling and clamping on arrival.
        public static POINT ComputeRestartTargetPoint(int px, int py, int origW, int origH, int fallbackW, int fallbackH)
        {
            int refW = origW > 0 ? origW : fallbackW;
            int refH = origH > 0 ? origH : fallbackH;
            return new POINT { X = px + refW / 2, Y = py + refH / 2 };
        }

        public static void ClampRestartPlacement(int px, int py, int physW, int physH, RECT wa, double scale, out int x, out int y)
        {
            double s = scale > 0.25 ? scale : 1.0;
            int padX = (int)Math.Round(physW * 0.28);
            int topAllow = Math.Max(16, (int)Math.Round(16 * s));
            int bottomAllow = Math.Max(24, (int)Math.Round(36 * s));
            x = Math.Max(wa.Left - padX, Math.Min(wa.Right - physW + padX, px));
            y = Math.Max(wa.Top - topAllow, Math.Min(wa.Bottom - physH + bottomAllow, py));
        }

        public static bool IsRestartCooldownActive(long nowMs, long lastSelfRestartMs, long appStartedAtMs, long uptimeMs, int restartCount)
        {
            if (nowMs - lastSelfRestartMs < 60000) return true;
            if (nowMs - appStartedAtMs >= 600000) restartCount = 0;
            return restartCount >= 5 || (restartCount > 0 && uptimeMs < 60000);
        }
    }

    sealed class HakimiPetApp : ApplicationContext
    {
        private const double ASPECT = 1.5;
        private const int EXTRA_H = 104;
        private const int MIN_STAGE_W = 432;
        private const int PANEL_PAD_X = 28;
        private const int PANEL_PAD_T = 22;
        private const int PANEL_PAD_B = 34;
        private const int PANEL_W = 388 + PANEL_PAD_X * 2; // 444
        private const int PANEL_H = 372 + PANEL_PAD_T + PANEL_PAD_B; // 428
        private const int ORB_SIZE = 76;

        [UnmanagedFunctionPointer(CallingConvention.StdCall, CharSet = CharSet.Unicode)]
        private delegate int CreateEnvInternalDel(
            [MarshalAs(UnmanagedType.I1)] bool checkRunning,
            int runtimeType,
            [MarshalAs(UnmanagedType.LPWStr)] string userDataFolder,
            IntPtr envOptions,
            ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler handler);

        [UnmanagedFunctionPointer(CallingConvention.StdCall, CharSet = CharSet.Unicode)]
        private delegate int CreateEnvLoaderDel(
            [MarshalAs(UnmanagedType.LPWStr)] string browserExecutableFolder,
            [MarshalAs(UnmanagedType.LPWStr)] string userDataFolder,
            IntPtr envOptions,
            ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler handler);

        private readonly int _port;
        private readonly string _baseDir;
        private readonly string _logPath;
        private volatile int _companionPid;
        private readonly uint _myPid;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };

        private readonly FloatingHostForm _petWin;
        private readonly FloatingHostForm _panelWin;
        private ICoreWebView2Environment _env;
        private ICoreWebView2Controller _petCtrl;
        private ICoreWebView2 _petWv;
        private ICoreWebView2Controller _panelCtrl;
        private ICoreWebView2 _panelWv;

        // Keep delegates / COM handlers rooted for lifetime of app
        private ActionEnvHandler _envHandler;
        private ActionCtrlHandler _petCtrlHandler;
        private ActionCtrlHandler _panelCtrlHandler;
        private ActionMsgHandler _petMsgHandler;
        private ActionMsgHandler _panelMsgHandler;
        private ActionExecHandler _noopExecHandler;
        private ActionExecHandler _probeExecHandler;
        private ActionProcessFailedHandler _petProcessFailedHandler;
        private ActionProcessFailedHandler _panelProcessFailedHandler;

        // Stability, sleep/lock suspend & WebView2 GPU/renderer memory watchdog (fixes Issue #12)
        private readonly long _appStartedAtMs = NowMs();
        private bool _hostPowerSuspended = false;
        private bool _sessionLocked, _sessionDisconnected, _systemAsleep;
        private bool _lastSentJsSuspended = false;
        private long _lastProcessReloadMs = 0;
        private long _lastSelfRestartMs = 0;
        private long _lastMemCheckMs = 0;
        private volatile bool _memCheckInFlight = false;
        private int _memHighStrikes = 0;
        private int _wv2MaxPrivateMb = 760;
        private long _lastWsTrimMs = 0;
        private int _lastMotionCursorX = -99999;
        private int _lastMotionCursorY = -99999;
        private long _lastMotionMoveMs = 0;

        private readonly System.Windows.Forms.Timer _fastTimer;
        private readonly System.Windows.Forms.Timer _bindTimer;
        private System.Windows.Forms.Timer _dwmRecoverTimer;
        private readonly SurfaceRecovery _surfaceRecovery = new SurfaceRecovery();
        private bool _refreshingSurfaces;
        private bool _effectiveGpuAcceleration = true;
        private bool _petNeedsVisibilityRestore;
        private bool _panelNeedsVisibilityRestore;
        private int _petVisRestoreRetries;
        private int _panelVisRestoreRetries;
        private const int MAX_VIS_RESTORE_RETRIES = 3;
        private bool _pendingReplaySideDockAfterRestart;
        private uint _sessionDwmPid;
        private long _dwmPidCheckedAt;
        private long _dwmScanSeq;

        // Logical & host state (mirrors macOS floating-pet.js)
        private int _savedSizeH = 240;
        private bool _isPetVisible = true;
        private bool _petEnabledOverall = true;
        private string _petDockMode = "desktop";
        private long _lastPopOutTs = 0;
        private long _composerSnapCooldownUntil = 0;
        private double _compRelLeft = 0, _compRelTop = 0, _compRelRight = 0, _compRelBottom = 0;
        private bool _compRectValid = false;
        private bool _hasDragSnapZone = false;
        private RECT _dragSnapZone;
        private bool _dragNearComposer = false;
        private int _dragSnapRelPct = 16;
        private int _dragSnapLastSentPct = -1;
        private long _dragSnapLastSentAt = 0;
        private ToolStripMenuItem _trayDockModeItem;
        private bool _boundToAgy = false;
        private bool _smoothMode = false;
        private bool _isOrbMode = false;
        private bool _isPanelOpen = false;
        private bool _isShowingOnScreen = false;
        private int _savedFullX;
        private int _savedFullY;
        private int _savedOrbX;
        private int _savedOrbY;
        private bool _hasSavedOrbPos = false;
        private bool _lastAgyRunning = false;
        private bool _hasLastAgyRect = false;
        private RECT _lastAgyRect;
        private bool _dockedOnce = false;
        private bool _hasStrollSub = false;
        private double _strollSubX;
        private double _strollSubY;

        // Desktop & IDE side-edge magnet: live tactile snap while dragging + edge tuck & hover peek
        private string _sideDockEdge = ""; // "" | "left" | "right"
        private string _sideDockSurface = "desktop"; // "desktop" | "ide"
        private bool _sideDockPeeking = false;
        private bool _sideDockWaitCursorLeave = false;
        private long _sideDockLastHoverMs = 0;
        private double _sideDockAnimX = 0;
        private bool _sideDockAnimActive = false;
        private long _sideDockLastTickMs = 0;
        private string _dragMagnetEdge = ""; // "" | "left" | "right"
        private string _lastNotifiedDragMagnetEdge = "";
        private string _dragStartSideEdge = ""; // "" | "left" | "right"
        private int _dragStartSideX = 0;
        private string _dragBrokeOutEdge = ""; // "" | "left" | "right" (blocks re-latching broken-out edge until cleared inward)
        private string _dragDetachedFromEdge = ""; // "" | "left" | "right"
        private string _lastNotifiedSideEdge = "";
        private bool _lastNotifiedSidePeek = false;
        private string _lastNotifiedSideSurface = "";

        // Drag, stroll, wand, click-through state
        private bool _nativeDragging = false;
        private bool _dragSawNativeBtnDown = false;
        private bool _dragUipiLogged = false;
        private bool _dragArmed = false;
        private bool _dragArmSawNativeBtnDown = false;
        private long _dragArmAtMs = 0;
        private int _dragArmMouseX = 0;
        private int _dragArmMouseY = 0;
        private double _dragArmGrabX = 0;
        private double _dragArmGrabY = 0;
        private double _dragArmGrabTop = 0;
        private bool _dragArmHasGrab = false;
        private bool _dragArmHasGrabTop = false;
        private bool _nativeStrolling = false;
        private double _nativeStrollVx = 0;
        private double _nativeStrollVy = 0;
        private long _lastStrollTickMs = 0;
        private long _lastIdleHitCheckMs = 0;
        private bool _wandActive = false;
        private long _lastWandTickMs = 0;
        private double _lastWandSentX = -9999;
        private double _lastWandSentY = -9999;
        private bool _lastWandSentInside = false;
        private bool _lastWandSentNear = false;
        private bool _lastIgnoresMouse = false;
        private bool _lastPanelIgnoresMouse = false;
        private bool _wasInsideWin = false;
        private int _alphaMaskW = 0;
        private int _alphaMaskH = 0;
        private byte[] _alphaMaskBits = null;
        private bool _probeHitPending = false;
        private long _probeHitLastAt = 0;
        private long _probeHitLastSent = 0;
        private double _lastProbeMouseX = double.NaN;
        private double _lastProbeMouseY = double.NaN;
        private POINT _lastIdleCursor;
        private RECT _panelBounds;
        private bool _panelBoundsValid;
        private long _lastIdleGeometryAt;
        private IntPtr _cachedAgyForeground;
        private double _cachedDpiScale = 1.0;
        private long _cachedDpiScaleAt = 0;
        private HashSet<uint> _cachedAgyPids = new HashSet<uint>();
        private IntPtr _cachedAgyHwnd = IntPtr.Zero;
        private long _cachedAgyScanAt = 0;
        private IntPtr _lastTopmostFgHwnd = IntPtr.Zero;
        private long _lastTopmostAssertAt = 0;

        private int _dragMouseStartX = 0;
        private int _dragMouseStartY = 0;
        private int _dragWinStartX = 0;
        private int _dragWinStartY = 0;
        private double _dragGrabFracX = 0.5;
        private double _dragGrabFracY = 0.5;
        private RECT _dragActiveWa = new RECT();
        private bool _hasDragActiveWa = false;
        private int _dragLastMX = 0;
        private int _dragLastMY = 0;
        private long _dragLastTickMs = 0;
        private double _dragVelX = 0;
        private double _dragVelY = 0;
        private long _dragLastTiltSentAt = 0;
        private bool _dragTiltZeroSent = true;
        private int _dragShakeDir = 0;
        private int _dragShakeFlips = 0;
        private long _dragShakeAt = 0;
        private bool _dragDizzySent = false;
        private long _lastEdgeNotifyAt = 0;

        private bool _landCoastActive = false;
        private double _landCoastVx = 0;
        private double _landCoastSubX = 0;
        private RECT _landCoastWa = new RECT();
        private bool _hasLandCoastWa = false;
        private long _landCoastLastMs = 0;
        private long _landCoastUntil = 0;

        // One worker owns health, PID adoption and recovery. Only marker timestamps use wall time.
        private readonly Stopwatch _watchdogClock = Stopwatch.StartNew();
        private long _lastHealthCheckMs = -3500;
        private int _healthProbeInFlight;
        private int _healthFailCount;
        private long _companionReviveCooldownUntilMs;
        private int _companionReviveConsecutiveFails;
        private readonly List<long> _companionReviveHistory = new List<long>();
        private volatile bool _autoExitWithAgy = false;
        private volatile bool _winCloseToTray = true;
        private volatile bool _winCloseAsk = true;
        private readonly List<IntPtr> _trayHiddenAgyHwnds = new List<IntPtr>();
        private long _lastHandledAgyTraySeq = 0;
        private long _lastTrayRestoreAgyMs = 0;
        private string _lastTrayBalloonKind = "relaunch";
        private DateTime _lastPrefsWriteUtc = DateTime.MinValue;
        private NotifyIcon _trayIcon = null;
        private IntPtr _trayIconHandle = IntPtr.Zero;
        private ToolStripMenuItem _trayToggleItem = null;
        private ToolStripMenuItem _trayRelaunchThemeItem = null;
        private ToolStripMenuItem _traySplashItem = null;
        private ToolStripMenuItem _traySplashModeItem = null;
        private ToolStripMenuItem _trayPanelItem = null;
        private ToolStripMenuItem _trayFocusAgyItem = null;
        private ToolStripMenuItem _trayCloseToTrayItem = null;
        private ToolStripMenuItem _trayDockItem = null;
        private ToolStripMenuItem _trayQuitItem = null;
        private string _lang = "zh-CN";
        private bool _bgEnabled = true;
        private bool _cdpConnected = false;
        private bool _cdpStateKnown = false;
        private bool _autoAttachTheme = true;
        private string _splashMode = "full";
        private long _noCdpFirstSeenMs = 0;
        private IntPtr _lastNotifiedNoCdpHwnd = IntPtr.Zero;
        private long _lastRelaunchReqMs = 0;
        private volatile bool _userQuitRequested = false;
        private volatile bool _companionShutdown = false;
        private volatile bool _internalDisposing = false;
        private bool IsQuitting { get { return _internalDisposing || _userQuitRequested || _companionShutdown; } }
        private bool _initialPopAtCursor = false;
        private bool _pendingInitialOpenPanel = false;
        private bool _pendingOpenSettingsTab = false;
        private bool _gpuAcceleration = true;

        public HakimiPetApp(int port, string baseDir, int companionPid)
        {
            _port = port;
            _baseDir = baseDir;
            _logPath = Path.Combine(baseDir, "floating-pet.log");
            _companionPid = companionPid;
            _myPid = (uint)Process.GetCurrentProcess().Id;

            if (string.Equals((Environment.GetEnvironmentVariable("HAKIMI_REOPEN_SETTINGS") ?? "").Trim(), "1", StringComparison.OrdinalIgnoreCase))
            {
                Environment.SetEnvironmentVariable("HAKIMI_REOPEN_SETTINGS", null);
                _pendingInitialOpenPanel = true;
                _pendingOpenSettingsTab = true;
            }
            if (Environment.GetEnvironmentVariable("HAKIMI_REOPEN_PANEL") == "1")
            {
                Environment.SetEnvironmentVariable("HAKIMI_REOPEN_PANEL", null);
                _pendingInitialOpenPanel = true;
            }

            HydrateInitialPrefs();
            _effectiveGpuAcceleration = _gpuAcceleration;
            RestoreRestartTransferredTrayHiddenHwnds();

            _petWin = new FloatingHostForm(true);
            _panelWin = new FloatingHostForm(false);
            _panelWin.LocationChanged += delegate { _panelBoundsValid = false; };
            _panelWin.SizeChanged += delegate { _panelBoundsValid = false; };

            // Initial position at bottom-right of primary monitor work area
            var wa = Screen.PrimaryScreen.WorkingArea;
            int logW, logH;
            CalcPetLogicalDims(_savedSizeH, out logW, out logH);
            // Create handles first so GetDpiForWindow works accurately
            var unused1 = _petWin.Handle;
            var unused2 = _panelWin.Handle;
            double scale = Native.GetDpiScale(_petWin.Handle);
            int physW = ScalePx(logW, scale);
            int physH = ScalePx(logH, scale);
            int restoredX, restoredY;
            if (TryConsumeRestartPetPlacement(logW, logH, ref scale, ref wa, ref physW, ref physH, out restoredX, out restoredY))
            {
                _savedFullX = restoredX;
                _savedFullY = restoredY;
                _dockedOnce = true;
            }
            else if (_initialPopAtCursor)
            {
                Point ml = Cursor.Position;
                Rectangle curWa = Screen.FromPoint(ml).WorkingArea;
                _savedFullX = Math.Max(curWa.Left, Math.Min(curWa.Right - physW, ml.X - physW / 2));
                _savedFullY = Math.Max(curWa.Top, Math.Min(curWa.Bottom - physH, ml.Y - physH / 2));
            }
            else
            {
                _savedFullX = wa.Right - physW - ScalePx(8, scale);
                _savedFullY = wa.Bottom - physH - ScalePx(32, scale);
            }

            SetPetWindowPhysicalRect(_savedFullX, _savedFullY, physW, physH);
            SetPanelWindowPhysicalRect(_savedFullX, Math.Max(wa.Top + 8, _savedFullY - ScalePx(PANEL_H, scale)), ScalePx(PANEL_W, scale), ScalePx(PANEL_H, scale));

            _petWin.OnDpiScaleChanged = OnPetDpiChanged;
            _petWin.OnDwmCompositionChanged = OnHostDwmCompositionChanged;
            _petWin.OnDisplayChanged = OnHostDisplayChanged;
            _panelWin.OnDwmCompositionChanged = OnHostDwmCompositionChanged;
            _panelWin.OnDisplayChanged = OnHostDisplayChanged;
            _petWin.LocationChanged += delegate { _lastIdleGeometryAt = 0; };
            _petWin.SizeChanged += delegate { _lastIdleGeometryAt = 0; };
            _petWin.FormClosed += delegate
            {
                if (!_internalDisposing && !_companionShutdown && !_userQuitRequested)
                {
                    QuitPetFromUser();
                    return;
                }
                ExitThread();
            };

            _noopExecHandler = new ActionExecHandler(delegate { });
            _probeExecHandler = new ActionExecHandler(OnProbeHitResult);
            _petMsgHandler = new ActionMsgHandler(OnWebMessage);
            _panelMsgHandler = new ActionMsgHandler(OnWebMessage);
            _petProcessFailedHandler = new ActionProcessFailedHandler(OnPetProcessFailed);
            _panelProcessFailedHandler = new ActionProcessFailedHandler(OnPanelProcessFailed);

            _wv2MaxPrivateMb = ComputeAdaptiveWv2MaxMb(_gpuAcceleration);
            try
            {
                string rawMaxMb = Environment.GetEnvironmentVariable("HAKIMI_WIN_WV2_MAX_MB");
                int parsedMaxMb;
                if (!string.IsNullOrEmpty(rawMaxMb) && int.TryParse(rawMaxMb.Trim(), out parsedMaxMb) && parsedMaxMb >= 384)
                {
                    _wv2MaxPrivateMb = parsedMaxMb;
                }
            }
            catch { }
            Log("WebView2 memory watchdog limit=" + _wv2MaxPrivateMb + " MB (gpu=" + _gpuAcceleration + ")");

            try
            {
                SystemEvents.SessionSwitch += OnSystemSessionSwitch;
                SystemEvents.PowerModeChanged += OnSystemPowerModeChanged;
            }
            catch { }

            _fastTimer = new System.Windows.Forms.Timer { Interval = 33 };
            _fastTimer.Tick += delegate { FastMotionTick(); };

            _bindTimer = new System.Windows.Forms.Timer { Interval = 350 };
            _bindTimer.Tick += delegate { SyncBindingTick(); };

            _dwmRecoverTimer = new System.Windows.Forms.Timer { Interval = 1400 };
            _dwmRecoverTimer.Tick += delegate { OnDwmRecoverTimerTick(); };

            if (_isPetVisible) ShowPetWindowNoActivate();
            else HidePetWindow();
            HidePanelWindow();

            InitTrayIcon();
            InitWebView2();
        }

        private Icon CreateStarGemTrayIcon()
        {
            using (var bmp = new Bitmap(32, 32, System.Drawing.Imaging.PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                    g.Clear(Color.Transparent);
                    using (var bgBrush = new SolidBrush(Color.FromArgb(235, 18, 22, 54)))
                    using (var rimPen = new Pen(Color.FromArgb(220, 166, 198, 255), 2.0f))
                    {
                        g.FillEllipse(bgBrush, 2, 2, 28, 28);
                        g.DrawEllipse(rimPen, 2, 2, 28, 28);
                    }
                    var starPts = new PointF[]
                    {
                        new PointF(16f, 5f),
                        new PointF(19.2f, 12.8f),
                        new PointF(27f, 16f),
                        new PointF(19.2f, 19.2f),
                        new PointF(16f, 27f),
                        new PointF(12.8f, 19.2f),
                        new PointF(5f, 16f),
                        new PointF(12.8f, 12.8f),
                    };
                    using (var starBrush = new SolidBrush(Color.FromArgb(255, 245, 198, 232)))
                    using (var coreBrush = new SolidBrush(Color.FromArgb(255, 253, 238, 172)))
                    {
                        g.FillPolygon(starBrush, starPts);
                        g.FillEllipse(coreBrush, 13.5f, 13.5f, 5f, 5f);
                    }
                }
                _trayIconHandle = bmp.GetHicon();
                return Icon.FromHandle(_trayIconHandle);
            }
        }

        private string PickLang(string zhCn, string zhTw, string en, string ja, string ko)
        {
            string l = (_lang ?? "zh-CN").Trim();
            if (l.StartsWith("zh-TW", StringComparison.OrdinalIgnoreCase) || l.StartsWith("zh-HK", StringComparison.OrdinalIgnoreCase)) return zhTw;
            if (l.StartsWith("en", StringComparison.OrdinalIgnoreCase)) return en;
            if (l.StartsWith("ja", StringComparison.OrdinalIgnoreCase)) return ja;
            if (l.StartsWith("ko", StringComparison.OrdinalIgnoreCase)) return ko;
            return zhCn;
        }

        private void TriggerThemedAntigravityRelaunch()
        {
            long now = NowMs();
            if (now - _lastRelaunchReqMs < 6000) return;
            _lastRelaunchReqMs = now;
            _noCdpFirstSeenMs = 0;
            Log("Requesting themed Antigravity relaunch via /api/relaunch-antigravity");
            PostCompanion("/api/relaunch-antigravity", "{}");
        }

        private void UpdateTrayMenuText()
        {
            try
            {
                if (_trayToggleItem != null)
                {
                    _trayToggleItem.Text = _petEnabledOverall
                        ? PickLang("隐藏哈基米桌宠", "隱藏哈基米桌寵", "Hide Hakimi Pet", "ハキミを隠す", "하키미 펫 숨기기")
                        : PickLang("显示哈基米桌宠", "顯示哈基米桌寵", "Show Hakimi Pet", "ハキミを表示", "하키미 펫 표시");
                }
                if (_trayRelaunchThemeItem != null)
                {
                    _trayRelaunchThemeItem.Text = _cdpConnected
                        ? PickLang("🔄 重新挂载主题模式（重启 Antigravity）", "🔄 重新掛載主題模式（重啟 Antigravity）", "🔄 Reload Theme Mode (Relaunch Antigravity)", "🔄 テーマモード再読込（Antigravity 再起動）", "🔄 테마 모드 다시 마운트 (Antigravity 재시작)")
                        : PickLang("✨ 加载 4K 壁纸与主题（当前未挂载 · 点击启用）", "✨ 載入 4K 桌布與主題（目前未掛載 · 點擊啟用）", "✨ Enable 4K Theme & Buttons (Relaunch Antigravity)", "✨ 4K壁紙＆テーマを有効化（現在未接続）", "✨ 4K 배경·테마 활성화 (현재 미연결 · 클릭)");
                }
                if (_traySplashItem != null)
                {
                    _traySplashItem.Text = PickLang("✦ 预览反重力开屏动画", "✦ 預覽反重力開屏動畫", "✦ Preview Startup Splash", "✦ 起動スプラッシュを再生", "✦ 시작 오프닝 연출 미리보기");
                }
                if (_traySplashModeItem != null)
                {
                    string sm = (_splashMode ?? "full").ToLowerInvariant();
                    if (sm == "off")
                    {
                        _traySplashModeItem.Text = PickLang("开屏动画：已关闭（点击切换）", "開屏動畫：已關閉（點擊切換）", "Startup Splash: Off (Click to cycle)", "起動スプラッシュ：オフ（クリックで切替）", "시작 오프닝: 꺼짐 (클릭하여 전환)");
                    }
                    else if (sm == "fast")
                    {
                        _traySplashModeItem.Text = PickLang("开屏动画：极速 2.6s（点击切换）", "開屏動畫：極速 2.6s（點擊切換）", "Startup Splash: Fast 2.6s (Click to cycle)", "起動スプラッシュ：高速 2.6秒（クリックで切替）", "시작 오프닝: 고속 2.6초 (클릭하여 전환)");
                    }
                    else
                    {
                        _traySplashModeItem.Text = PickLang("开屏动画：完整 5s（点击切换）", "開屏動畫：完整 5s（點擊切換）", "Startup Splash: Full 5s (Click to cycle)", "起動スプラッシュ：標準 5秒（クリックで切替）", "시작 오프닝: 전체 5초 (클릭하여 전환)");
                    }
                }
                if (_trayDockModeItem != null)
                {
                    bool perched = string.Equals(_petDockMode, "composer", StringComparison.OrdinalIgnoreCase);
                    _trayDockModeItem.Text = perched
                        ? PickLang("让哈基米跳回桌面悬浮", "讓哈基米跳回桌面懸浮", "Pop Hakimi Back to Desktop", "ハキミをデスクトップへ戻す", "하키미를 데스크톱으로 꺼내기")
                        : PickLang("让哈基米趴到输入框", "讓哈基米趴到輸入框", "Perch Hakimi on Chat Box", "ハキミを入力欄に乗せる", "하키미를 입력창에 올리기");
                }
                if (_trayPanelItem != null)
                {
                    _trayPanelItem.Text = PickLang("打开 / 收起快捷面板", "開啟 / 收起快捷面板", "Toggle Quick Panel", "クイックパネルを開く / 閉じる", "빠른 패널 열기 / 닫기");
                }
                bool hasHiddenAgy = HasTrayHiddenAntigravityWindow();
                if (_trayFocusAgyItem != null)
                {
                    _trayFocusAgyItem.Text = hasHiddenAgy
                        ? PickLang("⚡ 恢复 Antigravity 窗口（托盘后台中）", "⚡ 恢復 Antigravity 視窗（系統匣背景中）", "⚡ Restore Antigravity (In System Tray)", "⚡ Antigravity を復帰（トレイ常駐中）", "⚡ Antigravity 창 복원 (트레이 대기 중)")
                        : PickLang("⚡ 唤出 Antigravity 窗口", "⚡ 喚出 Antigravity 視窗", "⚡ Focus Antigravity Window", "⚡ Antigravity を前面へ呼出", "⚡ Antigravity 창 맨 앞으로");
                }
                if (_trayCloseToTrayItem != null)
                {
                    _trayCloseToTrayItem.Text = PickLang("关闭反重力时最小化到托盘", "關閉反重力時最小化到系統匣", "Minimize Antigravity to Tray on Close", "Antigravity終了時にトレイへ最小化", "Antigravity 닫기 시 트레이로 최소화");
                    _trayCloseToTrayItem.Checked = _winCloseToTray;
                }
                if (_trayDockItem != null)
                {
                    _trayDockItem.Text = PickLang("一键归位停靠", "一鍵歸位停靠", "Dock Pet to Corner", "所定位置へドック", "기본 위치로 도킹");
                }
                if (_trayQuitItem != null)
                {
                    _trayQuitItem.Text = PickLang("退出哈基米桌宠", "退出哈基米桌寵", "Quit Hakimi Pet", "ハキミを終了", "하키미 종료");
                }
                if (_trayIcon != null)
                {
                    string tip = hasHiddenAgy
                        ? PickLang("Antigravity 已最小化到托盘（左键点击恢复）", "Antigravity 已最小化到系統匣（左鍵點擊恢復）", "Antigravity in tray (Click to restore)", "Antigravity トレイ常駐中（クリックで復帰）", "Antigravity 트레이 대기 중 (클릭하여 복원)")
                        : (!_cdpConnected
                            ? PickLang("哈基米 · 主题未挂载（右键一键启用）", "哈基米 · 主題未掛載（右鍵一鍵啟用）", "Hakimi · Theme detached (Right-click)", "ハキミ · テーマ未接続（右クリック）", "하키미 · 테마 미연결 (우클릭 활성화)")
                            : (_petEnabledOverall
                                ? PickLang("哈基米桌宠（左键隐藏 / 右键菜单）", "哈基米桌寵（左鍵隱藏 / 右鍵選單）", "Hakimi Pet (Click: hide / Right-click)", "ハキミ（左:隠す / 右:メニュー）", "하키미 펫 (좌클릭:숨김 / 우클릭:메뉴)")
                                : PickLang("哈基米桌宠（左键显示 / 右键菜单）", "哈基米桌寵（左鍵顯示 / 右鍵選單）", "Hakimi Pet (Click: show / Right-click)", "ハキミ（左:表示 / 右:メニュー）", "하키미 펫 (좌클릭:표시 / 우클릭:메뉴)")));
                    if (tip.Length > 62) tip = tip.Substring(0, 62);
                    _trayIcon.Text = tip;
                }
            }
            catch { }
        }

        private bool IsComposerPerchActive()
        {
            if (!string.Equals(_petDockMode, "composer", StringComparison.OrdinalIgnoreCase)) return false;
            if (_cdpStateKnown) return _cdpConnected;
            // Before first /health or SSE cdpStatus arrives (~100ms at boot), avoid a 1-frame desktop flash
            // only if an Antigravity main window is currently visible; once cdpStatus arrives, _cdpConnected is authoritative.
            IntPtr agyHwnd;
            RECT agyRect;
            HashSet<uint> agyPids;
            return FindAntigravityMainWindow(out agyHwnd, out agyRect, out agyPids) && agyHwnd != IntPtr.Zero;
        }

        private bool ShouldFloatOnDesktop()
        {
            return _petEnabledOverall && !IsComposerPerchActive();
        }

        private void ApplyCdpConnectionState(bool connected)
        {
            bool changed = !_cdpStateKnown || (_cdpConnected != connected);
            _cdpStateKnown = true;
            _cdpConnected = connected;
            if (!connected)
            {
                _compRectValid = false;
                _hasDragSnapZone = false;
                if (_dragNearComposer)
                {
                    _dragNearComposer = false;
                    EvalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
                }
            }
            if (changed)
            {
                bool nextFloat = ShouldFloatOnDesktop();
                bool wantOrb = !nextFloat && !_petEnabledOverall && !_cdpConnected;
                if (nextFloat != _isPetVisible || wantOrb != _isOrbMode)
                {
                    ApplyVisibility(nextFloat, wantOrb, false);
                }
                UpdateTrayMenuText();
            }
        }

        private void TogglePetFromTray()
        {
            bool nextVis = !_petEnabledOverall;
            _petEnabledOverall = nextVis;
            bool nextFloat = ShouldFloatOnDesktop();
            bool useOrb = !nextVis && (_cdpStateKnown && !_cdpConnected);
            ApplyVisibility(nextFloat, useOrb, nextFloat);
            PostCompanion("/api/pet-toggle", "{\"visible\":" + (nextVis ? "true" : "false") + "}");
            UpdateTrayMenuText();
        }

        private void InitTrayIcon()
        {
            try
            {
                var menu = new ContextMenuStrip();
                _trayToggleItem = new ToolStripMenuItem("隐藏哈基米桌宠", null, delegate { TogglePetFromTray(); });
                _trayRelaunchThemeItem = new ToolStripMenuItem("✨ 加载 4K 壁纸与主题（当前未挂载 · 点击启用）", null, delegate
                {
                    TriggerThemedAntigravityRelaunch();
                });
                _traySplashItem = new ToolStripMenuItem("✦ 预览反重力开屏动画", null, delegate
                {
                    PostCompanion("/api/splash-preview", "{}");
                });
                _traySplashModeItem = new ToolStripMenuItem("开屏动画：完整 5s（点击切换）", null, delegate
                {
                    string cur = (_splashMode ?? "full").ToLowerInvariant();
                    string next = cur == "full" ? "fast" : (cur == "fast" ? "off" : "full");
                    _splashMode = next;
                    PostCompanion("/api/pet-prefs", "{\"splashMode\":\"" + next + "\"}");
                    UpdateTrayMenuText();
                });
                _trayDockModeItem = new ToolStripMenuItem("让哈基米趴到输入框", null, delegate
                {
                    bool perched = string.Equals(_petDockMode, "composer", StringComparison.OrdinalIgnoreCase);
                    if (!perched && _cdpStateKnown && !_cdpConnected)
                    {
                        _petEnabledOverall = true;
                        if (!_isPetVisible) ApplyVisibility(true, false, false);
                        PostCompanion("/api/pet-cmd", "{\"cmd\":\"need-agy-for-perch\"}");
                        UpdateTrayMenuText();
                        return;
                    }
                    string nextMode = perched ? "desktop" : "composer";
                    _petDockMode = nextMode;
                    _petEnabledOverall = true;
                    bool nextFloat = ShouldFloatOnDesktop();
                    ApplyVisibility(nextFloat, false, nextFloat && !_isPetVisible);
                    PostCompanion("/api/pet-dock", "{\"dockMode\":\"" + nextMode + "\"}");
                    UpdateTrayMenuText();
                });
                _trayPanelItem = new ToolStripMenuItem("打开 / 收起快捷面板", null, delegate
                {
                    if (string.Equals(_petDockMode, "composer", StringComparison.OrdinalIgnoreCase))
                    {
                        _petDockMode = "desktop";
                        _petEnabledOverall = true;
                        ApplyVisibility(true, false, false);
                        PostCompanion("/api/pet-dock", "{\"dockMode\":\"desktop\",\"openPanel\":true}");
                        UpdateTrayMenuText();
                        return;
                    }
                    if (!_isPetVisible)
                    {
                        _petEnabledOverall = true;
                        ApplyVisibility(true, false, false);
                        PostCompanion("/api/pet-toggle", "{\"visible\":true}");
                    }
                    SetPanelOpenState(!_isPanelOpen);
                });
                _trayFocusAgyItem = new ToolStripMenuItem("⚡ 唤出 Antigravity 窗口", null, delegate
                {
                    FocusAntigravityMainWindow();
                });
                _trayCloseToTrayItem = new ToolStripMenuItem("关闭反重力时最小化到托盘", null, delegate
                {
                    bool nextVal = !_winCloseToTray;
                    _winCloseToTray = nextVal;
                    if (!nextVal) _winCloseAsk = false;
                    PostCompanion("/api/pet-prefs", nextVal
                        ? "{\"winCloseToTray\":true}"
                        : "{\"winCloseToTray\":false,\"winCloseAsk\":false}");
                    UpdateTrayMenuText();
                });
                _trayCloseToTrayItem.Checked = _winCloseToTray;
                _trayDockItem = new ToolStripMenuItem("一键归位停靠", null, delegate
                {
                    _petEnabledOverall = true;
                    if (string.Equals(_petDockMode, "composer", StringComparison.OrdinalIgnoreCase))
                    {
                        _petDockMode = "desktop";
                        ApplyVisibility(true, false, false);
                        PostCompanion("/api/pet-dock", "{\"dockMode\":\"desktop\"}");
                    }
                    else if (!_isPetVisible)
                    {
                        ApplyVisibility(true, false, false);
                        PostCompanion("/api/pet-toggle", "{\"visible\":true}");
                    }
                    DockToAntigravity();
                    UpdateTrayMenuText();
                });
                _trayQuitItem = new ToolStripMenuItem("退出哈基米桌宠", null, delegate { QuitPetFromUser(); });
                menu.Items.Add(_trayToggleItem);
                menu.Items.Add(_trayRelaunchThemeItem);
                menu.Items.Add(_traySplashItem);
                menu.Items.Add(_traySplashModeItem);
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add(_trayDockModeItem);
                menu.Items.Add(_trayPanelItem);
                menu.Items.Add(_trayFocusAgyItem);
                menu.Items.Add(_trayCloseToTrayItem);
                menu.Items.Add(_trayDockItem);
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add(_trayQuitItem);

                _trayIcon = new NotifyIcon();
                _trayIcon.Icon = CreateStarGemTrayIcon();
                _trayIcon.ContextMenuStrip = menu;
                _trayIcon.MouseClick += delegate(object sender, MouseEventArgs e)
                {
                    if (e.Button == MouseButtons.Left)
                    {
                        if (HasTrayHiddenAntigravityWindow())
                        {
                            _lastTrayRestoreAgyMs = NowMs();
                            FocusAntigravityMainWindow();
                        }
                        else if (NowMs() - _lastTrayRestoreAgyMs >= 650)
                        {
                            TogglePetFromTray();
                        }
                    }
                };
                _trayIcon.MouseDoubleClick += delegate(object sender, MouseEventArgs e)
                {
                    if (e.Button == MouseButtons.Left && HasTrayHiddenAntigravityWindow())
                    {
                        _lastTrayRestoreAgyMs = NowMs();
                        FocusAntigravityMainWindow();
                    }
                };
                _trayIcon.BalloonTipClicked += delegate
                {
                    if (_lastTrayBalloonKind == "tray_minimized")
                    {
                        FocusAntigravityMainWindow();
                    }
                    else
                    {
                        TriggerThemedAntigravityRelaunch();
                    }
                };
                _trayIcon.Visible = true;
                UpdateTrayMenuText();
            }
            catch (Exception ex)
            {
                Log("InitTrayIcon warning: " + ex.Message);
            }
        }

        private readonly object _logLock = new object();
        private static readonly Encoding LogEncoding = new UTF8Encoding(false);

        private static void TrimLogTail(FileStream log)
        {
            // Include the preceding byte so a line starting exactly at the boundary survives.
            const int tailLength = 256 * 1024 + 1;
            log.Seek(-tailLength, SeekOrigin.End);
            byte[] tail;
            using (var reader = new BinaryReader(log, LogEncoding, true))
                tail = reader.ReadBytes(tailLength);
            if (tail.Length != tailLength) throw new EndOfStreamException();

            // Copy only complete lines, never a partial UTF-8 code point or a torn last write.
            int first = Array.IndexOf(tail, (byte)'\n');
            int last = Array.LastIndexOf(tail, (byte)'\n');
            log.Position = 0;
            if (last > first) log.Write(tail, first + 1, last - first);
            log.SetLength(log.Position);
        }

        private void Log(string msg)
        {
            try
            {
                lock (_logLock)
                {
                    if (msg != null && msg.Length > 32768) msg = msg.Substring(0, 32768) + " [truncated]";
                    string line = "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) +
                        "] [floating-pet-win] [pid=" + _myPid + "] " + msg + "\r\n";
                    byte[] bytes = LogEncoding.GetBytes(line);
                    using (var log = new FileStream(_logPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read))
                    {
                        if (log.Length + bytes.Length > 4 * 1024 * 1024) TrimLogTail(log);
                        else log.Seek(0, SeekOrigin.End);
                        log.Write(bytes, 0, bytes.Length);
                    }
                }
            }
            catch { }
        }

        private static long NowMs()
        {
            return DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond;
        }

        private static int ScalePx(double logical, double scale)
        {
            return (int)Math.Round(logical * scale);
        }

        private static bool IsLeftButtonDown()
        {
            int vk = Native.GetSystemMetrics(Native.SM_SWAPBUTTON) != 0 ? Native.VK_RBUTTON : Native.VK_LBUTTON;
            return (Native.GetAsyncKeyState(vk) & 0x8000) != 0;
        }

        private void CalcPetLogicalDims(int sizeH, out int w, out int h)
        {
            w = Math.Max(MIN_STAGE_W, (int)Math.Round(sizeH * ASPECT) + 56);
            h = sizeH + EXTRA_H;
        }

        private void GetCurrentPetLogicalDims(out int w, out int h)
        {
            if (_isOrbMode)
            {
                w = ORB_SIZE;
                h = ORB_SIZE;
            }
            else
            {
                CalcPetLogicalDims(_savedSizeH, out w, out h);
            }
        }

        private void HydrateInitialPrefs()
        {
            try
            {
                string envGpu = (Environment.GetEnvironmentVariable("HAKIMI_GPU_ACCEL") ?? "").Trim();
                if (string.Equals(envGpu, "0", StringComparison.OrdinalIgnoreCase)) _gpuAcceleration = false;
                else if (string.Equals(envGpu, "1", StringComparison.OrdinalIgnoreCase)) _gpuAcceleration = true;

                string prefsPath = Path.Combine(_baseDir, "prefs.json");
                if (!File.Exists(prefsPath)) return;
                _lastPrefsWriteUtc = File.GetLastWriteTimeUtc(prefsPath);
                string raw = File.ReadAllText(prefsPath, Encoding.UTF8);
                var obj = _json.DeserializeObject(raw) as Dictionary<string, object>;
                if (obj == null) return;
                object v;
                if (obj.TryGetValue("sizePx", out v) && v != null)
                {
                    int sz = Convert.ToInt32(v, CultureInfo.InvariantCulture);
                    _savedSizeH = Math.Max(180, Math.Min(340, sz));
                }
                if (obj.TryGetValue("language", out v) && v is string && !string.IsNullOrEmpty((string)v))
                {
                    _lang = (string)v;
                }
                if (obj.TryGetValue("bgEnabled", out v) && v is bool)
                {
                    _bgEnabled = (bool)v;
                }
                if (obj.TryGetValue("boundToAgy", out v) && v is bool)
                {
                    bool nextBound = (bool)v;
                    if (nextBound != _boundToAgy)
                    {
                        _boundToAgy = nextBound;
                        ClearSideDock();
                    }
                }
                if (obj.TryGetValue("smoothMode", out v) && v is bool)
                {
                    _smoothMode = (bool)v;
                }
                if (obj.TryGetValue("autoExitWithAgy", out v) && v is bool)
                {
                    _autoExitWithAgy = (bool)v;
                }
                if (obj.TryGetValue("winCloseToTray", out v) && v is bool)
                {
                    _winCloseToTray = (bool)v;
                }
                if (obj.TryGetValue("winCloseAsk", out v) && v is bool)
                {
                    _winCloseAsk = (bool)v;
                }
                if (obj.TryGetValue("petDockMode", out v) && v is string)
                {
                    string dm = (string)v;
                    _petDockMode = string.Equals(dm, "composer", StringComparison.OrdinalIgnoreCase) ? "composer" : "desktop";
                }
                if (obj.TryGetValue("language", out v) && v is string && !string.IsNullOrEmpty((string)v))
                {
                    _lang = (string)v;
                }
                if (obj.TryGetValue("bgEnabled", out v) && v is bool)
                {
                    _bgEnabled = (bool)v;
                }
                if (obj.TryGetValue("petVisible", out v) && v is bool)
                {
                    _petEnabledOverall = (bool)v;
                }
                if (obj.TryGetValue("gpuAcceleration", out v) && v is bool)
                {
                    _gpuAcceleration = (bool)v;
                }
                object orbObj;
                if (obj.TryGetValue("orbPosWin", out orbObj) && orbObj is Dictionary<string, object>)
                {
                    var od = (Dictionary<string, object>)orbObj;
                    double oxv, oyv;
                    if (TryGetDouble(od, "x", out oxv) && TryGetDouble(od, "y", out oyv))
                    {
                        _savedOrbX = (int)Math.Round(oxv);
                        _savedOrbY = (int)Math.Round(oyv);
                        _hasSavedOrbPos = true;
                    }
                }
                _isPetVisible = ShouldFloatOnDesktop();
                object popObj;
                if (_isPetVisible && obj.TryGetValue("popOutAt", out popObj) && popObj is Dictionary<string, object>)
                {
                    var pop = (Dictionary<string, object>)popObj;
                    long popTs = 0;
                    object tsObj;
                    if (pop.TryGetValue("ts", out tsObj) && tsObj != null)
                    {
                        try { popTs = Convert.ToInt64(tsObj, CultureInfo.InvariantCulture); } catch { }
                    }
                    long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if (popTs > 0 && (nowMs - popTs) < 5000)
                    {
                        _lastPopOutTs = popTs;
                        _composerSnapCooldownUntil = NowMs() + 1400;
                        object atCurObj;
                        if (pop.TryGetValue("atCursor", out atCurObj) && atCurObj is bool && (bool)atCurObj)
                        {
                            _initialPopAtCursor = true;
                        }
                        object openPanelObj;
                        if (pop.TryGetValue("openPanel", out openPanelObj) && openPanelObj is bool && (bool)openPanelObj)
                        {
                            _pendingInitialOpenPanel = true;
                        }
                    }
                }
            }
            catch { }
        }

        private static string StripWebView2GpuDisableFlags(string rawArgs)
        {
            if (string.IsNullOrEmpty(rawArgs)) return "";
            string stripped = System.Text.RegularExpressions.Regex.Replace(
                rawArgs,
                @"(?i)(?:^|\s)--(?:disable-accelerated-2d-canvas|disable-gpu)(?=\s|$)",
                " "
            );
            return System.Text.RegularExpressions.Regex.Replace(stripped, @"\s+", " ").Trim();
        }

        private void InitWebView2()
        {
            try
            {
                // Allow WebAudio & WAV effects without gesture block. Respect user's gpuAcceleration setting
                // (default ON -> D3D11 ANGLE 2D canvas guarded by idle sheet purge & memory watchdog;
                // OFF -> safe CPU Skia 2D canvas with intact transparent DWM window).
                string prevArgs = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") ?? "";
                string mergedArgs = StripWebView2GpuDisableFlags(prevArgs);
                if (mergedArgs.IndexOf("autoplay-policy", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    mergedArgs = (mergedArgs + " --autoplay-policy=no-user-gesture-required").Trim();
                }
                string envAccelOverride = (Environment.GetEnvironmentVariable("HAKIMI_WIN_ACCEL_2D") ?? "").Trim();
                bool useGpuAccel = _gpuAcceleration;
                if (string.Equals(envAccelOverride, "1", StringComparison.OrdinalIgnoreCase)) useGpuAccel = true;
                else if (string.Equals(envAccelOverride, "0", StringComparison.OrdinalIgnoreCase)) useGpuAccel = false;
                _effectiveGpuAcceleration = useGpuAccel;
                if (!useGpuAccel)
                {
                    mergedArgs = (mergedArgs + " --disable-accelerated-2d-canvas").Trim();
                }
                Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", mergedArgs);
                Log("WebView2 GPU acceleration: " + (useGpuAccel ? "ON (D3D11 2D canvas)" : "OFF (CPU Skia 2D canvas)"));

                string udf = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AntigravityHakimiPet",
                    useGpuAccel ? "WebView2" : "WebView2-sw"
                );
                try { Directory.CreateDirectory(udf); } catch { }

                _envHandler = new ActionEnvHandler(OnEnvironmentCreated);

                // Prefer WebView2Loader.dll if colocated, else directly invoke installed EdgeWebView2 runtime
                string loaderPath = Path.Combine(_baseDir, "WebView2Loader.dll");
                if (File.Exists(loaderPath))
                {
                    IntPtr hLoader = Native.LoadLibrary(loaderPath);
                    if (hLoader != IntPtr.Zero)
                    {
                        IntPtr pFn = Native.GetProcAddress(hLoader, "CreateCoreWebView2EnvironmentWithOptions");
                        if (pFn != IntPtr.Zero)
                        {
                            var fn = (CreateEnvLoaderDel)Marshal.GetDelegateForFunctionPointer(pFn, typeof(CreateEnvLoaderDel));
                            int hrL = fn(null, udf, IntPtr.Zero, _envHandler);
                            if (hrL == 0)
                            {
                                Log("Initializing via WebView2Loader.dll");
                                return;
                            }
                            Log("WebView2Loader.dll returned hr=0x" + hrL.ToString("X"));
                        }
                    }
                }

                int runtimeType;
                string dllPath = FindEmbeddedWebViewDll(out runtimeType);
                if (string.IsNullOrEmpty(dllPath))
                {
                    Log("FATAL: Edge WebView2 Runtime not found on this machine.");
                    Environment.ExitCode = 2;
                    ExitThread();
                    return;
                }

                IntPtr hMod = Native.LoadLibrary(dllPath);
                if (hMod == IntPtr.Zero)
                {
                    Log("FATAL: LoadLibrary failed for " + dllPath + " err=" + Marshal.GetLastWin32Error());
                    Environment.ExitCode = 3;
                    ExitThread();
                    return;
                }

                IntPtr pInternal = Native.GetProcAddress(hMod, "CreateWebViewEnvironmentWithOptionsInternal");
                if (pInternal == IntPtr.Zero)
                {
                    Log("FATAL: CreateWebViewEnvironmentWithOptionsInternal export missing in " + dllPath);
                    Environment.ExitCode = 4;
                    ExitThread();
                    return;
                }

                var createInternal = (CreateEnvInternalDel)Marshal.GetDelegateForFunctionPointer(pInternal, typeof(CreateEnvInternalDel));
                int hr = createInternal(false, runtimeType, udf, IntPtr.Zero, _envHandler);
                if (hr != 0)
                {
                    Log("FATAL: CreateWebViewEnvironmentWithOptionsInternal failed hr=0x" + hr.ToString("X"));
                    Environment.ExitCode = 5;
                    ExitThread();
                    return;
                }
                Log("Initializing WebView2 (runtimeType=" + runtimeType + ") via " + dllPath);
            }
            catch (Exception ex)
            {
                Log("FATAL InitWebView2 exception: " + ex);
                Environment.ExitCode = 6;
                ExitThread();
            }
        }

        private static string FindEmbeddedWebViewDll(out int runtimeType)
        {
            runtimeType = 0;
            // 1. Registry-reported Evergreen WebView2 Runtime version
            string regVer = ReadWebView2RegistryVersion();
            string[] wv2Roots = {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\EdgeWebView\Application"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\EdgeWebView\Application"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\EdgeWebView\Application")
            };
            if (!string.IsNullOrEmpty(regVer))
            {
                foreach (var root in wv2Roots)
                {
                    string cand = Path.Combine(root, regVer, @"EBWebView\x64\EmbeddedBrowserWebView.dll");
                    if (File.Exists(cand)) { runtimeType = 0; return cand; }
                }
            }
            // 2. Scan WebView2 Runtime directories by highest version
            string foundWv2 = ScanLatestEmbeddedDll(wv2Roots);
            if (!string.IsNullOrEmpty(foundWv2)) { runtimeType = 0; return foundWv2; }

            // 3. Fallback: Microsoft Edge browser installation
            string[] edgeRoots = {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application")
            };
            string foundEdge = ScanLatestEmbeddedDll(edgeRoots);
            if (!string.IsNullOrEmpty(foundEdge)) { runtimeType = 1; return foundEdge; }

            return null;
        }

        private static string ReadWebView2RegistryVersion()
        {
            string[] subKeys = {
                @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
                @"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
            };
            RegistryKey[] hives = { Registry.LocalMachine, Registry.CurrentUser };
            foreach (var hive in hives)
            {
                foreach (var sk in subKeys)
                {
                    try
                    {
                        using (var k = hive.OpenSubKey(sk))
                        {
                            if (k != null)
                            {
                                var pv = k.GetValue("pv") as string;
                                if (!string.IsNullOrEmpty(pv) && pv != "0.0.0.0") return pv;
                            }
                        }
                    }
                    catch { }
                }
            }
            return null;
        }

        private static string ScanLatestEmbeddedDll(string[] roots)
        {
            Version bestVer = null;
            string bestPath = null;
            foreach (var root in roots)
            {
                if (!Directory.Exists(root)) continue;
                string[] dirs;
                try { dirs = Directory.GetDirectories(root); } catch { continue; }
                foreach (var dir in dirs)
                {
                    string cand = Path.Combine(dir, @"EBWebView\x64\EmbeddedBrowserWebView.dll");
                    if (!File.Exists(cand)) continue;
                    string name = Path.GetFileName(dir);
                    Version v;
                    if (!Version.TryParse(name, out v)) v = new Version(0, 0, 0, 0);
                    if (bestVer == null || v > bestVer)
                    {
                        bestVer = v;
                        bestPath = cand;
                    }
                }
            }
            return bestPath;
        }

        private void OnEnvironmentCreated(int hr, ICoreWebView2Environment env)
        {
            if (hr != 0 || env == null)
            {
                Log("FATAL: Environment creation failed hr=0x" + hr.ToString("X"));
                Environment.ExitCode = 7;
                ExitThread();
                return;
            }
            _env = env;
            try
            {
                string ver;
                if (env.get_BrowserVersionString(out ver) == 0) Log("WebView2 ready: v" + ver);
            }
            catch { }

            _petCtrlHandler = new ActionCtrlHandler(OnPetControllerCreated);
            _panelCtrlHandler = new ActionCtrlHandler(OnPanelControllerCreated);
            env.CreateCoreWebView2Controller(_petWin.Handle, _petCtrlHandler);
            env.CreateCoreWebView2Controller(_panelWin.Handle, _panelCtrlHandler);
        }

        private void ConfigureController(ICoreWebView2Controller ctrl, FloatingHostForm host, string url, ActionMsgHandler msgHandler, ActionProcessFailedHandler failHandler, out ICoreWebView2 wvOut)
        {
            wvOut = null;
            host.Controller = ctrl;
            var ctrl2 = ctrl as ICoreWebView2Controller2;
            if (ctrl2 != null)
            {
                var transparent = new COREWEBVIEW2_COLOR { A = 0, R = 0, G = 0, B = 0 };
                ctrl2.put_DefaultBackgroundColor(transparent);
            }
            host.ApplyGlassTransparency();
            host.SyncWebViewBounds();
            ctrl.put_IsVisible(CanShowController(host));
            ICoreWebView2 wv;
            if (ctrl.get_CoreWebView2(out wv) == 0 && wv != null)
            {
                wvOut = wv;
                try
                {
                    ICoreWebView2Settings settings;
                    if (wv.get_Settings(out settings) == 0 && settings != null)
                    {
                        settings.put_IsScriptEnabled(true);
                        settings.put_IsWebMessageEnabled(true);
                        settings.put_AreDefaultScriptDialogsEnabled(false);
                        settings.put_IsStatusBarEnabled(false);
                        settings.put_AreDefaultContextMenusEnabled(false);
                        settings.put_IsZoomControlEnabled(false);
                        settings.put_IsBuiltInErrorPageEnabled(false);
                    }
                }
                catch { }
                long tok;
                wv.add_WebMessageReceived(msgHandler, out tok);
                if (failHandler != null)
                {
                    try
                    {
                        long failTok;
                        wv.add_ProcessFailed(failHandler, out failTok);
                    }
                    catch { }
                }
                wv.Navigate(url);
            }
        }

        private void OnPetControllerCreated(int hr, ICoreWebView2Controller ctrl)
        {
            if (hr != 0 || ctrl == null)
            {
                Log("FATAL: Pet controller failed hr=0x" + hr.ToString("X"));
                Environment.ExitCode = 8;
                ExitThread();
                return;
            }
            _petCtrl = ctrl;
            ConfigureController(ctrl, _petWin, "http://127.0.0.1:" + _port + "/pet-window.html", _petMsgHandler, _petProcessFailedHandler, out _petWv);
            if ((_isShowingOnScreen || _isPanelOpen) && !_hostPowerSuspended) UpdateFastTimerPace(true);
            _bindTimer.Start();
            SyncBindingTick();
            Log("Pet WebView2 mounted (port=" + _port + ", boundToAgy=" + _boundToAgy + ")");
        }

        private void OnPanelControllerCreated(int hr, ICoreWebView2Controller ctrl)
        {
            if (hr != 0 || ctrl == null)
            {
                Log("WARN: Panel controller failed hr=0x" + hr.ToString("X"));
                return;
            }
            _panelCtrl = ctrl;
            string panelUrl = "http://127.0.0.1:" + _port + "/pet-window.html?view=panel" + (_pendingOpenSettingsTab ? "&tab=settings&gpuChanged=1" : "");
            _pendingOpenSettingsTab = false;
            ConfigureController(ctrl, _panelWin, panelUrl, _panelMsgHandler, _panelProcessFailedHandler, out _panelWv);
            Log("Panel WebView2 mounted");
            if (_pendingInitialOpenPanel && _isPetVisible)
            {
                _pendingInitialOpenPanel = false;
                SetPanelOpenState(true);
            }
        }

        private void NotifyPetHostSuspended(bool suspended)
        {
            if (_petWv == null) return;
            if (suspended == _lastSentJsSuspended) return;
            _lastSentJsSuspended = suspended;
            EvalPetJs("if(typeof window.__petSetHostSuspended==='function'){window.__petSetHostSuspended(" + (suspended ? "true" : "false") + ");}");
        }

        private void OnSystemSessionSwitch(object sender, SessionSwitchEventArgs e)
        {
            if (e == null) return;
            bool lockState = (e.Reason == SessionSwitchReason.SessionLock || e.Reason == SessionSwitchReason.ConsoleDisconnect || e.Reason == SessionSwitchReason.RemoteDisconnect);
            bool unlockState = (e.Reason == SessionSwitchReason.SessionUnlock || e.Reason == SessionSwitchReason.ConsoleConnect || e.Reason == SessionSwitchReason.RemoteConnect);
            if (!lockState && !unlockState) return;
            try
            {
                if (_petWin != null && _petWin.IsHandleCreated && !_petWin.IsDisposed)
                {
                    _petWin.BeginInvoke((MethodInvoker)delegate
                    {
                        if (e.Reason == SessionSwitchReason.SessionLock || e.Reason == SessionSwitchReason.SessionUnlock)
                            _sessionLocked = lockState;
                        else _sessionDisconnected = lockState;
                        SetHostPowerSuspended(_sessionLocked || _sessionDisconnected || _systemAsleep, "SessionSwitch:" + e.Reason);
                    });
                }
            }
            catch { }
        }

        private void OnSystemPowerModeChanged(object sender, PowerModeChangedEventArgs e)
        {
            if (e == null) return;
            if (e.Mode != PowerModes.Suspend && e.Mode != PowerModes.Resume) return;
            bool susp = (e.Mode == PowerModes.Suspend);
            try
            {
                if (_petWin != null && _petWin.IsHandleCreated && !_petWin.IsDisposed)
                {
                    _petWin.BeginInvoke((MethodInvoker)delegate
                    {
                        // A power resume can arrive while the user session is still locked.
                        _systemAsleep = susp;
                        SetHostPowerSuspended(_sessionLocked || _sessionDisconnected || _systemAsleep, "PowerMode:" + e.Mode);
                    });
                }
            }
            catch { }
        }

        private bool CanShowController(FloatingHostForm host)
        {
            if (IsQuitting || _hostPowerSuspended || host == null || !host.IsHandleCreated ||
                host.IsDisposed || host.Disposing) return false;
            // These forms are shown via user32.ShowWindow, not Form.Show(). An open
            // panel can be temporarily hidden by the Antigravity foreground binding.
            return (host == _petWin ? _isShowingOnScreen : _isPanelOpen) &&
                Native.IsWindowVisible(host.Handle) && !Native.IsIconic(host.Handle);
        }

        private bool CanRecoverSurface(FloatingHostForm host)
        {
            if (!CanShowController(host)) return false;
            int cloaked;
            return Native.DwmGetWindowAttributeInt(host.Handle, Native.DWMWA_CLOAKED, out cloaked, 4) != 0 || cloaked == 0;
        }

        private void MarkControllerNeedsVisibilityRestore(FloatingHostForm host, bool needed, bool resetRetries = false)
        {
            if (host == _petWin)
            {
                _petNeedsVisibilityRestore = needed;
                if (!needed || resetRetries) _petVisRestoreRetries = 0;
            }
            else if (host == _panelWin)
            {
                _panelNeedsVisibilityRestore = needed;
                if (!needed || resetRetries) _panelVisRestoreRetries = 0;
            }
        }

        private bool SetControllerVisibleChecked(ICoreWebView2Controller ctrl, FloatingHostForm host, bool visible)
        {
            if (ctrl == null) return true;
            try
            {
                int hr = ctrl.put_IsVisible(visible);
                if (hr < 0)
                {
                    Log("WARN: WebView2 put_IsVisible(" + visible + ") failed hr=0x" + hr.ToString("X8", CultureInfo.InvariantCulture));
                    if (visible) MarkControllerNeedsVisibilityRestore(host, true);
                    return false;
                }
                if (visible) MarkControllerNeedsVisibilityRestore(host, false);
                return true;
            }
            catch (Exception ex)
            {
                Log("WARN: WebView2 put_IsVisible(" + visible + ") threw: " + ex.Message);
                if (visible) MarkControllerNeedsVisibilityRestore(host, true);
                return false;
            }
        }

        private void SyncPendingControllerVisibility()
        {
            if (IsQuitting || _hostPowerSuspended) return;
            if (_petNeedsVisibilityRestore && _petCtrl != null && CanShowController(_petWin))
            {
                if (_petVisRestoreRetries >= MAX_VIS_RESTORE_RETRIES)
                {
                    _petNeedsVisibilityRestore = false;
                    Log("WARN: Giving up periodic pet visibility restore after " + MAX_VIS_RESTORE_RETRIES + " failed attempts.");
                }
                else
                {
                    _petWin.ApplyGlassTransparency();
                    if (!SetControllerVisibleChecked(_petCtrl, _petWin, true))
                    {
                        _petVisRestoreRetries++;
                        if (_petVisRestoreRetries >= MAX_VIS_RESTORE_RETRIES)
                        {
                            _petNeedsVisibilityRestore = false;
                            Log("WARN: Pet visibility restore reached retry cap (" + MAX_VIS_RESTORE_RETRIES + ").");
                        }
                    }
                }
            }
            if (_panelNeedsVisibilityRestore && _panelCtrl != null && CanShowController(_panelWin))
            {
                if (_panelVisRestoreRetries >= MAX_VIS_RESTORE_RETRIES)
                {
                    _panelNeedsVisibilityRestore = false;
                    Log("WARN: Giving up periodic panel visibility restore after " + MAX_VIS_RESTORE_RETRIES + " failed attempts.");
                }
                else
                {
                    _panelWin.ApplyGlassTransparency();
                    if (!SetControllerVisibleChecked(_panelCtrl, _panelWin, true))
                    {
                        _panelVisRestoreRetries++;
                        if (_panelVisRestoreRetries >= MAX_VIS_RESTORE_RETRIES)
                        {
                            _panelNeedsVisibilityRestore = false;
                            Log("WARN: Panel visibility restore reached retry cap (" + MAX_VIS_RESTORE_RETRIES + ").");
                        }
                    }
                }
            }
        }

        private bool ReapplyTransparentSurface(ICoreWebView2Controller ctrl, FloatingHostForm host, bool cycleVisibility)
        {
            if (IsQuitting || host == null || !host.IsHandleCreated || host.IsDisposed || host.Disposing) return true;
            host.ApplyGlassTransparency();
            if (ctrl == null) return true;
            bool ok = true;
            try
            {
                var ctrl2 = ctrl as ICoreWebView2Controller2;
                if (ctrl2 != null)
                {
                    var transparent = new COREWEBVIEW2_COLOR { A = 0, R = 0, G = 0, B = 0 };
                    int hrBg = ctrl2.put_DefaultBackgroundColor(transparent);
                    if (hrBg < 0)
                    {
                        ok = false;
                        Log("WARN: WebView2 put_DefaultBackgroundColor failed hr=0x" + hrBg.ToString("X8", CultureInfo.InvariantCulture));
                    }
                }
            }
            catch (Exception ex)
            {
                ok = false;
                Log("WARN: WebView2 put_DefaultBackgroundColor threw: " + ex.Message);
            }
            if (cycleVisibility && CanRecoverSurface(host))
            {
                if (!SetControllerVisibleChecked(ctrl, host, false)) ok = false;
                // A COM call can pump messages, including a hide, lock or shutdown.
                if (CanShowController(host))
                {
                    if (!SetControllerVisibleChecked(ctrl, host, true)) ok = false;
                }
                else if (host == _petWin ? _isShowingOnScreen : _isPanelOpen)
                {
                    MarkControllerNeedsVisibilityRestore(host, true);
                }
            }
            if (!host.SyncWebViewBounds())
            {
                ok = false;
                Log("WARN: WebView2 SyncWebViewBounds failed during surface recovery.");
            }
            try { host.Invalidate(true); } catch { }
            return ok;
        }

        private bool ReapplyAllTransparentSurfaces(bool cycleVisibility)
        {
            bool petOk = ReapplyTransparentSurface(_petCtrl, _petWin, cycleVisibility);
            bool panelOk = ReapplyTransparentSurface(_panelCtrl, _panelWin, cycleVisibility);
            return petOk && panelOk;
        }

        private int RecoveryDelay()
        {
            return _surfaceRecovery.Delay(_watchdogClock.ElapsedMilliseconds,
                CanRecoverSurface(_petWin) || CanRecoverSurface(_panelWin), _nativeDragging || _dragArmed);
        }

        private bool IsSurfaceRestartEligible()
        {
            return !IsQuitting && _effectiveGpuAcceleration && _isPetVisible && !_isOrbMode;
        }

        private bool IsInSurfaceRestartCooldown()
        {
            long now = NowMs();
            int restartCount = 0;
            try
            {
                string rawCnt = Environment.GetEnvironmentVariable("HAKIMI_WIN_RESTART_COUNT");
                int parsedCnt;
                if (!string.IsNullOrEmpty(rawCnt) && int.TryParse(rawCnt.Trim(), out parsedCnt)) restartCount = parsedCnt;
            }
            catch { }
            return SurfaceRecovery.IsRestartCooldownActive(now, _lastSelfRestartMs, _appStartedAtMs, _watchdogClock.ElapsedMilliseconds, restartCount);
        }

        private bool CanExecuteSurfaceRestartNow()
        {
            // Never kill the native host while the panel is open (preserves unsaved drafts/edits),
            // while dragging, while the pet is hidden/cloaked, while covered, or during cooldown.
            return IsSurfaceRestartEligible() && !_isPanelOpen && !_nativeDragging && !_dragArmed &&
                !IsInSurfaceRestartCooldown() && CanRecoverSurface(_petWin) && !IsPetCoveredForRestart();
        }

        private bool IsPetCoveredForRestart()
        {
            // A topmost pet can remain visible above a covered IDE. Clip off-screen
            // side-docked margins to the monitor bounds so a fullscreen window covering
            // the visible portion still counts as covering the pet.
            IntPtr target = _petWin.Handle;
            RECT bounds;
            if (!TryGetVisibleBounds(target, out bounds)) return false;
            Rectangle mon = Screen.FromHandle(target).Bounds;
            var clip = new RECT { Left = mon.Left, Top = mon.Top, Right = mon.Right, Bottom = mon.Bottom };
            var covers = new List<RECT>();
            IntPtr foreground = Native.GetForegroundWindow();
            Native.EnumWindows(delegate(IntPtr h, IntPtr unused)
            {
                if (h == target) return false;
                if (!Native.IsWindowVisible(h) || Native.IsIconic(h)) return true;
                RECT r;
                int cloaked;
                if (TryGetVisibleBounds(h, out r) && HidesWhatIsBelow(h, foreground, r) &&
                    !(Native.DwmGetWindowAttributeInt(h, Native.DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0))
                    covers.Add(r);
                return true;
            }, IntPtr.Zero);
            return SurfaceRecovery.IsBoundsCovered(bounds, clip, covers);
        }

        private void ArmDwmRecoverTimer()
        {
            if (!_surfaceRecovery.Pending || IsQuitting || _refreshingSurfaces ||
                _dwmRecoverTimer == null || _dwmRecoverTimer.Enabled) return;
            int delay = RecoveryDelay();
            if (delay < 0) return;
            // Always leave WndProc / ProcessFailed before making WebView2 calls.
            _dwmRecoverTimer.Interval = Math.Max(1, delay);
            _dwmRecoverTimer.Start();
        }

        private void OnHostDwmCompositionChanged()
        {
            if (IsQuitting) return;
            // Atomically invalidate the 30s PID-reuse cache (aborts any in-flight scan publish).
            Interlocked.Exchange(ref _dwmPidCheckedAt, 0);
            _petVisRestoreRetries = 0;
            _panelVisRestoreRetries = 0;
            // A broadcast alone does not establish that the DWM process was replaced.
            _surfaceRecovery.Queue(_watchdogClock.ElapsedMilliseconds, 1400, null);
            ArmDwmRecoverTimer();
        }

        private void OnHostDisplayChanged()
        {
            if (IsQuitting) return;
            _cachedDpiScaleAt = 0;
            _lastIdleGeometryAt = 0;
            _panelBoundsValid = false;
            _petVisRestoreRetries = 0;
            _panelVisRestoreRetries = 0;
            _surfaceRecovery.Queue(_watchdogClock.ElapsedMilliseconds, 450, null);
            ArmDwmRecoverTimer();
        }

        private void OnDwmRecoverTimerTick()
        {
            if (IsQuitting || _dwmRecoverTimer == null || _refreshingSurfaces) return;
            _dwmRecoverTimer.Stop();
            if (RecoveryDelay() == 0)
            {
                bool cycle = _surfaceRecovery.BeginRefresh();
                bool comOk = true;
                _refreshingSurfaces = true;
                try { comOk = ReapplyAllTransparentSurfaces(cycle); }
                finally { _refreshingSurfaces = false; }
                // Re-check after COM in case another notification extended the deadline.
                if (cycle && RecoveryDelay() == 0)
                {
                    string restartReason;
                    _surfaceRecovery.EvaluateCycleCompletion(
                        comOk,
                        _watchdogClock.ElapsedMilliseconds,
                        IsSurfaceRestartEligible(),
                        CanExecuteSurfaceRestartNow(),
                        out restartReason
                    );
                    if (restartReason != null)
                    {
                        ScheduleCleanSelfRestart(restartReason, false, true);
                    }
                }
            }
            ArmDwmRecoverTimer();
        }

        private void FlushDeferredPetRestartIfVisible()
        {
            if (IsQuitting || _surfaceRecovery.DeferredRestartReason == null) return;
            string reason = _surfaceRecovery.FlushDeferredRestart(IsSurfaceRestartEligible(), CanExecuteSurfaceRestartNow());
            if (reason != null)
            {
                ScheduleCleanSelfRestart(reason, false, true);
            }
        }

        private void SetHostPowerSuspended(bool suspended, string reason)
        {
            if (_internalDisposing || suspended == _hostPowerSuspended) return;
            _hostPowerSuspended = suspended;
            Log("Host power/session state -> suspended=" + suspended + " (" + reason + ")");
            if (suspended)
            {
                try { _fastTimer.Stop(); } catch { }
                if (_dwmRecoverTimer != null) _dwmRecoverTimer.Stop();
                NotifyPetHostSuspended(true);
                if (_petCtrl != null) { try { _petCtrl.put_IsVisible(false); } catch { } }
                if (_panelCtrl != null) { try { _panelCtrl.put_IsVisible(false); } catch { } }
                _agyCoverForeground = IntPtr.Zero;
                _agyCoverCheckedAt = 0;
                SyncAgyCoverage(); // locked or going to sleep: nobody can see Antigravity either
            }
            else
            {
                _petVisRestoreRetries = 0;
                _panelVisRestoreRetries = 0;
                bool resumeOk = ReapplyAllTransparentSurfaces(false);
                bool canShowPet = CanShowController(_petWin);
                bool canShowPanel = CanShowController(_panelWin);
                if (_petCtrl != null && !SetControllerVisibleChecked(_petCtrl, _petWin, canShowPet)) resumeOk = false;
                if (_isShowingOnScreen && !canShowPet) MarkControllerNeedsVisibilityRestore(_petWin, true, true);
                if (_panelCtrl != null && !SetControllerVisibleChecked(_panelCtrl, _panelWin, canShowPanel)) resumeOk = false;
                if (_isPanelOpen && !canShowPanel) MarkControllerNeedsVisibilityRestore(_panelWin, true, true);
                if (!resumeOk)
                {
                    _surfaceRecovery.Queue(_watchdogClock.ElapsedMilliseconds, 450, null);
                }
                FlushDeferredPetRestartIfVisible();
                ArmDwmRecoverTimer();
                NotifyPetHostSuspended(!_isShowingOnScreen || _isOrbMode);
                if (_isShowingOnScreen || _isPanelOpen) UpdateFastTimerPace(true);
                _agyCoverForeground = IntPtr.Zero;
                _agyCoverCheckedAt = 0;
                SyncAgyCoverage();
            }
        }

        private void HandleGpuProcessTdrRecovery(string source)
        {
            // WebView2 restarts its GPU automatically. Reloading the documents here
            // would reset panel edits and race the controller visibility cycle.
            _petVisRestoreRetries = 0;
            _panelVisRestoreRetries = 0;
            if (_surfaceRecovery.QueueGpuExit(_watchdogClock.ElapsedMilliseconds, source))
                ArmDwmRecoverTimer();
        }

        private void OnPetProcessFailed(ICoreWebView2 sender, int kind)
        {
            if (IsQuitting) return;
            Log("WARN: Pet WebView2 ProcessFailed kind=" + kind);
            long now = NowMs();
            if (kind == 0)
            {
                ScheduleCleanSelfRestart("WebView2 BrowserProcessExited");
                return;
            }
            if (kind == 6)
            {
                HandleGpuProcessTdrRecovery("Pet WebView2");
                return;
            }
            if ((kind == 1 || kind == 2 || kind == 3) && now - _lastProcessReloadMs >= 10000)
            {
                _lastProcessReloadMs = now;
                _lastSentJsSuspended = false;
                try
                {
                    if (sender != null) sender.Reload();
                    else if (_petWv != null) _petWv.Reload();
                }
                catch { }
            }
        }

        private void OnPanelProcessFailed(ICoreWebView2 sender, int kind)
        {
            if (IsQuitting) return;
            Log("WARN: Panel WebView2 ProcessFailed kind=" + kind);
            if (kind == 0)
            {
                ScheduleCleanSelfRestart("Panel WebView2 BrowserProcessExited");
                return;
            }
            if (kind == 6)
            {
                HandleGpuProcessTdrRecovery("Panel WebView2");
                return;
            }
            if (kind == 1 || kind == 2 || kind == 3)
            {
                try
                {
                    if (sender != null) sender.Reload();
                    else if (_panelWv != null) _panelWv.Reload();
                }
                catch { }
            }
        }

        private long MeasureWebView2SubtreePrivateBytes()
        {
            var childrenByParent = new Dictionary<uint, List<uint>>();
            var exeNameByPid = new Dictionary<uint, string>();
            IntPtr snap = Native.CreateToolhelp32Snapshot(Native.TH32CS_SNAPPROCESS, 0);
            if (snap == IntPtr.Zero || snap == Native.INVALID_HANDLE_VALUE) return 0;
            try
            {
                var pe = new PROCESSENTRY32();
                pe.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                if (Native.Process32First(snap, ref pe))
                {
                    do
                    {
                        List<uint> list;
                        if (!childrenByParent.TryGetValue(pe.th32ParentProcessID, out list))
                        {
                            list = new List<uint>();
                            childrenByParent[pe.th32ParentProcessID] = list;
                        }
                        list.Add(pe.th32ProcessID);
                        exeNameByPid[pe.th32ProcessID] = pe.szExeFile ?? "";
                    }
                    while (Native.Process32Next(snap, ref pe));
                }
            }
            finally
            {
                try { Native.CloseHandle(snap); } catch { }
            }

            var visited = new HashSet<uint>();
            var queue = new Queue<uint>();
            queue.Enqueue(_myPid);
            visited.Add(_myPid);
            long totalBytes = 0;

            while (queue.Count > 0)
            {
                uint cur = queue.Dequeue();
                List<uint> kids;
                if (!childrenByParent.TryGetValue(cur, out kids)) continue;
                for (int i = 0; i < kids.Count; i++)
                {
                    uint kid = kids[i];
                    if (!visited.Add(kid)) continue;
                    queue.Enqueue(kid);
                    string nm;
                    if (exeNameByPid.TryGetValue(kid, out nm) && nm.IndexOf("msedgewebview2", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        try
                        {
                            using (var proc = Process.GetProcessById((int)kid))
                            {
                                totalBytes += proc.PrivateMemorySize64;
                            }
                        }
                        catch { }
                    }
                }
            }
            return totalBytes;
        }

        private int ComputeAdaptiveWv2MaxMb(bool gpuAccel)
        {
            double scale = 1.0;
            long maxPixels = 0;
            try
            {
                if (_petWin != null && _petWin.IsHandleCreated)
                {
                    scale = Math.Max(scale, Native.GetDpiScale(_petWin.Handle));
                }
                foreach (Screen sc in Screen.AllScreens)
                {
                    long px = (long)sc.Bounds.Width * sc.Bounds.Height;
                    if (px > maxPixels) maxPixels = px;
                }
            }
            catch { }
            double factor = Math.Max(1.0, Math.Min(1.75, scale));
            if (maxPixels >= 3840L * 2160L) factor = Math.Max(factor, 1.55);
            else if (maxPixels >= 2560L * 1440L) factor = Math.Max(factor, 1.25);
            int baseMb = gpuAccel ? 900 : 720;
            return (int)Math.Round(baseMb * factor);
        }

        private void CheckWebViewMemoryWatchdog()
        {
            if (_internalDisposing || _memCheckInFlight || _hostPowerSuspended) return;
            long now = NowMs();
            if (now - _appStartedAtMs < 180000) return;
            if (now - _lastMemCheckMs < 60000) return;
            _lastMemCheckMs = now;
            _memCheckInFlight = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    long totalBytes = 0;
                    try { totalBytes = MeasureWebView2SubtreePrivateBytes(); } catch { }

                    long totalMb = totalBytes / (1024L * 1024L);
                    if (totalMb >= _wv2MaxPrivateMb)
                    {
                        _memHighStrikes += 1;
                        long hardLeakMb = (long)Math.Round(_wv2MaxPrivateMb * 1.5);
                        Log("WARN: WebView2 subtree private memory=" + totalMb + " MB (limit=" + _wv2MaxPrivateMb + " MB, strike=" + _memHighStrikes + "/3)");
                        if (_memHighStrikes >= 3 || totalMb >= hardLeakMb)
                        {
                            try
                            {
                                if (_petWin != null && _petWin.IsHandleCreated && !_petWin.IsDisposed)
                                {
                                    _petWin.BeginInvoke((MethodInvoker)delegate
                                    {
                                        if (_internalDisposing) return;
                                        bool userInteracting = _nativeDragging || _dragArmed || _isPanelOpen || _wandActive || _wasInsideWin;
                                        if (userInteracting && totalMb < hardLeakMb)
                                        {
                                            _memHighStrikes = 2;
                                            Log("Deferring WebView2 memory self-restart while user is actively interacting (" + totalMb + " MB).");
                                            return;
                                        }
                                        ScheduleCleanSelfRestart("WebView2 memory watchdog (" + totalMb + " MB)");
                                    });
                                }
                            }
                            catch { }
                        }
                    }
                    else
                    {
                        _memHighStrikes = 0;
                    }
                }
                finally
                {
                    _memCheckInFlight = false;
                }
            });
        }

        private void ScheduleCleanSelfRestart(string reason)
        {
            ScheduleCleanSelfRestart(reason, false);
        }

        private bool TryConsumeRestartPetPlacement(int logW, int logH, ref double scale, ref Rectangle targetWa, ref int physW, ref int physH, out int x, out int y)
        {
            x = 0;
            y = 0;
            string rawX = Environment.GetEnvironmentVariable("HAKIMI_RESTART_PET_X");
            string rawY = Environment.GetEnvironmentVariable("HAKIMI_RESTART_PET_Y");
            string rawW = Environment.GetEnvironmentVariable("HAKIMI_RESTART_PET_W");
            string rawH = Environment.GetEnvironmentVariable("HAKIMI_RESTART_PET_H");
            string rawDock = Environment.GetEnvironmentVariable("HAKIMI_RESTART_SIDE_DOCK");
            Environment.SetEnvironmentVariable("HAKIMI_RESTART_PET_X", null);
            Environment.SetEnvironmentVariable("HAKIMI_RESTART_PET_Y", null);
            Environment.SetEnvironmentVariable("HAKIMI_RESTART_PET_W", null);
            Environment.SetEnvironmentVariable("HAKIMI_RESTART_PET_H", null);
            Environment.SetEnvironmentVariable("HAKIMI_RESTART_SIDE_DOCK", null);
            int px, py;
            if (string.IsNullOrEmpty(rawX) || string.IsNullOrEmpty(rawY) ||
                !int.TryParse(rawX.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out px) ||
                !int.TryParse(rawY.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out py))
            {
                return false;
            }
            int origW = 0, origH = 0;
            if (!string.IsNullOrEmpty(rawW)) int.TryParse(rawW.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out origW);
            if (!string.IsNullOrEmpty(rawH)) int.TryParse(rawH.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out origH);
            int fallbackW = physW;
            int fallbackH = physH;
            if (origW <= 0 || origH <= 0)
            {
                double originScale = Native.GetDpiScaleForPoint(new POINT { X = px, Y = py }, scale);
                fallbackW = ScalePx(logW, originScale);
                fallbackH = ScalePx(logH, originScale);
            }
            POINT centerPt = SurfaceRecovery.ComputeRestartTargetPoint(px, py, origW, origH, fallbackW, fallbackH);
            double destScale = Native.GetDpiScaleForPoint(centerPt, scale);
            scale = destScale;
            physW = ScalePx(logW, destScale);
            physH = ScalePx(logH, destScale);
            Rectangle wa = Screen.FromPoint(new Point(centerPt.X, centerPt.Y)).WorkingArea;
            targetWa = wa;
            var waRect = new RECT { Left = wa.Left, Top = wa.Top, Right = wa.Right, Bottom = wa.Bottom };
            SurfaceRecovery.ClampRestartPlacement(px, py, physW, physH, waRect, destScale, out x, out y);
            if (string.Equals(rawDock, "left", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(rawDock, "right", StringComparison.OrdinalIgnoreCase))
            {
                _sideDockEdge = rawDock.ToLowerInvariant();
                _sideDockSurface = _boundToAgy ? "ide" : "desktop";
                _pendingReplaySideDockAfterRestart = true;
            }
            return true;
        }

        private string FormatTrayHiddenHwndsForRestart()
        {
            PruneTrayHiddenAgyHwnds();
            if (_trayHiddenAgyHwnds.Count == 0) return "";
            var parts = new List<string>(_trayHiddenAgyHwnds.Count);
            for (int i = 0; i < _trayHiddenAgyHwnds.Count; i++)
            {
                long raw = _trayHiddenAgyHwnds[i].ToInt64();
                if (raw != 0) parts.Add(raw.ToString(CultureInfo.InvariantCulture));
            }
            return string.Join(",", parts.ToArray());
        }

        private void RestoreRestartTransferredTrayHiddenHwnds()
        {
            string raw = Environment.GetEnvironmentVariable("HAKIMI_TRAY_HIDDEN_HWNDS");
            Environment.SetEnvironmentVariable("HAKIMI_TRAY_HIDDEN_HWNDS", null);
            if (string.IsNullOrEmpty(raw)) return;
            var pids = GetAntigravityPids();
            if (pids.Count == 0) return;
            string[] tokens = raw.Split(',');
            for (int i = 0; i < tokens.Length; i++)
            {
                long val;
                if (!long.TryParse(tokens[i].Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out val) || val == 0) continue;
                IntPtr h = new IntPtr(val);
                if (!Native.IsWindow(h) || Native.IsWindowVisible(h)) continue;
                uint pid;
                Native.GetWindowThreadProcessId(h, out pid);
                if (!pids.Contains(pid)) continue;
                if (!string.Equals(GetWindowClassSafe(h), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase)) continue;
                if (!_trayHiddenAgyHwnds.Contains(h)) _trayHiddenAgyHwnds.Add(h);
            }
        }

        private void ScheduleCleanSelfRestart(string reason, bool userInitiated, bool surfaceRecovery = false)
        {
            if (IsQuitting || HasRecentIntentionalShutdownMarker()) return;
            long now = NowMs();
            if (!userInitiated && now - _lastSelfRestartMs < 60000) return;

            int restartCount = 0;
            if (!userInitiated)
            {
                try
                {
                    string rawCnt = Environment.GetEnvironmentVariable("HAKIMI_WIN_RESTART_COUNT");
                    int parsedCnt;
                    if (!string.IsNullOrEmpty(rawCnt) && int.TryParse(rawCnt.Trim(), out parsedCnt)) restartCount = parsedCnt;
                }
                catch { }
                // Reset rapid-crash restart counter after 10+ minutes of healthy uptime so 24/7 operation never permanently stalls
                if (now - _appStartedAtMs >= 600000)
                {
                    restartCount = 0;
                }
                if (restartCount >= 5)
                {
                    Log("WARN: Skipping self-restart (" + reason + ") because restart cap (5) reached.");
                    return;
                }
                // The in-process timestamp resets when the replacement host starts.
                // Leave the restart path available for a fatal BrowserProcessExited.
                if (surfaceRecovery && restartCount > 0 && _watchdogClock.ElapsedMilliseconds < 60000)
                {
                    Log("Skipping surface restart during replacement host cooldown (" + reason + ").");
                    return;
                }
            }

            _lastSelfRestartMs = now;
            try
            {
                string exePath = Process.GetCurrentProcess().MainModule.FileName;
                string cleanBaseDir = (_baseDir ?? "").TrimEnd('\\', '/');
                string args = "--port " + _port.ToString(CultureInfo.InvariantCulture) + " --base-dir \"" + cleanBaseDir + "\" --restart-wait";
                if (_companionPid > 0) args += " --companion-pid " + _companionPid.ToString(CultureInfo.InvariantCulture);
                var psi = new ProcessStartInfo(exePath, args);
                psi.UseShellExecute = false;
                psi.WorkingDirectory = cleanBaseDir;
                psi.CreateNoWindow = true;
                psi.EnvironmentVariables["HAKIMI_WIN_RESTART_COUNT"] = userInitiated ? "0" : (restartCount + 1).ToString(CultureInfo.InvariantCulture);
                psi.EnvironmentVariables["HAKIMI_GPU_ACCEL"] = _gpuAcceleration ? "1" : "0";
                psi.EnvironmentVariables["HAKIMI_REOPEN_SETTINGS"] = (userInitiated && _isPanelOpen) ? "1" : "0";
                psi.EnvironmentVariables["HAKIMI_REOPEN_PANEL"] = (surfaceRecovery && CanShowController(_panelWin)) ? "1" : "0";
                RECT curPetRect;
                if (_petWin != null && _petWin.IsHandleCreated && !_petWin.IsDisposed && !_isOrbMode && Native.GetWindowRect(_petWin.Handle, out curPetRect))
                {
                    psi.EnvironmentVariables["HAKIMI_RESTART_PET_X"] = curPetRect.Left.ToString(CultureInfo.InvariantCulture);
                    psi.EnvironmentVariables["HAKIMI_RESTART_PET_Y"] = curPetRect.Top.ToString(CultureInfo.InvariantCulture);
                    psi.EnvironmentVariables["HAKIMI_RESTART_PET_W"] = curPetRect.Width.ToString(CultureInfo.InvariantCulture);
                    psi.EnvironmentVariables["HAKIMI_RESTART_PET_H"] = curPetRect.Height.ToString(CultureInfo.InvariantCulture);
                }
                else
                {
                    psi.EnvironmentVariables["HAKIMI_RESTART_PET_X"] = _savedFullX.ToString(CultureInfo.InvariantCulture);
                    psi.EnvironmentVariables["HAKIMI_RESTART_PET_Y"] = _savedFullY.ToString(CultureInfo.InvariantCulture);
                    if (_petWin != null && !_petWin.IsDisposed && _petWin.Width > 0 && _petWin.Height > 0)
                    {
                        psi.EnvironmentVariables["HAKIMI_RESTART_PET_W"] = _petWin.Width.ToString(CultureInfo.InvariantCulture);
                        psi.EnvironmentVariables["HAKIMI_RESTART_PET_H"] = _petWin.Height.ToString(CultureInfo.InvariantCulture);
                    }
                }
                psi.EnvironmentVariables["HAKIMI_RESTART_SIDE_DOCK"] = _sideDockEdge ?? "";
                string trayHidden = FormatTrayHiddenHwndsForRestart();
                if (!string.IsNullOrEmpty(trayHidden))
                {
                    psi.EnvironmentVariables["HAKIMI_TRAY_HIDDEN_HWNDS"] = trayHidden;
                }
                if (psi.EnvironmentVariables.ContainsKey("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"))
                {
                    psi.EnvironmentVariables["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = StripWebView2GpuDisableFlags(psi.EnvironmentVariables["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"]);
                }
                using (var replacement = Process.Start(psi))
                {
                    if (replacement == null) throw new InvalidOperationException("No replacement process was started.");
                }
                Log("Self-restarting floating-pet-win.exe cleanly (" + reason + ", restart #" + (userInitiated ? 0 : (restartCount + 1)) + ")");
                Environment.ExitCode = 11;
                _internalDisposing = true;
                ExitThread();
            }
            catch (Exception ex)
            {
                Log("WARN: Clean self-restart failed: " + ex.Message);
            }
        }

        private void EvalPetJs(string code)
        {
            if (_petWv == null) return;
            try { _petWv.ExecuteScript(code, _noopExecHandler); } catch { }
        }

        private void SetWinIgnoresMouse(bool ignore)
        {
            if (ignore == _lastIgnoresMouse) return;
            _lastIgnoresMouse = ignore;
            if (!_petWin.IsHandleCreated) return;
            try
            {
                long ex = Native.GetWindowLongPtr(_petWin.Handle, Native.GWL_EXSTYLE).ToInt64();
                ex |= Native.WS_EX_LAYERED | Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST | Native.WS_EX_NOACTIVATE;
                if (ignore) ex |= Native.WS_EX_TRANSPARENT;
                else ex &= ~Native.WS_EX_TRANSPARENT;
                Native.SetWindowLongPtr(_petWin.Handle, Native.GWL_EXSTYLE, new IntPtr(ex));
            }
            catch { }
        }

        private void SetPanelIgnoresMouse(bool ignore)
        {
            if (ignore == _lastPanelIgnoresMouse) return;
            _lastPanelIgnoresMouse = ignore;
            if (!_panelWin.IsHandleCreated) return;
            try
            {
                long ex = Native.GetWindowLongPtr(_panelWin.Handle, Native.GWL_EXSTYLE).ToInt64();
                ex |= Native.WS_EX_LAYERED | Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST;
                if (ignore) ex |= Native.WS_EX_TRANSPARENT;
                else ex &= ~Native.WS_EX_TRANSPARENT;
                Native.SetWindowLongPtr(_panelWin.Handle, Native.GWL_EXSTYLE, new IntPtr(ex));
            }
            catch { }
        }

        private void SyncPanelHitTestAtPoint(POINT m, double scale)
        {
            if (!_isPanelOpen || !_panelWin.IsHandleCreated) return;
            if (!_lastPanelIgnoresMouse && IsLeftButtonDown()) return;
            if (!_panelBoundsValid)
            {
                if (!Native.GetWindowRect(_panelWin.Handle, out _panelBounds)) return;
                _panelBoundsValid = true;
            }
            RECT pf = _panelBounds;
            int padX = ScalePx(PANEL_PAD_X, scale);
            int padT = ScalePx(PANEL_PAD_T, scale);
            int padB = ScalePx(PANEL_PAD_B, scale);
            bool inPanelWin = m.X >= pf.Left && m.X < pf.Right && m.Y >= pf.Top && m.Y < pf.Bottom;
            bool inPanelCard =
                m.X >= pf.Left + padX - 1 &&
                m.X <= pf.Right - padX + 1 &&
                m.Y >= pf.Top + padT - 1 &&
                m.Y <= pf.Bottom - padB + 1;
            SetPanelIgnoresMouse(inPanelWin && !inPanelCard);
        }

        private void SetPetWindowPhysicalRect(int x, int y, int w, int h)
        {
            if (!_petWin.IsHandleCreated) return;
            Native.SetWindowPos(_petWin.Handle, Native.HWND_TOPMOST, x, y, w, h, Native.SWP_NOACTIVATE);
        }

        private void MovePetWindowOrigin(int x, int y)
        {
            if (!_petWin.IsHandleCreated) return;
            Native.SetWindowPos(_petWin.Handle, IntPtr.Zero, x, y, 0, 0, Native.SWP_NOSIZE | Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
            // OnLocationChanged already notifies WebView2 for this move.
        }

        private void SetPanelWindowPhysicalRect(int x, int y, int w, int h)
        {
            if (!_panelWin.IsHandleCreated) return;
            Native.SetWindowPos(_panelWin.Handle, Native.HWND_TOPMOST, x, y, w, h, Native.SWP_NOACTIVATE);
        }

        private void ShowPetWindowNoActivate()
        {
            if (IsQuitting || !_petWin.IsHandleCreated || _petWin.IsDisposed || _petWin.Disposing) return;
            _petWin.ApplyGlassTransparency();
            Native.ShowWindow(_petWin.Handle, Native.SW_SHOWNOACTIVATE);
            Native.SetWindowPos(_petWin.Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE | Native.SWP_SHOWWINDOW);
            _isShowingOnScreen = true;
            _petVisRestoreRetries = 0;
            if (_petCtrl != null && CanShowController(_petWin)) SetControllerVisibleChecked(_petCtrl, _petWin, true);
            else if (!_hostPowerSuspended) MarkControllerNeedsVisibilityRestore(_petWin, true, true);
            FlushDeferredPetRestartIfVisible();
            ArmDwmRecoverTimer();
            _lastIdleGeometryAt = 0;
            NotifyPetHostSuspended(_hostPowerSuspended || _isOrbMode);
            UpdateFastTimerPace(true);
        }

        private void TrimWorkingSetAsync()
        {
            long now = NowMs();
            if (now - _lastWsTrimMs < 30000) return;
            _lastWsTrimMs = now;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    Native.SetProcessWorkingSetSize(Native.GetCurrentProcess(), new IntPtr(-1), new IntPtr(-1));
                }
                catch { }
            });
        }

        private void HidePetWindow()
        {
            if (!_petWin.IsHandleCreated) return;
            NotifyPetHostSuspended(true);
            if (_petCtrl != null) { try { _petCtrl.put_IsVisible(false); } catch { } }
            Native.ShowWindow(_petWin.Handle, Native.SW_HIDE);
            _isShowingOnScreen = false;
            if (!_isPanelOpen && _fastTimer != null)
            {
                try { _fastTimer.Stop(); } catch { }
            }
            _petNeedsVisibilityRestore = false;
            TrimWorkingSetAsync();
        }

        private void ShowPanelWindow()
        {
            if (IsQuitting || !_panelWin.IsHandleCreated || _panelWin.IsDisposed || _panelWin.Disposing) return;
            _panelWin.ApplyGlassTransparency();
            _panelBoundsValid = false;
            SetPanelIgnoresMouse(false);
            PositionPanelNearPet();
            Native.ShowWindow(_panelWin.Handle, Native.SW_SHOW);
            Native.SetWindowPos(_panelWin.Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_SHOWWINDOW);
            if (!CanShowController(_panelWin))
            {
                if (!_hostPowerSuspended && _isPanelOpen) MarkControllerNeedsVisibilityRestore(_panelWin, true, true);
                return;
            }
            _panelVisRestoreRetries = 0;
            if (_panelCtrl != null) SetControllerVisibleChecked(_panelCtrl, _panelWin, true);
            ArmDwmRecoverTimer();
            Native.SetForegroundWindow(_panelWin.Handle);
            if (_panelCtrl != null) { try { _panelCtrl.MoveFocus(0); } catch { } }
            if (!_hostPowerSuspended) UpdateFastTimerPace(true);
        }

        private void HidePanelWindow()
        {
            if (!_panelWin.IsHandleCreated) return;
            _panelNeedsVisibilityRestore = false;
            SetPanelIgnoresMouse(false);
            if (_panelCtrl != null) { try { _panelCtrl.put_IsVisible(false); } catch { } }
            Native.ShowWindow(_panelWin.Handle, Native.SW_HIDE);
            if (!_isShowingOnScreen && _fastTimer != null)
            {
                try { _fastTimer.Stop(); } catch { }
            }
            FlushDeferredPetRestartIfVisible();
        }

        private void OnPetDpiChanged()
        {
            _cachedDpiScaleAt = 0;
            try
            {
                RECT r;
                if (!Native.GetWindowRect(_petWin.Handle, out r)) return;
                double scale = Native.GetDpiScale(_petWin.Handle);
                int logW, logH;
                GetCurrentPetLogicalDims(out logW, out logH);
                int newW = ScalePx(logW, scale);
                int newH = ScalePx(logH, scale);
                if (_nativeDragging)
                {
                    POINT curM;
                    if (Native.GetCursorPos(out curM))
                    {
                        int newLeft = (int)Math.Round(curM.X - _dragGrabFracX * newW);
                        int newTop = (int)Math.Round(curM.Y - _dragGrabFracY * newH);
                        SetPetWindowPhysicalRect(newLeft, newTop, newW, newH);
                        _dragWinStartX = newLeft;
                        _dragWinStartY = newTop;
                        _dragMouseStartX = curM.X;
                        _dragMouseStartY = curM.Y;
                        if (_isPanelOpen) PositionPanelNearPet();
                        return;
                    }
                }
                SetPetWindowPhysicalRect(r.Left, r.Top, newW, newH);
                if (_isPanelOpen) PositionPanelNearPet();
            }
            catch { }
        }

        private void DecodeAlphaMaskHex(int w, int h, string hex)
        {
            int total = w * h;
            if (total <= 0 || string.IsNullOrEmpty(hex)) return;
            var arr = new byte[total];
            int len = hex.Length;
            for (int i = 0; i < len; i++)
            {
                char c = hex[i];
                int nib = 0;
                if (c >= '0' && c <= '9') nib = c - '0';
                else if (c >= 'a' && c <= 'f') nib = 10 + (c - 'a');
                else if (c >= 'A' && c <= 'F') nib = 10 + (c - 'A');
                int idxBase = i * 4;
                for (int b = 0; b < 4; b++)
                {
                    if (idxBase + b < total) arr[idxBase + b] = (byte)((nib >> b) & 1);
                }
            }
            _alphaMaskW = w;
            _alphaMaskH = h;
            _alphaMaskBits = arr;
        }

        private bool CheckSyncAlphaMask(double relTopX, double relTopY, double winW, double winH)
        {
            double catW = Math.Round(_savedSizeH * ASPECT);
            double catX0 = (winW - catW) / 2.0;
            double catY0 = 50.0;
            double nx = (relTopX - catX0) / catW;
            double ny = (relTopY - catY0) / _savedSizeH;
            if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return false;
            if (_alphaMaskBits != null && _alphaMaskW > 0 && _alphaMaskH > 0)
            {
                double fx = nx * _alphaMaskW - 0.5;
                double fy = ny * _alphaMaskH - 0.5;
                int x0 = Math.Max(0, Math.Min(_alphaMaskW - 1, (int)Math.Floor(fx)));
                int y0 = Math.Max(0, Math.Min(_alphaMaskH - 1, (int)Math.Floor(fy)));
                int x1 = Math.Min(_alphaMaskW - 1, x0 + 1);
                int y1 = Math.Min(_alphaMaskH - 1, y0 + 1);
                for (int py = y0; py <= y1; py++)
                {
                    for (int px = x0; px <= x1; px++)
                    {
                        if (_alphaMaskBits[py * _alphaMaskW + px] != 0) return true;
                    }
                }
                return false;
            }
            return nx >= 0.35 && nx <= 0.65 && ny >= 0.22 && ny <= 0.96;
        }

        private void OnProbeHitResult(int hr, string resultJson)
        {
            _probeHitPending = false;
            if (hr != 0 || string.IsNullOrEmpty(resultJson)) return;
            if (!_isShowingOnScreen || _nativeDragging || _dragArmed || _isOrbMode || _wandActive) return;
            if (!_wasInsideWin) return;
            if (!_lastIgnoresMouse && IsLeftButtonDown()) return;
            string trimmed = resultJson.Trim();
            if (trimmed == "1") SetWinIgnoresMouse(false);
            else if (trimmed == "0" || trimmed == "2") SetWinIgnoresMouse(true);
        }

        private bool ComputeWindowsComposerSnapZone(out RECT zone)
        {
            zone = new RECT();
            try
            {
                if (!_cdpConnected || !_compRectValid || NowMs() < _composerSnapCooldownUntil) return false;
                IntPtr agyHwnd;
                RECT agyR;
                HashSet<uint> agyPids;
                if (!FindAntigravityMainWindow(out agyHwnd, out agyR, out agyPids)) return false;
                if (agyHwnd == IntPtr.Zero || agyR.Width < 200 || agyR.Height < 200) return false;
                zone.Left = agyR.Left + (int)Math.Round(agyR.Width * _compRelLeft);
                zone.Top = agyR.Top + (int)Math.Round(agyR.Height * _compRelTop);
                zone.Right = agyR.Left + (int)Math.Round(agyR.Width * _compRelRight);
                zone.Bottom = agyR.Top + (int)Math.Round(agyR.Height * _compRelBottom);
                return zone.Width >= 80 && zone.Height >= 20;
            }
            catch { return false; }
        }

        // Computes IDE-bound window-origin bounds compensated for the transparent stage margins
        // around the centered pet sprite (MIN_STAGE_W / catY0=50 / EXTRA_H=104), so the visible
        // sprite sits flush against the Antigravity window edges while staying below the top bar.
        private static void GetIdePetBounds(RECT agyRect, RECT workArea, int winW, int winH, double scale, out int minX, out int maxX, out int minY, out int maxY)
        {
            int insetX = (int)Math.Round(winW * 0.27);
            int topAllow = ScalePx(6, scale);
            int bottomAllow = ScalePx(36, scale);
            minX = Math.Max(workArea.Left - insetX, agyRect.Left - insetX);
            maxX = Math.Min(workArea.Right - winW + insetX, agyRect.Right - winW + insetX);
            if (maxX < minX) maxX = minX;
            minY = Math.Max(workArea.Top - topAllow, agyRect.Top - topAllow);
            maxY = Math.Min(workArea.Bottom - winH + bottomAllow, agyRect.Bottom - winH + bottomAllow);
            if (maxY < minY) maxY = minY;
        }

        private static void GetDesktopPetBounds(RECT workArea, int winW, int winH, double scale, out int minX, out int maxX, out int minY, out int maxY)
        {
            int insetX = (int)Math.Round(winW * 0.27);
            int topAllow = ScalePx(6, scale);
            int bottomAllow = ScalePx(36, scale);
            minX = workArea.Left - insetX;
            maxX = workArea.Right - winW + insetX;
            if (maxX < minX) maxX = minX;
            minY = workArea.Top - topAllow;
            maxY = workArea.Bottom - winH + bottomAllow;
            if (maxY < minY) maxY = minY;
        }

        private static Screen FindScreenForWorkArea(RECT wa)
        {
            try
            {
                Screen[] screens = Screen.AllScreens;
                if (screens != null)
                {
                    for (int i = 0; i < screens.Length; i++)
                    {
                        Rectangle b = screens[i].WorkingArea;
                        if (b.Left == wa.Left && b.Top == wa.Top && b.Right == wa.Right && b.Bottom == wa.Bottom)
                        {
                            return screens[i];
                        }
                    }
                }
                return Screen.FromPoint(new Point((wa.Left + wa.Right) / 2, (wa.Top + wa.Bottom) / 2));
            }
            catch { return Screen.PrimaryScreen; }
        }

        private static bool HasAdjacentMonitorOnSide(RECT curWa, string side, int refY)
        {
            try
            {
                Screen[] screens = Screen.AllScreens;
                if (screens == null || screens.Length <= 1) return false;
                Screen curSc = FindScreenForWorkArea(curWa);
                Rectangle curPhys = curSc != null ? curSc.Bounds : new Rectangle(curWa.Left, curWa.Top, curWa.Width, curWa.Height);
                for (int i = 0; i < screens.Length; i++)
                {
                    Rectangle otherPhys = screens[i].Bounds;
                    if (otherPhys.Equals(curPhys)) continue;
                    if (refY < otherPhys.Top - 80 || refY > otherPhys.Bottom + 80) continue;
                    if (side == "left" && Math.Abs(otherPhys.Right - curPhys.Left) <= 8) return true;
                    if (side == "right" && Math.Abs(otherPhys.Left - curPhys.Right) <= 8) return true;
                }
            }
            catch { }
            return false;
        }

        private static RECT GetOutermostWorkAreaForSide(RECT curWa, string side, int refY)
        {
            try
            {
                Screen[] screens = Screen.AllScreens;
                if (screens == null || screens.Length <= 1) return curWa;
                Screen best = FindScreenForWorkArea(curWa);
                if (best == null) return curWa;
                for (int step = 0; step < screens.Length; step++)
                {
                    Rectangle curPhys = best.Bounds;
                    Screen next = null;
                    for (int i = 0; i < screens.Length; i++)
                    {
                        Rectangle otherPhys = screens[i].Bounds;
                        if (otherPhys.Equals(curPhys)) continue;
                        if (refY < otherPhys.Top - 80 || refY > otherPhys.Bottom + 80) continue;
                        if (side == "left" && Math.Abs(otherPhys.Right - curPhys.Left) <= 8) { next = screens[i]; break; }
                        if (side == "right" && Math.Abs(otherPhys.Left - curPhys.Right) <= 8) { next = screens[i]; break; }
                    }
                    if (next == null) break;
                    best = next;
                }
                Rectangle bw = best.WorkingArea;
                return new RECT { Left = bw.Left, Top = bw.Top, Right = bw.Right, Bottom = bw.Bottom };
            }
            catch { return curWa; }
        }

        private static int GetSideDockTargetX(string edge, bool peeking, int minX, int maxX, int winW, int winH, double scale)
        {
            // Koala pole-hug v5-hug64 side_peek.webp: vertical bezel contact line (hands + clamped boots) sits at exact 28.0% of the 600px sprite.
            // Compensate for #canvas-box horizontal padding catX0 = (winW - catW) / 2 so Hakimi hugs flush at EVERY pet size (180..340px) and DPI scale.
            double catH = Math.Max(60.0, winH - ScalePx(EXTRA_H, scale));
            double catW = catH * ASPECT;
            double catX0 = Math.Max(0.0, (winW - catW) * 0.5);
            int baseInset = (int)Math.Round(winW * 0.27);
            int edgeLeft = minX + baseInset;
            int edgeRight = maxX + winW - baseInset;
            double bezelFrac = peeking ? 0.281 : 0.286;
            int dockInset = (int)Math.Round(catX0 + catW * bezelFrac);
            if (edge == "left") return edgeLeft - dockInset;
            if (edge == "right") return edgeRight - winW + dockInset;
            return minX;
        }

        private void NotifySideDockState(bool force = false, bool detached = false)
        {
            string edge = _sideDockEdge ?? "";
            bool peek = !string.IsNullOrEmpty(edge) && _sideDockPeeking;
            string surface = string.IsNullOrEmpty(_sideDockSurface) ? "desktop" : _sideDockSurface;
            bool detFlag = string.IsNullOrEmpty(edge) && detached;
            if (!force && !detFlag && edge == _lastNotifiedSideEdge && peek == _lastNotifiedSidePeek && surface == _lastNotifiedSideSurface) return;
            _lastNotifiedSideEdge = edge;
            _lastNotifiedSidePeek = peek;
            _lastNotifiedSideSurface = surface;
            EvalPetJs(
                "window.__petOnSideDock && window.__petOnSideDock('" + edge + "'," +
                (peek ? "true" : "false") + ",'" + surface + "'," + (detFlag ? "true" : "false") + ");"
            );
        }

        private void ClearSideDock(bool forceNotify = false, bool detached = false)
        {
            bool hadDock = !string.IsNullOrEmpty(_sideDockEdge);
            _sideDockEdge = "";
            _sideDockPeeking = false;
            _sideDockWaitCursorLeave = false;
            _sideDockAnimActive = false;
            _dragMagnetEdge = "";
            if (hadDock || forceNotify) NotifySideDockState(forceNotify, detached && hadDock);
        }

        private void DockToSideEdge(string rawEdge)
        {
            if (_isOrbMode) return;
            RECT cur;
            if (!Native.GetWindowRect(_petWin.Handle, out cur)) return;
            double scale = Native.GetDpiScale(_petWin.Handle);
            RECT curWa = Native.GetWorkAreaForWindow(_petWin.Handle);
            bool useIde = _boundToAgy && _hasLastAgyRect;

            string targetEdge = rawEdge ?? "";
            bool isToggleReq = targetEdge == "toggle-right" || targetEdge == "toggle-left";
            if (targetEdge == "clear")
            {
                targetEdge = "";
            }
            else if (targetEdge == "toggle-right")
            {
                targetEdge = !string.IsNullOrEmpty(_sideDockEdge) ? "" : "right";
            }
            else if (targetEdge == "toggle-left")
            {
                targetEdge = !string.IsNullOrEmpty(_sideDockEdge) ? "" : "left";
            }

            bool movedMonitor = false;
            if (!useIde && (targetEdge == "left" || targetEdge == "right"))
            {
                int refY = cur.Top + cur.Height / 2;
                if (HasAdjacentMonitorOnSide(curWa, targetEdge, refY))
                {
                    string altEdge = targetEdge == "right" ? "left" : "right";
                    if (isToggleReq && !HasAdjacentMonitorOnSide(curWa, altEdge, refY))
                    {
                        targetEdge = altEdge;
                    }
                    else
                    {
                        RECT outerWa = GetOutermostWorkAreaForSide(curWa, targetEdge, refY);
                        if (outerWa.Left != curWa.Left || outerWa.Top != curWa.Top || outerWa.Right != curWa.Right || outerWa.Bottom != curWa.Bottom)
                        {
                            curWa = outerWa;
                            movedMonitor = true;
                        }
                    }
                }
            }

            int minX, maxX, minY, maxY;
            if (useIde) GetIdePetBounds(_lastAgyRect, curWa, cur.Width, cur.Height, scale, out minX, out maxX, out minY, out maxY);
            else GetDesktopPetBounds(curWa, cur.Width, cur.Height, scale, out minX, out maxX, out minY, out maxY);

            if (targetEdge != "left" && targetEdge != "right")
            {
                string prevEdge = _sideDockEdge;
                ClearSideDock(true, !string.IsNullOrEmpty(prevEdge));
                if (prevEdge == "left" || prevEdge == "right" || cur.Left < minX || cur.Left > maxX)
                {
                    int stepIn = Math.Max(ScalePx(72, scale), (int)Math.Round(cur.Width * 0.22));
                    int releaseX = (prevEdge == "left" || cur.Left < minX) ? (minX + stepIn) : (maxX - stepIn);
                    releaseX = Math.Max(minX, Math.Min(maxX, releaseX));
                    int releaseY = Math.Max(minY, Math.Min(maxY, cur.Top));
                    MovePetWindowOrigin(releaseX, releaseY);
                    _savedFullX = releaseX;
                    _savedFullY = releaseY;
                    _strollSubX = releaseX;
                    _strollSubY = releaseY;
                    _hasStrollSub = true;
                    if (_isPanelOpen) PositionPanelNearPet();
                }
                return;
            }

            _nativeStrolling = false;
            _nativeStrollVx = 0;
            _nativeStrollVy = 0;
            _landCoastActive = false;
            _sideDockEdge = targetEdge;
            _sideDockSurface = useIde ? "ide" : "desktop";
            _sideDockPeeking = false;
            _sideDockWaitCursorLeave = true;
            _sideDockLastHoverMs = 0;
            int clampedY = Math.Max(minY, Math.Min(maxY, cur.Top));
            int startX = targetEdge == "left" ? minX : maxX;
            if (movedMonitor || Math.Abs(cur.Left - startX) > cur.Width * 2 || clampedY != cur.Top)
            {
                MovePetWindowOrigin(startX, clampedY);
                _sideDockAnimX = startX;
            }
            else
            {
                _sideDockAnimX = cur.Left;
            }
            _sideDockAnimActive = true;
            _sideDockLastTickMs = NowMs();
            _savedFullX = GetSideDockTargetX(targetEdge, false, minX, maxX, cur.Width, cur.Height, scale);
            _savedFullY = clampedY;
            _strollSubX = _sideDockAnimX;
            _strollSubY = clampedY;
            _hasStrollSub = true;
            UpdateFastTimerPace(true);
            NotifySideDockState(true);
        }

        private void BeginNativeDrag(POINT dm, double scale, bool hasGrab, double rawGrabX, double rawGrabY, bool hasGrabTop, double rawGrabTop, bool fromArm)
        {
            _dragArmed = false;
            _nativeStrolling = false;
            _nativeStrollVx = 0;
            _nativeStrollVy = 0;
            RECT df;
            Native.GetWindowRect(_petWin.Handle, out df);
            int logW, logH;
            GetCurrentPetLogicalDims(out logW, out logH);
            double grabTopCss = hasGrabTop ? rawGrabTop : (logH - rawGrabY);

            _nativeDragging = true;
            _dragSawNativeBtnDown = IsLeftButtonDown();
            if (!_dragSawNativeBtnDown && !_dragUipiLogged)
            {
                _dragUipiLogged = true;
                Log("Drag started with GetAsyncKeyState=0 (UIPI/elevated foreground or virtual input); using DOM pointer release fallback");
            }
            _sideDockAnimActive = false;
            _sideDockWaitCursorLeave = false;
            _dragMagnetEdge = _sideDockEdge;
            _dragStartSideEdge = _sideDockEdge;
            _dragStartSideX = df.Left;
            _dragBrokeOutEdge = "";
            _dragDetachedFromEdge = "";
            _landCoastActive = false;
            _landCoastVx = 0;
            _hasLandCoastWa = false;
            _dragVelX = 0;
            _dragVelY = 0;
            _dragTiltZeroSent = true;
            SetWinIgnoresMouse(false);
            _dragActiveWa = Native.GetWorkAreaForPoint(dm);
            _hasDragActiveWa = true;
            _dragMouseStartX = dm.X;
            _dragMouseStartY = dm.Y;
            int candWinX = (hasGrab || hasGrabTop) ? (dm.X - ScalePx(rawGrabX, scale)) : df.Left;
            int candWinY = (hasGrab || hasGrabTop) ? (dm.Y - ScalePx(grabTopCss, scale)) : df.Top;
            int driftTol = ScalePx(12, scale);
            _dragWinStartX = Math.Abs(candWinX - df.Left) <= driftTol ? candWinX : df.Left;
            _dragWinStartY = Math.Abs(candWinY - df.Top) <= driftTol ? candWinY : df.Top;
            _dragGrabFracX = df.Width > 0 ? Math.Max(0.05, Math.Min(0.95, (double)(dm.X - _dragWinStartX) / df.Width)) : 0.5;
            _dragGrabFracY = df.Height > 0 ? Math.Max(0.05, Math.Min(0.95, (double)(dm.Y - _dragWinStartY) / df.Height)) : 0.5;
            _dragLastMX = dm.X;
            _dragLastMY = dm.Y;
            _dragLastTickMs = NowMs();
            _dragShakeDir = 0;
            _dragShakeFlips = 0;
            _dragShakeAt = _dragLastTickMs;
            _dragDizzySent = false;
            _hasDragSnapZone = !_isOrbMode && ComputeWindowsComposerSnapZone(out _dragSnapZone);
            _dragNearComposer = false;
            _dragSnapLastSentPct = -1;
            if (fromArm)
            {
                EvalPetJs("window.__petNativeDragPromote && window.__petNativeDragPromote();");
            }
        }

        private void FinishNativeDrag()
        {
            _dragArmed = false;
            _dragArmSawNativeBtnDown = false;
            if (!_nativeDragging) return;
            _nativeDragging = false;
            _dragSawNativeBtnDown = false;
            _hasStrollSub = false;
            bool didSnapComposer = _cdpConnected && _dragNearComposer && _hasDragSnapZone && !_isOrbMode;
            int snapPct = _dragSnapRelPct;
            _hasDragSnapZone = false;
            _dragNearComposer = false;
            _dragSnapLastSentPct = -1;
            if (didSnapComposer)
            {
                _dragVelX = 0;
                _dragVelY = 0;
                _dragTiltZeroSent = true;
                _hasDragActiveWa = false;
                _landCoastActive = false;
                _landCoastVx = 0;
                _hasLandCoastWa = false;
                EvalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
                if (!string.IsNullOrEmpty(_lastNotifiedDragMagnetEdge))
                {
                    _lastNotifiedDragMagnetEdge = "";
                    EvalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('');");
                }
                EvalPetJs("window.__petDragEnd && window.__petDragEnd(0,0);");
                PostCompanion("/api/composer-snap-hover", "{\"active\":false}");
                _petDockMode = "composer";
                _petEnabledOverall = true;
                ClearSideDock();
                ApplyVisibility(false, false, false);
                PostCompanion("/api/pet-dock", "{\"dockMode\":\"composer\",\"snapped\":true,\"perchPct\":" + snapPct.ToString(CultureInfo.InvariantCulture) + "}");
                UpdateTrayMenuText();
                return;
            }
            EvalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
            if (!string.IsNullOrEmpty(_lastNotifiedDragMagnetEdge))
            {
                _lastNotifiedDragMagnetEdge = "";
                EvalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('');");
            }
            PostCompanion("/api/composer-snap-hover", "{\"active\":false}");
            double rvx = Math.Max(-18.0, Math.Min(18.0, _dragVelX));
            double rvy = Math.Max(-18.0, Math.Min(18.0, _dragVelY));
            _dragVelX = 0;
            _dragVelY = 0;
            _dragTiltZeroSent = true;
            RECT lockWa = _hasDragActiveWa ? _dragActiveWa : Native.GetWorkAreaForWindow(_petWin.Handle);
            _hasDragActiveWa = false;
            // Side magnet + edge tuck: works in BOTH Desktop free mode (against monitor work-area edge)
            // and IDE-bound mode (against Antigravity window edge), smoothly tucking Hakimi partway in
            // until the cursor hovers to peek or drags her back off.
            bool snappedSide = false;
            string latchedEdge = _dragMagnetEdge;
            string startedDockedEdge = _dragStartSideEdge;
            string brokeOutEdge = _dragBrokeOutEdge;
            bool alreadyDetached = !string.IsNullOrEmpty(_dragDetachedFromEdge);
            _dragMagnetEdge = "";
            _dragStartSideEdge = "";
            _dragBrokeOutEdge = "";
            _dragDetachedFromEdge = "";
            RECT petRectEnd;
            bool canSideDock = !_isOrbMode && (!_boundToAgy || _hasLastAgyRect);
            if (canSideDock && Native.GetWindowRect(_petWin.Handle, out petRectEnd))
            {
                double scaleEnd = Native.GetDpiScale(_petWin.Handle);
                bool useIdeEnd = _boundToAgy && _hasLastAgyRect;
                // Release threshold stays strictly <= snapInPx (< breakOutPx) so breaking out never sucks back in
                int magnetReleasePx = useIdeEnd ? ScalePx(30, scaleEnd) : ScalePx(26, scaleEnd);
                int leftTarget, rightTarget, minYEnd, maxYEnd;
                if (useIdeEnd)
                {
                    GetIdePetBounds(_lastAgyRect, lockWa, petRectEnd.Width, petRectEnd.Height, scaleEnd, out leftTarget, out rightTarget, out minYEnd, out maxYEnd);
                }
                else
                {
                    GetDesktopPetBounds(lockWa, petRectEnd.Width, petRectEnd.Height, scaleEnd, out leftTarget, out rightTarget, out minYEnd, out maxYEnd);
                }
                int centerYEnd = petRectEnd.Top + petRectEnd.Height / 2;
                bool allowLeftEnd = useIdeEnd || !HasAdjacentMonitorOnSide(lockWa, "left", centerYEnd);
                bool allowRightEnd = useIdeEnd || !HasAdjacentMonitorOnSide(lockWa, "right", centerYEnd);
                int distLeft = Math.Abs(petRectEnd.Left - leftTarget);
                int distRight = Math.Abs(petRectEnd.Left - rightTarget);
                int clampedY = Math.Max(minYEnd, Math.Min(maxYEnd, petRectEnd.Top));
                string chosenEdge = "";
                if (!string.IsNullOrEmpty(latchedEdge) && latchedEdge != brokeOutEdge && ((latchedEdge == "left" && allowLeftEnd) || (latchedEdge == "right" && allowRightEnd)))
                {
                    chosenEdge = latchedEdge;
                }
                else
                {
                    bool hitLeft = allowLeftEnd && brokeOutEdge != "left" && distLeft <= magnetReleasePx;
                    bool hitRight = allowRightEnd && brokeOutEdge != "right" && distRight <= magnetReleasePx;
                    if (hitLeft && hitRight) chosenEdge = distLeft <= distRight ? "left" : "right";
                    else if (hitLeft) chosenEdge = "left";
                    else if (hitRight) chosenEdge = "right";
                }
                if (!string.IsNullOrEmpty(chosenEdge))
                {
                    _sideDockEdge = chosenEdge;
                    _sideDockSurface = useIdeEnd ? "ide" : "desktop";
                    _sideDockPeeking = false;
                    _sideDockWaitCursorLeave = true;
                    _sideDockLastHoverMs = 0;
                    _sideDockAnimX = petRectEnd.Left;
                    _sideDockAnimActive = true;
                    _sideDockLastTickMs = NowMs();
                    _nativeStrolling = false;
                    _nativeStrollVx = 0;
                    _nativeStrollVy = 0;
                    if (clampedY != petRectEnd.Top)
                    {
                        MovePetWindowOrigin(petRectEnd.Left, clampedY);
                    }
                    _savedFullX = GetSideDockTargetX(chosenEdge, false, leftTarget, rightTarget, petRectEnd.Width, petRectEnd.Height, scaleEnd);
                    _savedFullY = clampedY;
                    _strollSubX = petRectEnd.Left;
                    _strollSubY = clampedY;
                    _hasStrollSub = true;
                    if (_isPanelOpen) PositionPanelNearPet();
                    snappedSide = true;
                }
                else
                {
                    ClearSideDock(true, !string.IsNullOrEmpty(startedDockedEdge) && !alreadyDetached);
                    int safeMinX = leftTarget;
                    int safeMaxX = rightTarget;
                    if (_smoothMode && !useIdeEnd)
                    {
                        RECT leftOuterEnd = GetOutermostWorkAreaForSide(lockWa, "left", centerYEnd);
                        RECT rightOuterEnd = GetOutermostWorkAreaForSide(lockWa, "right", centerYEnd);
                        int outerInsetEnd = (int)Math.Round(petRectEnd.Width * 0.27);
                        safeMinX = leftOuterEnd.Left - outerInsetEnd;
                        safeMaxX = Math.Max(safeMinX, rightOuterEnd.Right - petRectEnd.Width + outerInsetEnd);
                    }
                    int safeX = Math.Max(safeMinX, Math.Min(safeMaxX, petRectEnd.Left));
                    if (safeX != petRectEnd.Left || clampedY != petRectEnd.Top)
                    {
                        MovePetWindowOrigin(safeX, clampedY);
                        _savedFullX = safeX;
                        _savedFullY = clampedY;
                        _strollSubX = safeX;
                        _strollSubY = clampedY;
                        _hasStrollSub = true;
                        if (_isPanelOpen) PositionPanelNearPet();
                    }
                }
            }
            else
            {
                ClearSideDock(true, false);
            }
            if (!snappedSide && Math.Abs(rvx) >= 1.6 && !_isOrbMode)
            {
                RECT curF;
                if (Native.GetWindowRect(_petWin.Handle, out curF))
                {
                    _landCoastSubX = curF.Left;
                }
                _landCoastActive = true;
                _landCoastWa = (_boundToAgy && _hasLastAgyRect) ? _lastAgyRect : lockWa;
                _hasLandCoastWa = true;
                _landCoastVx = Math.Max(-4.2, Math.Min(4.2, rvx * 0.24));
                _landCoastLastMs = NowMs();
                _landCoastUntil = _landCoastLastMs + 135;
            }
            else
            {
                _landCoastActive = false;
                _landCoastVx = 0;
                _hasLandCoastWa = false;
            }
            if (_isOrbMode && _hasSavedOrbPos)
            {
                PostCompanion(
                    "/api/pet-prefs",
                    "{\"orbPosWin\":{\"x\":" + _savedOrbX.ToString(CultureInfo.InvariantCulture) + ",\"y\":" + _savedOrbY.ToString(CultureInfo.InvariantCulture) + "}}"
                );
            }
            if (snappedSide) NotifySideDockState(true, false);
            EvalPetJs(
                "window.__petDragEnd && window.__petDragEnd(" +
                rvx.ToString("F1", CultureInfo.InvariantCulture) + "," +
                rvy.ToString("F1", CultureInfo.InvariantCulture) + "," +
                (snappedSide ? "true" : "false") + ");"
            );
        }

        private void UpdateFastTimerPace(bool active)
        {
            if (_fastTimer == null) return;
            if (_hostPowerSuspended || (!_isShowingOnScreen && !_isPanelOpen))
            {
                if (_fastTimer.Enabled)
                {
                    try { _fastTimer.Stop(); } catch { }
                }
                return;
            }
            int targetMs = active ? 8 : 33;
            if (_fastTimer.Interval != targetMs)
            {
                _fastTimer.Interval = targetMs;
            }
            if (!_fastTimer.Enabled)
            {
                try { _fastTimer.Start(); } catch { }
            }
        }

        private double GetCachedPetDpiScale()
        {
            long now = NowMs();
            if (_cachedDpiScaleAt == 0 || now - _cachedDpiScaleAt >= 2000)
            {
                _cachedDpiScale = Native.GetDpiScale(_petWin.Handle);
                _cachedDpiScaleAt = now;
            }
            return _cachedDpiScale > 0 ? _cachedDpiScale : 1.0;
        }

        private void FastMotionTick()
        {
            try
            {
                if (!_isShowingOnScreen || !_petWin.IsHandleCreated)
                {
                    UpdateFastTimerPace(false);
                    return;
                }
                POINT m;
                if (!Native.GetCursorPos(out m)) return;
                long nowIdleMs = NowMs();
                if (m.X != _lastMotionCursorX || m.Y != _lastMotionCursorY)
                {
                    _lastMotionCursorX = m.X;
                    _lastMotionCursorY = m.Y;
                    _lastMotionMoveMs = nowIdleMs;
                }
                bool cursorMovingInside = _wasInsideWin && (nowIdleMs - _lastMotionMoveMs < 240);
                bool highRate = _nativeDragging || _dragArmed || _nativeStrolling || _landCoastActive ||
                    _sideDockAnimActive || _wandActive || cursorMovingInside || _isPanelOpen;
                UpdateFastTimerPace(highRate);
                if (!highRate && _lastIgnoresMouse && string.IsNullOrEmpty(_sideDockEdge))
                {
                    if (m.X == _lastIdleCursor.X && m.Y == _lastIdleCursor.Y &&
                        nowIdleMs - _lastIdleGeometryAt < 250) return;
                    _lastIdleCursor = m;
                    _lastIdleGeometryAt = nowIdleMs;
                }
                else _lastIdleGeometryAt = 0;

                RECT f;
                if (!Native.GetWindowRect(_petWin.Handle, out f)) return;
                double scale = GetCachedPetDpiScale();
                if (_isPanelOpen) SyncPanelHitTestAtPoint(m, scale);

                // Native 120Hz drag auto-promotion: if cursor pressed on Hakimi and moved >=4.5px,
                // start Win32 drag immediately even if unactivated WebView2 dropped DOM pointermove.
                // UIPI-safe: if GetAsyncKeyState returns 0 (e.g., elevated/tray foreground window), keep
                // _dragArmed alive for DOM pointermove->dragStart instead of cancelling immediately.
                if (_dragArmed && !_nativeDragging)
                {
                    SetWinIgnoresMouse(false);
                    bool armDownNow = IsLeftButtonDown();
                    if (armDownNow)
                    {
                        _dragArmSawNativeBtnDown = true;
                        double armDx = m.X - _dragArmMouseX;
                        double armDy = m.Y - _dragArmMouseY;
                        double threshPx = Math.Max(4.0, 4.5 * scale);
                        if (Math.Sqrt(armDx * armDx + armDy * armDy) >= threshPx)
                        {
                            BeginNativeDrag(m, scale, _dragArmHasGrab, _dragArmGrabX, _dragArmGrabY, _dragArmHasGrabTop, _dragArmGrabTop, true);
                        }
                        else
                        {
                            return;
                        }
                    }
                    else if (_dragArmSawNativeBtnDown)
                    {
                        _dragArmed = false;
                        _dragArmSawNativeBtnDown = false;
                    }
                    else if (NowMs() - _dragArmAtMs > 6000)
                    {
                        _dragArmed = false;
                    }
                    else
                    {
                        return;
                    }
                }

                if (!_nativeDragging && !_nativeStrolling && !_landCoastActive && !_sideDockAnimActive)
                {
                    if (_isOrbMode)
                    {
                        double oxRel = (m.X - f.Left) / scale - (ORB_SIZE * 0.5);
                        double oyRel = (m.Y - f.Top) / scale - (ORB_SIZE * 0.5);
                        bool onOrb = (oxRel * oxRel + oyRel * oyRel) <= (22.0 * 22.0);
                        if (!onOrb && !_lastIgnoresMouse && IsLeftButtonDown()) return;
                        SetWinIgnoresMouse(!onOrb);
                        return;
                    }
                    if (_wandActive)
                    {
                        long nowWandMs = NowMs();
                        if (nowWandMs - _lastWandTickMs < 16) return;
                        _lastWandTickMs = nowWandMs;
                        double wx = (m.X - f.Left) / scale;
                        double wy = (m.Y - f.Top) / scale;
                        double logW = f.Width / scale;
                        double logH = f.Height / scale;
                        bool wIn = wx >= 0 && wx <= logW && wy >= 0 && wy <= logH;
                        bool wNear = wx >= -160 && wx <= logW + 160 && wy >= -90 && wy <= logH + 90;
                        SetWinIgnoresMouse(!wIn);
                        if (wIn != _lastWandSentInside ||
                            wNear != _lastWandSentNear ||
                            (wNear && (Math.Abs(wx - _lastWandSentX) >= 1 || Math.Abs(wy - _lastWandSentY) >= 1)))
                        {
                            _lastWandSentX = wx;
                            _lastWandSentY = wy;
                            _lastWandSentInside = wIn;
                            _lastWandSentNear = wNear;
                            EvalPetJs(
                                "window.__petWandMove && window.__petWandMove(" +
                                wx.ToString("F1", CultureInfo.InvariantCulture) + "," +
                                wy.ToString("F1", CultureInfo.InvariantCulture) + "," +
                                (wIn ? "true" : "false") + "," +
                                (wNear ? "true" : "false") + ");"
                            );
                        }
                        return;
                    }
                    if (nowIdleMs - _lastIdleHitCheckMs < 18) return;
                    _lastIdleHitCheckMs = nowIdleMs;
                    if (!_lastIgnoresMouse && (string.IsNullOrEmpty(_sideDockEdge) || _sideDockPeeking) && IsLeftButtonDown()) return;
                }

                if (_nativeDragging)
                {
                    SetWinIgnoresMouse(false);
                    bool nativeBtnDown = IsLeftButtonDown();
                    if (nativeBtnDown)
                    {
                        _dragSawNativeBtnDown = true;
                    }
                    else if (_dragSawNativeBtnDown)
                    {
                        // Genuine release: Win32 button was observed down during this drag and now went up.
                        // When UIPI / elevated foreground / virtual input causes GetAsyncKeyState to stay 0,
                        // keep dragging smoothly via GetCursorPos until DOM pointerup sends dragRelease!
                        FinishNativeDrag();
                        return;
                    }
                    long nowMs = NowMs();
                    double dtDrag = _dragLastTickMs > 0 ? Math.Min(0.04, Math.Max(0.006, (nowMs - _dragLastTickMs) / 1000.0)) : 0.008;
                    _dragLastTickMs = nowMs;
                    double normScale = 0.008 / dtDrag;
                    double dxCss = Math.Max(-26.0, Math.Min(26.0, ((m.X - _dragLastMX) / scale) * normScale));
                    double dyCss = Math.Max(-26.0, Math.Min(26.0, ((m.Y - _dragLastMY) / scale) * normScale));
                    _dragLastMX = m.X;
                    _dragLastMY = m.Y;
                    _dragVelX = _dragVelX * 0.60 + dxCss * 0.40;
                    _dragVelY = _dragVelY * 0.60 + dyCss * 0.40;
                    if (Math.Abs(_dragVelX) < 0.04) _dragVelX = 0;
                    if (Math.Abs(_dragVelY) < 0.04) _dragVelY = 0;

                    bool useSmoothMulti = _smoothMode && !_isOrbMode && !(_boundToAgy && _hasLastAgyRect);
                    RECT candWa = Native.GetWorkAreaForPoint(m);
                    int margin16 = ScalePx(16, scale);
                    bool sameWa = _hasDragActiveWa && candWa.Left == _dragActiveWa.Left && candWa.Top == _dragActiveWa.Top;
                    bool deepInCand = m.X >= candWa.Left + margin16 && m.X <= candWa.Right - margin16 && m.Y >= candWa.Top + margin16 && m.Y <= candWa.Bottom - margin16;
                    RECT curWa = (useSmoothMulti || !_hasDragActiveWa || sameWa || deepInCand) ? candWa : _dragActiveWa;
                    _dragActiveWa = curWa;
                    _hasDragActiveWa = true;

                    int orbPad = ScalePx(14, scale);
                    int padX = _isOrbMode ? orbPad : (int)Math.Round(f.Width * 0.14);
                    int minX = curWa.Left - padX;
                    int maxX = curWa.Right - f.Width + padX;
                    int minY = _isOrbMode ? (curWa.Top - orbPad) : (curWa.Top - ScalePx(10, scale));
                    int maxY = _isOrbMode ? (curWa.Bottom - f.Height + orbPad) : (curWa.Bottom - f.Height + ScalePx(10, scale));
                    // Live magnetic detent when dragging near the left/right edge in BOTH IDE-bound and Desktop modes.
                    int rawNx = Math.Max(minX, Math.Min(maxX, _dragWinStartX + (m.X - _dragMouseStartX)));
                    int rawNy = Math.Max(minY, Math.Min(maxY, _dragWinStartY + (m.Y - _dragMouseStartY)));
                    if (!_isOrbMode && (!_boundToAgy || _hasLastAgyRect))
                    {
                        bool useIdeDrag = _boundToAgy && _hasLastAgyRect;
                        int snapMinX, snapMaxX, snapMinY, snapMaxY;
                        if (useIdeDrag)
                        {
                            GetIdePetBounds(_lastAgyRect, curWa, f.Width, f.Height, scale, out snapMinX, out snapMaxX, out snapMinY, out snapMaxY);
                            minX = snapMinX; maxX = snapMaxX; minY = snapMinY; maxY = snapMaxY;
                        }
                        else
                        {
                            GetDesktopPetBounds(curWa, f.Width, f.Height, scale, out snapMinX, out snapMaxX, out snapMinY, out snapMaxY);
                            if (useSmoothMulti)
                            {
                                RECT leftOuterWa = GetOutermostWorkAreaForSide(curWa, "left", m.Y);
                                RECT rightOuterWa = GetOutermostWorkAreaForSide(curWa, "right", m.Y);
                                int outerInsetX = (int)Math.Round(f.Width * 0.27);
                                minX = leftOuterWa.Left - outerInsetX;
                                maxX = Math.Max(minX, rightOuterWa.Right - f.Width + outerInsetX);
                                snapMinX = minX;
                                snapMaxX = maxX;
                            }
                            else
                            {
                                bool allowLeftDrag = !HasAdjacentMonitorOnSide(curWa, "left", m.Y);
                                bool allowRightDrag = !HasAdjacentMonitorOnSide(curWa, "right", m.Y);
                                if (allowLeftDrag) minX = snapMinX;
                                if (allowRightDrag) maxX = snapMaxX;
                            }
                            minY = snapMinY;
                            maxY = snapMaxY;
                        }
                        int desiredX = _dragWinStartX + (m.X - _dragMouseStartX);
                        int minAllowX = _dragStartSideEdge == "left" ? Math.Min(minX, _dragStartSideX) : minX;
                        int maxAllowX = _dragStartSideEdge == "right" ? Math.Max(maxX, _dragStartSideX) : maxX;
                        rawNx = Math.Max(minAllowX, Math.Min(maxAllowX, desiredX));
                        rawNy = Math.Max(minY, Math.Min(maxY, _dragWinStartY + (m.Y - _dragMouseStartY)));
                        if (_dragStartSideEdge == "left" && rawNx > _dragStartSideX) _dragStartSideX = Math.Min(snapMinX, rawNx);
                        if (_dragStartSideEdge == "right" && rawNx < _dragStartSideX) _dragStartSideX = Math.Max(snapMaxX, rawNx);
                        if (_dragStartSideEdge == "left" && rawNx >= snapMinX) _dragStartSideX = snapMinX;
                        if (_dragStartSideEdge == "right" && rawNx <= snapMaxX) _dragStartSideX = snapMaxX;
                        bool allowLeftSnap = useIdeDrag || !HasAdjacentMonitorOnSide(curWa, "left", m.Y);
                        bool allowRightSnap = useIdeDrag || !HasAdjacentMonitorOnSide(curWa, "right", m.Y);
                        int snapInPx = ScalePx(useIdeDrag ? 30 : 26, scale);
                        int breakOutPx = ScalePx(useIdeDrag ? 40 : 34, scale);
                        int undockPullPx = ScalePx(useIdeDrag ? 16 : 14, scale);
                        int rearmClearPx = breakOutPx + ScalePx(36, scale);
                        int dLeft = Math.Abs(rawNx - snapMinX);
                        int dRight = Math.Abs(rawNx - snapMaxX);
                        if (_dragBrokeOutEdge == "left" && rawNx > snapMinX + rearmClearPx) _dragBrokeOutEdge = "";
                        if (_dragBrokeOutEdge == "right" && rawNx < snapMaxX - rearmClearPx) _dragBrokeOutEdge = "";
                        if (_dragMagnetEdge == "left")
                        {
                            int pullFromLeft = m.X - _dragMouseStartX;
                            bool brokeLeft = !allowLeftSnap || (_dragStartSideEdge == "left" ? (pullFromLeft >= undockPullPx || rawNx > snapMinX + breakOutPx) : dLeft > breakOutPx);
                            if (brokeLeft)
                            {
                                _dragMagnetEdge = "";
                                _dragBrokeOutEdge = "left";
                                if (_sideDockEdge == "left")
                                {
                                    _dragDetachedFromEdge = "left";
                                    ClearSideDock(true, true);
                                }
                                if (rawNx >= snapMinX) _dragStartSideEdge = "";
                            }
                            else if (_dragStartSideEdge != "left") rawNx = snapMinX;
                        }
                        else if (_dragMagnetEdge == "right")
                        {
                            int pullFromRight = _dragMouseStartX - m.X;
                            bool brokeRight = !allowRightSnap || (_dragStartSideEdge == "right" ? (pullFromRight >= undockPullPx || rawNx < snapMaxX - breakOutPx) : dRight > breakOutPx);
                            if (brokeRight)
                            {
                                _dragMagnetEdge = "";
                                _dragBrokeOutEdge = "right";
                                if (_sideDockEdge == "right")
                                {
                                    _dragDetachedFromEdge = "right";
                                    ClearSideDock(true, true);
                                }
                                if (rawNx <= snapMaxX) _dragStartSideEdge = "";
                            }
                            else if (_dragStartSideEdge != "right") rawNx = snapMaxX;
                        }
                        else
                        {
                            if (_dragStartSideEdge == "left" && rawNx >= snapMinX) _dragStartSideEdge = "";
                            if (_dragStartSideEdge == "right" && rawNx <= snapMaxX) _dragStartSideEdge = "";
                            if (allowLeftSnap && _dragBrokeOutEdge != "left" && dLeft <= snapInPx && (!allowRightSnap || dLeft <= dRight)) { _dragMagnetEdge = "left"; rawNx = snapMinX; }
                            else if (allowRightSnap && _dragBrokeOutEdge != "right" && dRight <= snapInPx) { _dragMagnetEdge = "right"; rawNx = snapMaxX; }
                        }
                        if (_dragMagnetEdge != _lastNotifiedDragMagnetEdge)
                        {
                            _lastNotifiedDragMagnetEdge = _dragMagnetEdge;
                            EvalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('" + _dragMagnetEdge + "');");
                        }
                    }
                    int nx = rawNx;
                    int ny = rawNy;
                    if (nx != f.Left || ny != f.Top)
                    {
                        MovePetWindowOrigin(nx, ny);
                        if (_isOrbMode) { _savedOrbX = nx; _savedOrbY = ny; _hasSavedOrbPos = true; }
                        else { _savedFullX = nx; _savedFullY = ny; }
                        _strollSubX = nx; _strollSubY = ny; _hasStrollSub = true;
                        if (_isPanelOpen) PositionPanelNearPet();
                    }
                    if (_isOrbMode) return;
                    if (_hasDragSnapZone && !_isOrbMode)
                    {
                        int padH = ScalePx(36, scale);
                        int padTop = ScalePx(118, scale);
                        int padBot = ScalePx(36, scale);
                        int petCx = nx + f.Width / 2;
                        int petCy = ny + (int)(f.Height * 0.62);
                        bool curIn = m.X >= _dragSnapZone.Left - padH && m.X <= _dragSnapZone.Right + padH && m.Y >= _dragSnapZone.Top - padTop && m.Y <= _dragSnapZone.Bottom + padBot;
                        bool petIn = petCx >= _dragSnapZone.Left - padH && petCx <= _dragSnapZone.Right + padH && petCy >= _dragSnapZone.Top - ScalePx(96, scale) && petCy <= _dragSnapZone.Bottom + padBot;
                        bool inSnap = curIn || petIn;
                        int nextPct = Math.Max(6, Math.Min(94, (int)Math.Round(((double)(m.X - _dragSnapZone.Left) / Math.Max(80, _dragSnapZone.Width)) * 100.0)));
                        if (inSnap != _dragNearComposer)
                        {
                            _dragNearComposer = inSnap;
                            _dragSnapRelPct = nextPct;
                            _dragSnapLastSentPct = nextPct;
                            _dragSnapLastSentAt = nowMs;
                            EvalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(" + (inSnap ? "true" : "false") + ");");
                            PostCompanion("/api/composer-snap-hover", "{\"active\":" + (inSnap ? "true" : "false") + ",\"relPct\":" + nextPct.ToString(CultureInfo.InvariantCulture) + "}");
                        }
                        else if (inSnap && Math.Abs(nextPct - _dragSnapLastSentPct) >= 4 && nowMs - _dragSnapLastSentAt >= 65)
                        {
                            _dragSnapRelPct = nextPct;
                            _dragSnapLastSentPct = nextPct;
                            _dragSnapLastSentAt = nowMs;
                            PostCompanion("/api/composer-snap-hover", "{\"active\":true,\"relPct\":" + nextPct.ToString(CultureInfo.InvariantCulture) + "}");
                        }
                    }
                    bool movingTilt = string.IsNullOrEmpty(_dragMagnetEdge) && (Math.Abs(_dragVelX) >= 0.14 || Math.Abs(_dragVelY) >= 0.14);
                    if (movingTilt && nowMs - _dragLastTiltSentAt >= 16)
                    {
                        _dragLastTiltSentAt = nowMs;
                        _dragTiltZeroSent = false;
                        EvalPetJs(
                            "window.__petDragTilt && window.__petDragTilt(" +
                            _dragVelX.ToString("F2", CultureInfo.InvariantCulture) + "," +
                            _dragVelY.ToString("F2", CultureInfo.InvariantCulture) + ");"
                        );
                    }
                    else if (!movingTilt && !_dragTiltZeroSent && nowMs - _dragLastTiltSentAt >= 16)
                    {
                        _dragLastTiltSentAt = nowMs;
                        _dragTiltZeroSent = true;
                        EvalPetJs("window.__petDragTilt && window.__petDragTilt(0,0);");
                    }
                    if (Math.Abs(dxCss) >= 5.0)
                    {
                        int curDir = dxCss > 0 ? 1 : -1;
                        if (nowMs - _dragShakeAt > 1500)
                        {
                            _dragShakeFlips = 0;
                            _dragShakeAt = nowMs;
                        }
                        if (_dragShakeDir != 0 && curDir != _dragShakeDir)
                        {
                            _dragShakeFlips += 1;
                            if (_dragShakeFlips >= 5 && !_dragDizzySent)
                            {
                                _dragDizzySent = true;
                                EvalPetJs("window.__petOnShakeDizzy && window.__petOnShakeDizzy();");
                            }
                        }
                        _dragShakeDir = curDir;
                    }
                    if (string.IsNullOrEmpty(_dragMagnetEdge) && nowMs - _lastEdgeNotifyAt > 2200)
                    {
                        string edgeHit = "";
                        if (ny <= minY + ScalePx(4, scale)) edgeHit = "top";
                        else if (nx <= minX + ScalePx(6, scale)) edgeHit = "left";
                        else if (nx >= maxX - ScalePx(6, scale)) edgeHit = "right";
                        if (edgeHit.Length > 0)
                        {
                            _lastEdgeNotifyAt = nowMs;
                            EvalPetJs("window.__petOnEdge && window.__petOnEdge('" + edgeHit + "');");
                        }
                    }
                    return;
                }

                if (_landCoastActive && !_nativeDragging && !_isOrbMode)
                {
                    long nowCoast = NowMs();
                    double dtCoast = _landCoastLastMs > 0 ? Math.Min(0.04, Math.Max(0.004, (nowCoast - _landCoastLastMs) / 1000.0)) : 0.008;
                    _landCoastLastMs = nowCoast;
                    if (nowCoast >= _landCoastUntil || Math.Abs(_landCoastVx) < 0.18)
                    {
                        _landCoastActive = false;
                        _landCoastVx = 0;
                        _hasLandCoastWa = false;
                    }
                    else
                    {
                        RECT coastWa = _hasLandCoastWa ? _landCoastWa : Native.GetWorkAreaForWindow(_petWin.Handle);
                        int padCX = (int)Math.Round(f.Width * 0.14);
                        int minCX = coastWa.Left - padCX;
                        int maxCX = coastWa.Right - f.Width + padCX;
                        if (_boundToAgy && _hasLastAgyRect)
                        {
                            int unusedMinY, unusedMaxY;
                            GetIdePetBounds(_lastAgyRect, Native.GetWorkAreaForWindow(_petWin.Handle), f.Width, f.Height, scale, out minCX, out maxCX, out unusedMinY, out unusedMaxY);
                        }
                        else if (_smoothMode)
                        {
                            int coastMidY = f.Top + f.Height / 2;
                            RECT leftOuterC = GetOutermostWorkAreaForSide(coastWa, "left", coastMidY);
                            RECT rightOuterC = GetOutermostWorkAreaForSide(coastWa, "right", coastMidY);
                            int outerInsetC = (int)Math.Round(f.Width * 0.27);
                            minCX = leftOuterC.Left - outerInsetC;
                            maxCX = Math.Max(minCX, rightOuterC.Right - f.Width + outerInsetC);
                        }
                        double stepScale = dtCoast / 0.008;
                        double rawCx = _landCoastSubX + _landCoastVx * scale * stepScale;
                        if (rawCx <= minCX || rawCx >= maxCX)
                        {
                            rawCx = Math.Max(minCX, Math.Min(maxCX, rawCx));
                            _landCoastVx = 0;
                        }
                        _landCoastSubX = rawCx;
                        _landCoastVx *= Math.Exp(-dtCoast * 18.0);
                        int cnx = (int)Math.Round(_landCoastSubX);
                        if (cnx != f.Left)
                        {
                            MovePetWindowOrigin(cnx, f.Top);
                            _savedFullX = cnx; _savedFullY = f.Top;
                            _strollSubX = cnx; _strollSubY = f.Top; _hasStrollSub = true;
                            if (_isPanelOpen) PositionPanelNearPet();
                        }
                    }
                }

                // Smooth Desktop & IDE side-edge tuck & hover peek animation when side-docked
                if (!_nativeDragging && !_isOrbMode && !string.IsNullOrEmpty(_sideDockEdge) && (!_boundToAgy || _hasLastAgyRect))
                {
                    RECT curWaD = Native.GetWorkAreaForWindow(_petWin.Handle);
                    bool useIdeDock = _boundToAgy && _hasLastAgyRect;
                    int dMinX, dMaxX, dMinY, dMaxY;
                    int edgeOuterLeft, edgeOuterRight;
                    if (useIdeDock)
                    {
                        GetIdePetBounds(_lastAgyRect, curWaD, f.Width, f.Height, scale, out dMinX, out dMaxX, out dMinY, out dMaxY);
                        edgeOuterLeft = _lastAgyRect.Left;
                        edgeOuterRight = _lastAgyRect.Right;
                        _sideDockSurface = "ide";
                    }
                    else
                    {
                        GetDesktopPetBounds(curWaD, f.Width, f.Height, scale, out dMinX, out dMaxX, out dMinY, out dMaxY);
                        edgeOuterLeft = curWaD.Left;
                        edgeOuterRight = curWaD.Right;
                        _sideDockSurface = "desktop";
                    }
                    int bodyTop = f.Top + ScalePx(36, scale);
                    int bodyBot = f.Bottom - ScalePx(18, scale);
                    int edgePad = ScalePx(12, scale);
                    int visibleInset = (int)Math.Round(f.Width * (_sideDockPeeking ? 0.36 : 0.38));
                    bool hoverOnPeek = m.Y >= bodyTop && m.Y <= bodyBot && (
                        (_sideDockEdge == "left" && m.X >= edgeOuterLeft - edgePad && m.X <= f.Right - visibleInset) ||
                        (_sideDockEdge == "right" && m.X <= edgeOuterRight + edgePad && m.X >= f.Left + visibleInset)
                    );
                    if (_sideDockWaitCursorLeave && !hoverOnPeek && (!_wasInsideWin || _lastIgnoresMouse))
                    {
                        _sideDockWaitCursorLeave = false;
                    }
                    bool intentionalWake = _isPanelOpen || _wandActive || (!_lastIgnoresMouse && IsLeftButtonDown());
                    if (intentionalWake) _sideDockWaitCursorLeave = false;
                    bool wantPeek = intentionalWake || (!_sideDockWaitCursorLeave && (hoverOnPeek || (_sideDockPeeking && _wasInsideWin && !_lastIgnoresMouse)));
                    long nowDock = NowMs();
                    if (wantPeek)
                    {
                        _sideDockLastHoverMs = nowDock;
                        if (!_sideDockPeeking)
                        {
                            _sideDockPeeking = true;
                            _sideDockAnimX = f.Left;
                            _sideDockAnimActive = true;
                            _sideDockLastTickMs = nowDock;
                            NotifySideDockState();
                        }
                    }
                    else if (_sideDockPeeking && (nowDock - _sideDockLastHoverMs) >= 420)
                    {
                        _sideDockPeeking = false;
                        _sideDockAnimX = f.Left;
                        _sideDockAnimActive = true;
                        _sideDockLastTickMs = nowDock;
                        NotifySideDockState();
                    }

                    int targetDockX = GetSideDockTargetX(_sideDockEdge, _sideDockPeeking, dMinX, dMaxX, f.Width, f.Height, scale);
                    int clampedDockY = Math.Max(dMinY, Math.Min(dMaxY, f.Top));
                    if (_sideDockAnimActive || Math.Abs(f.Left - targetDockX) >= 1 || clampedDockY != f.Top)
                    {
                        double dtDock = _sideDockLastTickMs > 0
                            ? Math.Min(0.05, Math.Max(0.004, (nowDock - _sideDockLastTickMs) / 1000.0))
                            : 0.008;
                        _sideDockLastTickMs = nowDock;
                        if (!_sideDockAnimActive) _sideDockAnimX = f.Left;
                        double alpha = 1.0 - Math.Exp(-dtDock * 18.0);
                        _sideDockAnimX += (targetDockX - _sideDockAnimX) * alpha;
                        int nextDockX = (int)Math.Round(_sideDockAnimX);
                        if (Math.Abs(targetDockX - _sideDockAnimX) <= 0.8)
                        {
                            nextDockX = targetDockX;
                            _sideDockAnimX = targetDockX;
                            _sideDockAnimActive = false;
                        }
                        if (nextDockX != f.Left || clampedDockY != f.Top)
                        {
                            MovePetWindowOrigin(nextDockX, clampedDockY);
                            _savedFullX = nextDockX;
                            _savedFullY = clampedDockY;
                            _strollSubX = nextDockX;
                            _strollSubY = clampedDockY;
                            _hasStrollSub = true;
                            if (_isPanelOpen) PositionPanelNearPet();
                        }
                    }
                }

                // 120Hz frame-rate-independent 2D native stroll with 4-border bounce (paused while settings panel is open)
                if (_nativeStrolling && !_isPanelOpen && !_isOrbMode && string.IsNullOrEmpty(_sideDockEdge))
                {
                    long nowStroll = NowMs();
                    double dtSec = _lastStrollTickMs > 0
                        ? Math.Min(0.05, Math.Max(0.0, (nowStroll - _lastStrollTickMs) / 1000.0))
                        : 0.008;
                    _lastStrollTickMs = nowStroll;
                    if (dtSec > 0)
                    {
                        RECT curWaS = Native.GetWorkAreaForWindow(_petWin.Handle);
                        bool useAgy = _boundToAgy && _lastAgyRunning && _hasLastAgyRect &&
                            f.Right > _lastAgyRect.Left && f.Left < _lastAgyRect.Right &&
                            f.Bottom > _lastAgyRect.Top && f.Top < _lastAgyRect.Bottom;
                        int pad12 = ScalePx(12, scale);
                        int minXS, maxXS, minYS, maxYS;
                        if (useAgy)
                        {
                            GetIdePetBounds(_lastAgyRect, curWaS, f.Width, f.Height, scale, out minXS, out maxXS, out minYS, out maxYS);
                        }
                        else
                        {
                            minXS = curWaS.Left + pad12;
                            maxXS = curWaS.Right - f.Width - pad12;
                            minYS = curWaS.Top + pad12;
                            maxYS = curWaS.Bottom - f.Height - pad12;
                        }
                        if (maxXS < minXS) maxXS = minXS;
                        if (maxYS < minYS) maxYS = minYS;

                        if (!_hasStrollSub || Math.Abs(_strollSubX - f.Left) > 3) _strollSubX = f.Left;
                        if (!_hasStrollSub || Math.Abs(_strollSubY - f.Top) > 3) _strollSubY = f.Top;
                        _hasStrollSub = true;

                        double sdx = _nativeStrollVx * scale * dtSec;
                        double sdy = _nativeStrollVy * scale * dtSec; // pet-window vy is already screen top-down
                        double rawX = _strollSubX + sdx;
                        double rawY = _strollSubY + sdy;
                        string hitH = "";
                        string hitV = "";
                        if (sdx < 0 && rawX <= minXS) { rawX = minXS; hitH = "left"; }
                        else if (sdx > 0 && rawX >= maxXS) { rawX = maxXS; hitH = "right"; }
                        if (sdy < 0 && rawY <= minYS) { rawY = minYS; hitV = "top"; }
                        else if (sdy > 0 && rawY >= maxYS) { rawY = maxYS; hitV = "bottom"; }

                        _strollSubX = rawX;
                        _strollSubY = rawY;
                        int snx = (int)Math.Round(rawX);
                        int sny = (int)Math.Round(rawY);
                        if (snx != f.Left || sny != f.Top)
                        {
                            MovePetWindowOrigin(snx, sny);
                            _savedFullX = snx; _savedFullY = sny;
                            if (_isPanelOpen) PositionPanelNearPet();
                        }
                        string hitSide = (hitH.Length > 0 && hitV.Length > 0) ? (hitH + "-" + hitV) : (hitH.Length > 0 ? hitH : hitV);
                        if (hitSide.Length > 0)
                        {
                            _nativeStrolling = false;
                            _nativeStrollVx = 0;
                            _nativeStrollVy = 0;
                            EvalPetJs("window.__petOnBoundary && window.__petOnBoundary('" + hitSide + "');");
                        }
                    }
                }

                // Pixel-exact transparent margin click-through
                if (_dragArmed || (!_lastIgnoresMouse && IsLeftButtonDown())) return;
                if (_nativeStrolling)
                {
                    if (_wandActive) { SetWinIgnoresMouse(false); return; }
                }
                bool inWin = m.X >= f.Left && m.X < f.Right && m.Y >= f.Top && m.Y < f.Bottom;
                if (!inWin)
                {
                    SetWinIgnoresMouse(true);
                    if (_wasInsideWin)
                    {
                        _wasInsideWin = false;
                        _probeHitPending = false;
                        UpdateFastTimerPace(_nativeDragging || _dragArmed || _nativeStrolling || _landCoastActive || _sideDockAnimActive || _wandActive || _isPanelOpen);
                        EvalPetJs("window.__petNativeLeave && window.__petNativeLeave();");
                    }
                    return;
                }

                double relTopX = (m.X - f.Left) / scale;
                double relTopY = (m.Y - f.Top) / scale;
                bool syncFirstEntry = !_wasInsideWin;
                _wasInsideWin = true;
                if (syncFirstEntry) UpdateFastTimerPace(true);
                // Compare local coordinates, not screen coordinates. A cel or a hover
                // control can change underneath a stationary mouse.
                long nowProbeMs = NowMs();
                if (!syncFirstEntry && !_nativeStrolling && relTopX == _lastProbeMouseX &&
                    relTopY == _lastProbeMouseY && nowProbeMs - _probeHitLastSent < 80) return;
                bool syncHit = CheckSyncAlphaMask(relTopX, relTopY, f.Width / scale, f.Height / scale);
                if (syncFirstEntry)
                {
                    SetWinIgnoresMouse(!syncHit);
                }
                else if (_lastIgnoresMouse && syncHit)
                {
                    // Instant 0ms synchronous wake-up when cursor moves from transparent margin onto Hakimi's opaque body
                    SetWinIgnoresMouse(false);
                }
                if (_probeHitPending && nowProbeMs - _probeHitLastSent > 320)
                {
                    _probeHitPending = false;
                }
                if (!_probeHitPending && nowProbeMs - _probeHitLastAt >= 18 && _petWv != null)
                {
                    _probeHitLastAt = nowProbeMs;
                    _probeHitLastSent = nowProbeMs;
                    _lastProbeMouseX = relTopX;
                    _lastProbeMouseY = relTopY;
                    _probeHitPending = true;
                    try
                    {
                        _petWv.ExecuteScript(
                            "window.__petNativeProbe ? window.__petNativeProbe(" +
                            relTopX.ToString("F1", CultureInfo.InvariantCulture) + "," +
                            relTopY.ToString("F1", CultureInfo.InvariantCulture) + ") : -1",
                            _probeExecHandler
                        );
                    }
                    catch
                    {
                        _probeHitPending = false;
                    }
                }
            }
            catch { }
        }

        private bool FindAntigravityMainWindow(out IntPtr bestHwnd, out RECT bestRect, out HashSet<uint> agyPids)
        {
            bestHwnd = IntPtr.Zero;
            bestRect = new RECT();
            long now = NowMs();

            // Window selection and process discovery have different lifetimes. Check
            // ownership on every cache hit (HWNDs can be recycled), and refresh bounds
            // immediately even while the PID set is cached.
            IntPtr foreground = Native.GetForegroundWindow();
            bool sameForeground = foreground == _cachedAgyForeground;
            _cachedAgyForeground = foreground;
            long age = now - _cachedAgyScanAt;
            bool fresh = _cachedAgyScanAt > 0 && sameForeground && age >= 0 && age < (_cachedAgyPids.Count == 0 ? 800 : 3500);
            if (!fresh)
            {
                var next = new HashSet<uint>();
                try
                {
                    foreach (var p in Process.GetProcessesByName("Antigravity"))
                    {
                        try { next.Add((uint)p.Id); } catch { }
                        finally { p.Dispose(); }
                    }
                    _cachedAgyPids = next;
                    _cachedAgyScanAt = now;
                }
                catch { }
            }
            agyPids = _cachedAgyPids;
            if (agyPids.Count == 0)
            {
                _cachedAgyHwnd = IntPtr.Zero;
                return false;
            }
            if (fresh && _cachedAgyHwnd != IntPtr.Zero && Native.IsWindowVisible(_cachedAgyHwnd) &&
                !Native.IsIconic(_cachedAgyHwnd))
            {
                uint owner;
                Native.GetWindowThreadProcessId(_cachedAgyHwnd, out owner);
                RECT cr;
                if (agyPids.Contains(owner) &&
                    (Native.DwmGetWindowAttribute(_cachedAgyHwnd, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out cr, Marshal.SizeOf(typeof(RECT))) == 0 ||
                    Native.GetWindowRect(_cachedAgyHwnd, out cr)) && cr.Width >= 360 && cr.Height >= 260)
                {
                    bestHwnd = _cachedAgyHwnd;
                    bestRect = cr;
                    return true;
                }
            }

            IntPtr foundHwnd = IntPtr.Zero;
            RECT foundRect = new RECT();
            long bestArea = 0;
            HashSet<uint> pidsLocal = agyPids;

            Native.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                try
                {
                    if (!Native.IsWindowVisible(hWnd) || Native.IsIconic(hWnd)) return true;
                    if (Native.GetWindow(hWnd, Native.GW_OWNER) != IntPtr.Zero) return true;
                    uint pid;
                    Native.GetWindowThreadProcessId(hWnd, out pid);
                    if (!pidsLocal.Contains(pid)) return true;
                    RECT r;
                    if (Native.DwmGetWindowAttribute(hWnd, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0)
                    {
                        if (!Native.GetWindowRect(hWnd, out r)) return true;
                    }
                    if (r.Width < 360 || r.Height < 260) return true;
                    long area = (long)r.Width * r.Height;
                    if (area > bestArea)
                    {
                        bestArea = area;
                        foundHwnd = hWnd;
                        foundRect = r;
                    }
                }
                catch { }
                return true;
            }, IntPtr.Zero);

            bestHwnd = foundHwnd;
            bestRect = foundRect;
            _cachedAgyHwnd = foundHwnd;
            return foundHwnd != IntPtr.Zero;
        }

        private static string GetWindowTitleSafe(IntPtr hWnd)
        {
            try
            {
                int len = Native.GetWindowTextLength(hWnd);
                if (len <= 0 || len > 512) return "";
                var sb = new StringBuilder(len + 1);
                Native.GetWindowText(hWnd, sb, sb.Capacity);
                return sb.ToString();
            }
            catch { return ""; }
        }

        private static string GetWindowClassSafe(IntPtr hWnd)
        {
            try
            {
                var sb = new StringBuilder(128);
                int n = Native.GetClassName(hWnd, sb, sb.Capacity);
                return n > 0 ? sb.ToString() : "";
            }
            catch { return ""; }
        }

        private static HashSet<uint> GetAntigravityPids()
        {
            var pids = new HashSet<uint>();
            try
            {
                foreach (var p in Process.GetProcessesByName("Antigravity"))
                {
                    try { pids.Add((uint)p.Id); } catch { }
                    finally { p.Dispose(); }
                }
            }
            catch { }
            return pids;
        }

        private void PruneTrayHiddenAgyHwnds()
        {
            for (int i = _trayHiddenAgyHwnds.Count - 1; i >= 0; i--)
            {
                IntPtr h = _trayHiddenAgyHwnds[i];
                if (h == IntPtr.Zero || !Native.IsWindow(h) || Native.IsWindowVisible(h))
                {
                    _trayHiddenAgyHwnds.RemoveAt(i);
                }
            }
        }

        private bool HasTrayHiddenAntigravityWindow()
        {
            PruneTrayHiddenAgyHwnds();
            if (_trayHiddenAgyHwnds.Count > 0) return true;
            // Fallback discovery after host hot-restart: check if any hidden top-level Chrome_WidgetWin_1 Antigravity window exists
            var pids = GetAntigravityPids();
            if (pids.Count == 0) return false;
            bool foundVisible = false;
            bool foundHidden = false;
            Native.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                try
                {
                    if (Native.GetWindow(hWnd, Native.GW_OWNER) != IntPtr.Zero) return true;
                    uint pid;
                    Native.GetWindowThreadProcessId(hWnd, out pid);
                    if (!pids.Contains(pid)) return true;
                    if (Native.IsWindowVisible(hWnd))
                    {
                        if (Native.GetWindowTextLength(hWnd) > 0) foundVisible = true;
                        return true;
                    }
                    if (!foundHidden && Native.GetWindowTextLength(hWnd) > 0 &&
                        string.Equals(GetWindowClassSafe(hWnd), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                    {
                        foundHidden = true;
                    }
                }
                catch { }
                return true;
            }, IntPtr.Zero);
            return !foundVisible && foundHidden;
        }

        private bool HideAntigravityWindowToTray(string matchTitle, bool showBalloon, long seq)
        {
            if (seq > 0 && seq <= _lastHandledAgyTraySeq) return false;
            if (seq > _lastHandledAgyTraySeq) _lastHandledAgyTraySeq = seq;

            var pids = GetAntigravityPids();
            if (pids.Count == 0) return false;

            string wantTitle = (matchTitle ?? "").Trim();
            IntPtr exactHwnd = IntPtr.Zero;
            IntPtr fgHwnd = Native.GetForegroundWindow();
            IntPtr fgMatchHwnd = IntPtr.Zero;
            IntPtr largestHwnd = IntPtr.Zero;
            long largestArea = 0;

            Native.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                try
                {
                    if (!Native.IsWindowVisible(hWnd)) return true;
                    if (Native.GetWindow(hWnd, Native.GW_OWNER) != IntPtr.Zero) return true;
                    uint pid;
                    Native.GetWindowThreadProcessId(hWnd, out pid);
                    if (!pids.Contains(pid)) return true;
                    string wt = GetWindowTitleSafe(hWnd);
                    if (!string.IsNullOrEmpty(wantTitle) && string.Equals(wt, wantTitle, StringComparison.Ordinal))
                    {
                        exactHwnd = hWnd;
                        return false;
                    }
                    if (hWnd == fgHwnd) fgMatchHwnd = hWnd;
                    RECT r;
                    if (Native.DwmGetWindowAttribute(hWnd, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0)
                    {
                        if (!Native.GetWindowRect(hWnd, out r)) return true;
                    }
                    if (r.Width < 360 || r.Height < 260) return true;
                    long area = (long)r.Width * r.Height;
                    if (area > largestArea)
                    {
                        largestArea = area;
                        largestHwnd = hWnd;
                    }
                }
                catch { }
                return true;
            }, IntPtr.Zero);

            IntPtr target = exactHwnd != IntPtr.Zero ? exactHwnd : (fgMatchHwnd != IntPtr.Zero ? fgMatchHwnd : largestHwnd);
            if (target == IntPtr.Zero || !Native.IsWindow(target)) return false;

            Native.ShowWindow(target, Native.SW_HIDE);
            PruneTrayHiddenAgyHwnds();
            if (!_trayHiddenAgyHwnds.Contains(target)) _trayHiddenAgyHwnds.Add(target);
            Log("Minimized Antigravity window to Windows system tray (hwnd=" + target + ").");
            UpdateTrayMenuText();
            _agyCoverForeground = IntPtr.Zero;
            _agyCoverCheckedAt = 0;
            SyncAgyCoverage();

            if (showBalloon && _trayIcon != null)
            {
                _lastTrayBalloonKind = "tray_minimized";
                string bTitle = PickLang(
                    "Antigravity 已最小化到系统托盘",
                    "Antigravity 已最小化到系統匣",
                    "Antigravity Minimized to System Tray",
                    "Antigravity をシステムトレイへ最小化しました",
                    "Antigravity가 시스템 트레이로 최소화되었습니다"
                );
                string bText = PickLang(
                    "正在后台安静运行 · 点击右下角哈基米星标图标或双击桌宠即可随时恢复 ✨",
                    "正在背景安靜執行 · 點擊右下角哈基米星標圖示或雙擊桌寵即可隨時恢復 ✨",
                    "Running in background · Click the Hakimi tray icon or double-click the pet anytime to restore ✨",
                    "バックグラウンドで実行中 · トレイのハキミ星アイコンをクリック、またはペットをダブルクリックで復帰 ✨",
                    "백그라운드에서 실행 중 · 트레이의 하키미 아이콘 클릭 또는 펫 더블클릭으로 언제든 복원 ✨"
                );
                try { _trayIcon.ShowBalloonTip(5000, bTitle, bText, ToolTipIcon.Info); } catch { }
            }
            return true;
        }

        private void RestoreAllTrayHiddenAntigravityWindows()
        {
            try
            {
                PruneTrayHiddenAgyHwnds();
                var list = new List<IntPtr>(_trayHiddenAgyHwnds);
                _trayHiddenAgyHwnds.Clear();
                foreach (IntPtr h in list)
                {
                    if (h != IntPtr.Zero && Native.IsWindow(h))
                    {
                        Native.ShowWindow(h, Native.SW_SHOW);
                        if (Native.IsIconic(h)) Native.ShowWindow(h, Native.SW_RESTORE);
                    }
                }
                if (list.Count > 0 && !_internalDisposing)
                {
                    _agyCoverForeground = IntPtr.Zero;
                    _agyCoverCheckedAt = 0;
                    SyncAgyCoverage();
                }
            }
            catch { }
        }

        private bool FindAntigravityWindowForFocus(out IntPtr targetHwnd, out uint targetPid, out bool isMinimized, out bool wasHiddenInTray)
        {
            targetHwnd = IntPtr.Zero;
            targetPid = 0;
            isMinimized = false;
            wasHiddenInTray = false;
            var pids = GetAntigravityPids();
            if (pids.Count == 0) return false;

            // 1) First check windows explicitly minimized to system tray (most recent first)
            PruneTrayHiddenAgyHwnds();
            for (int i = _trayHiddenAgyHwnds.Count - 1; i >= 0; i--)
            {
                IntPtr hh = _trayHiddenAgyHwnds[i];
                uint hPid;
                Native.GetWindowThreadProcessId(hh, out hPid);
                if (pids.Contains(hPid))
                {
                    targetHwnd = hh;
                    targetPid = hPid;
                    isMinimized = Native.IsIconic(hh);
                    wasHiddenInTray = true;
                    return true;
                }
            }

            IntPtr visibleBest = IntPtr.Zero;
            uint visiblePid = 0;
            long visibleArea = 0;
            IntPtr iconicBest = IntPtr.Zero;
            uint iconicPid = 0;
            int iconicTitleLen = -1;
            IntPtr hiddenFallback = IntPtr.Zero;
            uint hiddenPid = 0;
            int hiddenTitleLen = -1;

            Native.EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                try
                {
                    if (Native.GetWindow(hWnd, Native.GW_OWNER) != IntPtr.Zero) return true;
                    uint pid;
                    Native.GetWindowThreadProcessId(hWnd, out pid);
                    if (!pids.Contains(pid)) return true;

                    if (!Native.IsWindowVisible(hWnd))
                    {
                        int hLen = Native.GetWindowTextLength(hWnd);
                        if (hLen > hiddenTitleLen && hLen > 0 &&
                            string.Equals(GetWindowClassSafe(hWnd), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                        {
                            hiddenTitleLen = hLen;
                            hiddenFallback = hWnd;
                            hiddenPid = pid;
                        }
                        return true;
                    }

                    if (Native.IsIconic(hWnd))
                    {
                        int tlen = Native.GetWindowTextLength(hWnd);
                        if (tlen > iconicTitleLen)
                        {
                            iconicTitleLen = tlen;
                            iconicBest = hWnd;
                            iconicPid = pid;
                        }
                        return true;
                    }

                    RECT r;
                    if (Native.DwmGetWindowAttribute(hWnd, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0)
                    {
                        if (!Native.GetWindowRect(hWnd, out r)) return true;
                    }
                    if (r.Width < 360 || r.Height < 260) return true;
                    long area = (long)r.Width * r.Height;
                    if (area > visibleArea)
                    {
                        visibleArea = area;
                        visibleBest = hWnd;
                        visiblePid = pid;
                    }
                }
                catch { }
                return true;
            }, IntPtr.Zero);

            if (visibleBest != IntPtr.Zero)
            {
                targetHwnd = visibleBest;
                targetPid = visiblePid;
                isMinimized = false;
                return true;
            }
            if (iconicBest != IntPtr.Zero)
            {
                targetHwnd = iconicBest;
                targetPid = iconicPid;
                isMinimized = true;
                return true;
            }
            if (hiddenFallback != IntPtr.Zero)
            {
                targetHwnd = hiddenFallback;
                targetPid = hiddenPid;
                isMinimized = Native.IsIconic(hiddenFallback);
                wasHiddenInTray = true;
                return true;
            }
            return false;
        }

        private string FocusAntigravityMainWindow()
        {
            IntPtr agyHwnd;
            uint agyPid;
            bool wasIconic;
            bool wasHiddenInTray;
            if (!FindAntigravityWindowForFocus(out agyHwnd, out agyPid, out wasIconic, out wasHiddenInTray) || agyHwnd == IntPtr.Zero)
            {
                return "not_found";
            }
            try
            {
                Native.AllowSetForegroundWindow((int)agyPid);
            }
            catch { }

            if (wasHiddenInTray)
            {
                _lastTrayRestoreAgyMs = NowMs();
                Native.ShowWindow(agyHwnd, Native.SW_SHOW);
                _trayHiddenAgyHwnds.Remove(agyHwnd);
                if (wasIconic || Native.IsIconic(agyHwnd)) Native.ShowWindow(agyHwnd, Native.SW_RESTORE);
                UpdateTrayMenuText();
                _agyCoverForeground = IntPtr.Zero;
                _agyCoverCheckedAt = 0;
                SyncAgyCoverage();
            }
            else if (wasIconic)
            {
                Native.ShowWindow(agyHwnd, Native.SW_RESTORE);
            }
            else
            {
                Native.ShowWindow(agyHwnd, Native.SW_SHOW);
            }

            uint myTid = Native.GetCurrentThreadId();
            IntPtr fgHwnd = Native.GetForegroundWindow();
            uint dummyPid;
            uint fgTid = fgHwnd != IntPtr.Zero ? Native.GetWindowThreadProcessId(fgHwnd, out dummyPid) : 0;
            uint targetTid = Native.GetWindowThreadProcessId(agyHwnd, out dummyPid);
            bool attachedFg = false;
            bool attachedTarget = false;
            bool fgCallOk = false;
            try
            {
                if (fgTid != 0 && fgTid != myTid) attachedFg = Native.AttachThreadInput(myTid, fgTid, true);
                if (targetTid != 0 && targetTid != myTid && targetTid != fgTid) attachedTarget = Native.AttachThreadInput(myTid, targetTid, true);
                Native.BringWindowToTop(agyHwnd);
                fgCallOk = Native.SetForegroundWindow(agyHwnd);
            }
            catch { }
            finally
            {
                try { if (attachedTarget) Native.AttachThreadInput(myTid, targetTid, false); } catch { }
                try { if (attachedFg) Native.AttachThreadInput(myTid, fgTid, false); } catch { }
            }

            bool stillIconic = Native.IsIconic(agyHwnd);
            IntPtr nowFg = Native.GetForegroundWindow();
            uint nowFgPid = 0;
            if (nowFg != IntPtr.Zero) Native.GetWindowThreadProcessId(nowFg, out nowFgPid);
            bool verifiedFg = !stillIconic && (nowFg == agyHwnd || (nowFgPid != 0 && nowFgPid == agyPid));

            if (_isShowingOnScreen && _petWin != null && _petWin.IsHandleCreated)
            {
                Native.SetWindowPos(_petWin.Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
            }
            if (!verifiedFg)
            {
                Log("FocusAntigravityMainWindow unverified: fgCallOk=" + fgCallOk + ", stillIconic=" + stillIconic);
                return "denied";
            }
            return (wasHiddenInTray || wasIconic) ? "restored" : "focused";
        }

        private void PositionPanelNearPet()
        {
            if (!_petWin.IsHandleCreated || !_panelWin.IsHandleCreated) return;
            RECT cur;
            if (!Native.GetWindowRect(_petWin.Handle, out cur)) return;
            double scale = Native.GetDpiScale(_petWin.Handle);
            int pW = ScalePx(PANEL_W, scale);
            int pH = ScalePx(PANEL_H, scale);
            int pad8 = ScalePx(8, scale);
            int padX = ScalePx(PANEL_PAD_X, scale);
            int padT = ScalePx(PANEL_PAD_T, scale);
            int padB = ScalePx(PANEL_PAD_B, scale);
            RECT wa = Native.GetWorkAreaForWindow(_petWin.Handle);

            int px = (int)Math.Round(cur.Left + (cur.Width - pW) / 2.0);
            int py = cur.Top - pH + padB; // Above pet

            if (px + pW - padX > wa.Right - pad8) px = wa.Right - pad8 - (pW - padX);
            if (px + padX < wa.Left + pad8) px = wa.Left + pad8 - padX;

            // Flip below pet if not enough room above (pet itself never jumps)
            if (py + padT < wa.Top + pad8)
            {
                int belowY = cur.Bottom - padT;
                if (belowY + pH - padB <= wa.Bottom - pad8) py = belowY;
                else py = wa.Top + pad8 - padT;
            }
            SetPanelWindowPhysicalRect(px, py, pW, pH);
        }

        private void SetPanelOpenState(bool open)
        {
            bool next = _isOrbMode ? false : open;
            _isPanelOpen = next;
            _lastStrollTickMs = _isPanelOpen ? 0 : NowMs();
            EvalPetJs("window.__petPanelOpenChanged && window.__petPanelOpenChanged(" + (_isPanelOpen ? "true" : "false") + ");");
            PostCompanion("/api/panel-state", "{\"open\":" + (next ? "true" : "false") + "}");
            if (_isPanelOpen)
            {
                if (!string.IsNullOrEmpty(_sideDockEdge) && !_sideDockPeeking)
                {
                    RECT cfPanel;
                    if (Native.GetWindowRect(_petWin.Handle, out cfPanel)) _sideDockAnimX = cfPanel.Left;
                    _sideDockPeeking = true;
                    _sideDockWaitCursorLeave = false;
                    _sideDockAnimActive = true;
                    _sideDockLastTickMs = NowMs();
                    UpdateFastTimerPace(true);
                    NotifySideDockState();
                }
                ShowPanelWindow();
            }
            else HidePanelWindow();
        }

        private void DockToAntigravity()
        {
            ClearSideDock();
            IntPtr agyHwnd = IntPtr.Zero;
            RECT agyRect = new RECT();
            HashSet<uint> agyPids = null;
            bool hasAgy = _boundToAgy && FindAntigravityMainWindow(out agyHwnd, out agyRect, out agyPids);
            double scale = Native.GetDpiScale(_petWin.Handle);
            int logW, logH;
            GetCurrentPetLogicalDims(out logW, out logH);
            int physW = ScalePx(logW, scale);
            int physH = ScalePx(logH, scale);
            int tx, ty;
            if (_boundToAgy && hasAgy)
            {
                tx = agyRect.Right - physW - ScalePx(6, scale);
                ty = agyRect.Bottom - physH - ScalePx(30, scale);
                _lastAgyRect = agyRect;
                _hasLastAgyRect = true;
            }
            else
            {
                RECT wa = Native.GetWorkAreaForWindow(_petWin.Handle);
                tx = wa.Right - physW - ScalePx(8, scale);
                ty = wa.Bottom - physH - ScalePx(34, scale);
            }
            if (!_isOrbMode) { _savedFullX = tx; _savedFullY = ty; }
            if (_hasSavedOrbPos)
            {
                _hasSavedOrbPos = false;
                PostCompanion("/api/pet-prefs", "{\"orbPosWin\":null}");
            }
            SetPetWindowPhysicalRect(tx, ty, physW, physH);
            if (_isPanelOpen) PositionPanelNearPet();
        }

        private void EnterOrbMode()
        {
            ClearSideDock();
            _nativeStrolling = false;
            _nativeStrollVx = 0;
            _nativeStrollVy = 0;
            if (_isPanelOpen) SetPanelOpenState(false);
            if (!_isOrbMode)
            {
                RECT cur;
                if (Native.GetWindowRect(_petWin.Handle, out cur))
                {
                    _savedFullX = cur.Left;
                    _savedFullY = cur.Top;
                    double scale = Native.GetDpiScale(_petWin.Handle);
                    int orbPhys = ScalePx(ORB_SIZE, scale);
                    int orbPad = ScalePx(14, scale);
                    int ox, oy;
                    if (_hasSavedOrbPos)
                    {
                        RECT owa = Native.GetWorkAreaForPoint(new POINT { X = _savedOrbX + orbPhys / 2, Y = _savedOrbY + orbPhys / 2 });
                        ox = Math.Max(owa.Left - orbPad, Math.Min(owa.Right - orbPhys + orbPad, _savedOrbX));
                        oy = Math.Max(owa.Top - orbPad, Math.Min(owa.Bottom - orbPhys + orbPad, _savedOrbY));
                    }
                    else
                    {
                        ox = _savedFullX + cur.Width - orbPhys + ScalePx(4, scale);
                        oy = _savedFullY + cur.Height - orbPhys + ScalePx(4, scale);
                    }
                    _isOrbMode = true;
                    SetPetWindowPhysicalRect(ox, oy, orbPhys, orbPhys);
                }
                else
                {
                    _isOrbMode = true;
                }
            }
            SetWinIgnoresMouse(false);
            ShowPetWindowNoActivate();
        }

        private void ExitOrbMode()
        {
            if (!_isOrbMode) return;
            _isOrbMode = false;
            double scale = Native.GetDpiScale(_petWin.Handle);
            int logW, logH;
            CalcPetLogicalDims(_savedSizeH, out logW, out logH);
            SetPetWindowPhysicalRect(_savedFullX, _savedFullY, ScalePx(logW, scale), ScalePx(logH, scale));
        }

        private void PostCompanionSync(string pathname, string jsonBody, int timeoutMs)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + pathname);
                req.Proxy = null;
                req.AllowAutoRedirect = false;
                req.Method = "POST";
                req.ContentType = "application/json";
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                byte[] data = Encoding.UTF8.GetBytes(jsonBody ?? "{}");
                req.ContentLength = data.Length;
                using (var s = req.GetRequestStream()) s.Write(data, 0, data.Length);
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK)
                        Log("WARN: " + pathname + " returned HTTP " + (int)resp.StatusCode + ".");
                }
            }
            catch (Exception ex) { Log("WARN: " + pathname + " failed during quit: " + ex.Message); }
        }

        private void QuitPetFromUser()
        {
            if (IsQuitting) return;
            _userQuitRequested = true;
            _petEnabledOverall = false;
            _isPetVisible = false;
            try
            {
                RestoreAllTrayHiddenAntigravityWindows();
                if (_isPanelOpen) SetPanelOpenState(false);
                HidePanelWindow();
                HidePetWindow();
                if (_trayIcon != null) _trayIcon.Visible = false;
            }
            catch { }
            Log("User requested pet quit; syncing visible=false (quitHost=true) to companion.");
            PostCompanionSync("/api/pet-toggle", "{\"visible\":false,\"quitHost\":true}", 900);
            Environment.ExitCode = 0;
            ExitThread();
        }

        private void PostCompanion(string pathname, string jsonBody)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + pathname);
                    req.Proxy = null;
                    req.Method = "POST";
                    req.ContentType = "application/json";
                    req.Timeout = 2500;
                    byte[] data = Encoding.UTF8.GetBytes(jsonBody ?? "{}");
                    req.ContentLength = data.Length;
                    using (var s = req.GetRequestStream()) s.Write(data, 0, data.Length);
                    using (var resp = req.GetResponse()) { }
                }
                catch { }
            });
        }

        private void TriggerEntrance(string reason)
        {
            string safe = (reason ?? "launch").Replace("\"", "");
            PostCompanion("/api/pet-entrance", "{\"reason\":\"" + safe + "\"}");
        }

        private void SyncPrefsFileVisibility()
        {
            try
            {
                string prefsPath = Path.Combine(_baseDir, "prefs.json");
                DateTime mtime = File.GetLastWriteTimeUtc(prefsPath);
                if (mtime == _lastPrefsWriteUtc || mtime.Year <= 1601) return;
                string raw = File.ReadAllText(prefsPath, Encoding.UTF8);
                var obj = _json.DeserializeObject(raw) as Dictionary<string, object>;
                if (obj == null) return;
                _lastPrefsWriteUtc = mtime;
                object v;
                if (obj.TryGetValue("language", out v) && v is string && !string.IsNullOrEmpty((string)v))
                {
                    _lang = (string)v;
                }
                if (obj.TryGetValue("bgEnabled", out v) && v is bool)
                {
                    _bgEnabled = (bool)v;
                }
                if (obj.TryGetValue("boundToAgy", out v) && v is bool)
                {
                    bool nextBound = (bool)v;
                    if (nextBound != _boundToAgy)
                    {
                        _boundToAgy = nextBound;
                        if (!string.IsNullOrEmpty(_sideDockEdge)) DockToSideEdge("clear");
                        else ClearSideDock();
                    }
                }
                if (obj.TryGetValue("autoExitWithAgy", out v) && v is bool)
                {
                    _autoExitWithAgy = (bool)v;
                }
                if (obj.TryGetValue("winCloseToTray", out v) && v is bool)
                {
                    _winCloseToTray = (bool)v;
                }
                if (obj.TryGetValue("winCloseAsk", out v) && v is bool)
                {
                    _winCloseAsk = (bool)v;
                }
                if (obj.TryGetValue("smoothMode", out v) && v is bool)
                {
                    _smoothMode = (bool)v;
                }
                if (obj.TryGetValue("petDockMode", out v) && v is string)
                {
                    string dm = (string)v;
                    _petDockMode = string.Equals(dm, "composer", StringComparison.OrdinalIgnoreCase) ? "composer" : "desktop";
                }
                if (obj.TryGetValue("bgEnabled", out v) && v is bool)
                {
                    _bgEnabled = (bool)v;
                }
                if (obj.TryGetValue("petVisible", out v) && v is bool)
                {
                    _petEnabledOverall = (bool)v;
                }
                if (obj.TryGetValue("gpuAcceleration", out v) && v is bool)
                {
                    bool nextGpu = (bool)v;
                    if (nextGpu != _gpuAcceleration)
                    {
                        _gpuAcceleration = nextGpu;
                        Log("GPU acceleration preference changed to " + (_gpuAcceleration ? "ON" : "OFF") + "; restarting host cleanly.");
                        ScheduleCleanSelfRestart("gpu-mode-toggle", true);
                        return;
                    }
                }
                bool nextFloat = ShouldFloatOnDesktop();
                object popObj;
                if (nextFloat && obj.TryGetValue("popOutAt", out popObj) && popObj is Dictionary<string, object>)
                {
                    var pop = (Dictionary<string, object>)popObj;
                    long popTs = 0;
                    object tsObj;
                    if (pop.TryGetValue("ts", out tsObj) && tsObj != null)
                    {
                        try { popTs = Convert.ToInt64(tsObj, CultureInfo.InvariantCulture); } catch { }
                    }
                    long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    if (popTs > _lastPopOutTs && (nowMs - popTs) < 5000)
                    {
                        _lastPopOutTs = popTs;
                        if (_nativeDragging)
                        {
                            UpdateTrayMenuText();
                            return;
                        }
                        _composerSnapCooldownUntil = NowMs() + 1400;
                        ClearSideDock();
                        object atCurObj;
                        if (pop.TryGetValue("atCursor", out atCurObj) && atCurObj is bool && (bool)atCurObj && _petWin != null)
                        {
                            Point ml = Cursor.Position;
                            int nx = ml.X - _petWin.Width / 2;
                            int ny = ml.Y - _petWin.Height / 2;
                            Rectangle wa = Screen.FromPoint(ml).WorkingArea;
                            nx = Math.Max(wa.Left, Math.Min(wa.Right - _petWin.Width, nx));
                            ny = Math.Max(wa.Top, Math.Min(wa.Bottom - _petWin.Height, ny));
                            _petWin.Location = new Point(nx, ny);
                            _savedFullX = nx;
                            _savedFullY = ny;
                        }
                        ApplyVisibility(true, false, true);
                        object openPanelObj;
                        if (pop.TryGetValue("openPanel", out openPanelObj) && openPanelObj is bool && (bool)openPanelObj)
                        {
                            SetPanelOpenState(true);
                        }
                        UpdateTrayMenuText();
                        return;
                    }
                }
                bool wantOrb = !nextFloat && !_petEnabledOverall && (_cdpStateKnown && !_cdpConnected);
                if (nextFloat != _isPetVisible || wantOrb != _isOrbMode)
                {
                    ApplyVisibility(nextFloat, wantOrb, nextFloat);
                }
                UpdateTrayMenuText();
            }
            catch { }
        }

        private void ApplyVisibility(bool visible, bool useOrb, bool playEntrance)
        {
            bool wasVisible = _isPetVisible;
            bool wasOrb = _isOrbMode;
            _isPetVisible = visible;
            if (_isPetVisible)
            {
                ExitOrbMode();
                _probeHitPending = false;
                _probeHitLastAt = 0;
                _wasInsideWin = false;
                ShowPetWindowNoActivate();
                if (playEntrance && (!wasVisible || wasOrb)) TriggerEntrance("summon");
            }
            else if (useOrb)
            {
                // Intentional switch to orb mode clears stale restart escalation while keeping glass refresh.
                _surfaceRecovery.ClearEscalation(false);
                EnterOrbMode();
            }
            else
            {
                // Intentional hide or dock-to-composer clears stale pending restart escalation.
                _surfaceRecovery.ClearEscalation(true);
                ClearSideDock();
                _dragArmed = false;
                _dragArmSawNativeBtnDown = false;
                _nativeDragging = false;
                _dragSawNativeBtnDown = false;
                _nativeStrolling = false;
                _nativeStrollVx = 0;
                _nativeStrollVy = 0;
                if (_isPanelOpen) SetPanelOpenState(false);
                ExitOrbMode();
                HidePetWindow();
            }
            UpdateTrayMenuText();
        }

        private static bool TryReadCompanionHealth(Dictionary<string, object> health, out int pid)
        {
            pid = 0;
            object value;
            if (health == null || !health.TryGetValue("ok", out value) || !(value is bool) || !(bool)value ||
                GetString(health, "platform") != "win32" ||
                !health.TryGetValue("version", out value) || string.IsNullOrWhiteSpace(value as string) ||
                !health.TryGetValue("cdpConnected", out value) || !(value is bool)) return false;
            string mode = GetString(health, "petHostMode");
            if (mode != "native" && mode != "embedded") return false;

            // Earlier releases served the same health document without a PID.
            if (!health.TryGetValue("pid", out value)) return true;
            if (!(value is int) || (int)value <= 0) return false;
            pid = (int)value;
            return true;
        }

        private bool ProbeCompanionHealth(int timeoutMs)
        {
            Dictionary<string, object> health;
            int pid;
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + _port + "/health");
                req.Proxy = null;
                req.AllowAutoRedirect = false;
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.Headers["X-Hakimi-Pet"] = _myPid.ToString(CultureInfo.InvariantCulture);
                // ReadWriteTimeout applies to each read separately. Bound the whole probe too.
                using (var deadline = new System.Threading.Timer(delegate { try { req.Abort(); } catch { } },
                    null, timeoutMs, Timeout.Infinite))
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    const int maxChars = 256 * 1024;
                    if (resp.StatusCode != HttpStatusCode.OK || resp.ContentLength > maxChars * 4) return false;
                    using (var sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        var body = new StringBuilder();
                        var buffer = new char[4096];
                        int count;
                        while ((count = sr.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            if (body.Length + count > maxChars) return false;
                            body.Append(buffer, 0, count);
                        }
                        health = new JavaScriptSerializer().DeserializeObject(body.ToString()) as Dictionary<string, object>;
                    }
                }
                if (!TryReadCompanionHealth(health, out pid) || pid == _myPid) return false;
            }
            catch (WebException ex)
            {
                if (ex.Response != null) ex.Response.Close();
                return false;
            }
            catch { return false; }

            if (IsQuitting) return false;
            if (pid != _companionPid)
            {
                if (pid > 0) Log("Adopted live companion PID=" + pid + " (previous PID=" + _companionPid + ").");
                else Log("Legacy companion health response has no PID. Clearing stale PID=" + _companionPid + ".");
                _companionPid = pid;
            }
            object autoExit;
            if (health.TryGetValue("autoExitWithAgy", out autoExit) && autoExit is bool)
                _autoExitWithAgy = (bool)autoExit;
            object wCloseTray;
            if (health.TryGetValue("winCloseToTray", out wCloseTray) && wCloseTray is bool)
                _winCloseToTray = (bool)wCloseTray;
            object wCloseAsk;
            if (health.TryGetValue("winCloseAsk", out wCloseAsk) && wCloseAsk is bool)
                _winCloseAsk = (bool)wCloseAsk;
            object trayCmdObj = null;
            health.TryGetValue("agyTrayCmd", out trayCmdObj);
            var trayCmdDict = trayCmdObj as Dictionary<string, object>;
            _healthFailCount = 0;
            _companionReviveConsecutiveFails = 0;
            _companionReviveCooldownUntilMs = 0;
            try
            {
                if (_petWin != null && _petWin.IsHandleCreated && !_petWin.IsDisposed)
                {
                    _petWin.BeginInvoke((Action)delegate
                    {
                        if (IsQuitting) return;
                        try
                        {
                            CheckAntigravityCdpAndNotify(health);
                            if (trayCmdDict != null)
                            {
                                long cmdSeq = (long)Math.Round(GetDouble(trayCmdDict, "seq", 0));
                                string cmdAct = GetString(trayCmdDict, "action");
                                string cmdTitle = GetString(trayCmdDict, "title");
                                bool cmdNotify = GetBool(trayCmdDict, "notify", true);
                                if (cmdSeq > _lastHandledAgyTraySeq)
                                {
                                    if (cmdAct == "hide") HideAntigravityWindowToTray(cmdTitle, cmdNotify, cmdSeq);
                                    else if (cmdAct == "restore")
                                    {
                                        _lastHandledAgyTraySeq = cmdSeq;
                                        FocusAntigravityMainWindow();
                                    }
                                }
                            }
                        }
                        catch (Exception ex) { Log("WARN: CDP status update failed: " + ex.Message); }
                    });
                }
            }
            catch (InvalidOperationException) { } // Window closed between the check and BeginInvoke.
            return true;
        }

        private bool HasRecentIntentionalShutdownMarker()
        {
            try
            {
                string markerPath = Path.Combine(_baseDir, ".companion-shutdown");
                if (!File.Exists(markerPath)) return false;
                long nowUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                long markerTs = 0;
                try
                {
                    string raw = File.ReadAllText(markerPath, Encoding.UTF8).Trim();
                    if (!string.IsNullOrEmpty(raw))
                    {
                        if (raw.StartsWith("{"))
                        {
                            var obj = new JavaScriptSerializer().DeserializeObject(raw) as Dictionary<string, object>;
                            object tsObj;
                            if (obj != null && obj.TryGetValue("ts", out tsObj) && tsObj != null)
                            {
                                markerTs = Convert.ToInt64(tsObj, CultureInfo.InvariantCulture);
                            }
                        }
                        else
                        {
                            long parsedTs;
                            if (long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedTs))
                            {
                                markerTs = parsedTs;
                            }
                        }
                    }
                }
                catch { }
                if (markerTs > 0 && Math.Abs(nowUnixMs - markerTs) <= 35000) return true;
                DateTime mtimeUtc = File.GetLastWriteTimeUtc(markerPath);
                if (Math.Abs((DateTime.UtcNow - mtimeUtc).TotalSeconds) <= 35.0) return true;
            }
            catch { }
            return false;
        }

        private bool IsAnyAntigravityRunning()
        {
            try
            {
                var procs = Process.GetProcessesByName("Antigravity");
                bool any = procs != null && procs.Length > 0;
                if (procs != null)
                {
                    foreach (var p in procs)
                    {
                        try { p.Dispose(); } catch { }
                    }
                }
                return any;
            }
            catch
            {
                return true; // Fail safe: do not falsely claim Antigravity exited
            }
        }

        private string ResolveNodeExecutable()
        {
            try
            {
                string[] candidates = new string[]
                {
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"nodejs\node.exe"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\nodejs\node.exe"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\DevCLI\node\node.exe"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".volta\bin\node.exe"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"nvm\current\node.exe")
                };
                for (int i = 0; i < candidates.Length; i++)
                {
                    if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i])) return candidates[i];
                }
            }
            catch { }
            return "node.exe";
        }

        private bool StopRecoveryIfRequested(bool checkAntigravity)
        {
            if (IsQuitting) return true;
            if (HasRecentIntentionalShutdownMarker())
                Log("Companion stopped intentionally. Closing pet host.");
            else if (checkAntigravity && _autoExitWithAgy && !IsAnyAntigravityRunning())
                Log("Companion exited with autoExitWithAgy=true and Antigravity closed. Closing pet host.");
            else
                return false;

            // SyncBindingTick runs on the UI thread and owns WinForms shutdown.
            _companionShutdown = true;
            return true;
        }

        private bool CompanionPortOccupied()
        {
            // An unresponsive HTTP server can still own the port. Starting another Node would
            // only create a duplicate. Never trust a stale/reused PID as proof of liveness.
            try
            {
                var properties = System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties();
                foreach (var ep in properties.GetActiveTcpListeners())
                {
                    if (ep.Port == _port && (ep.Address.Equals(IPAddress.Loopback) ||
                        ep.Address.Equals(IPAddress.Any) || ep.Address.Equals(IPAddress.IPv6Any))) return true;
                }
            }
            catch { }
            return false;
        }

        private Process StartCompanionRecovery(string exe, string args)
        {
            var psi = new ProcessStartInfo(exe, args);
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WorkingDirectory = _baseDir;
            psi.EnvironmentVariables["HAKIMI_PORT"] = _port.ToString(CultureInfo.InvariantCulture);
            psi.EnvironmentVariables["HAKIMI_WIN_WATCHDOG"] = "1";
            psi.EnvironmentVariables.Remove("HAKIMI_WIN_RESTART_COUNT");
            if (StopRecoveryIfRequested(true)) return null;
            return Process.Start(psi);
        }

        private bool TryReviveCompanion()
        {
            if (StopRecoveryIfRequested(true)) return false;
            string startPs1 = Path.Combine(_baseDir, "start-windows.ps1");
            if (File.Exists(startPs1))
            {
                bool timedOut = false;
                try
                {
                    using (var p = StartCompanionRecovery("powershell.exe",
                        "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" + startPs1 + "\" -CompanionOnly"))
                    {
                        if (p == null) return false;
                        var wait = Stopwatch.StartNew();
                        while (!p.WaitForExit(500))
                        {
                            if (StopRecoveryIfRequested(false)) return false;
                            if (wait.ElapsedMilliseconds >= 16000)
                            {
                                timedOut = true;
                                Log("WARN: start-windows.ps1 still running after 16s. Deferring direct fallback.");
                                break;
                            }
                        }
                        if (!timedOut && p.ExitCode != 0) Log("WARN: start-windows.ps1 exited with code=" + p.ExitCode);
                    }
                }
                catch (Exception ex)
                {
                    Log("WARN: start-windows.ps1 companion revival failed: " + ex.Message);
                }
                if (StopRecoveryIfRequested(false)) return false;
                if (ProbeCompanionHealth(2500)) return true;
                if (timedOut || CompanionPortOccupied()) return false;
            }

            string companionJs = Path.Combine(_baseDir, "loop-companion.mjs");
            if (!File.Exists(companionJs) || StopRecoveryIfRequested(true)) return false;
            using (var child = StartCompanionRecovery(ResolveNodeExecutable(), "\"" + companionJs + "\""))
            {
                if (child == null) return false;
                var wait = Stopwatch.StartNew();
                do
                {
                    bool exited = child.WaitForExit(350);
                    if (StopRecoveryIfRequested(false)) return false;
                    if (ProbeCompanionHealth(1500)) return true;
                    if (exited)
                    {
                        Log("WARN: Direct node.exe companion exited with code=" + child.ExitCode);
                        return false;
                    }
                }
                while (wait.ElapsedMilliseconds < 10000);
            }
            return false;
        }

        private bool CanAttemptRecovery(long now)
        {
            if (now < _companionReviveCooldownUntilMs) return false;
            _companionReviveHistory.RemoveAll(delegate(long attempt) { return now - attempt >= 600000; });
            int count = _companionReviveHistory.Count;
            return count < 5 && (count == 0 || now - _companionReviveHistory[count - 1] >= 15000);
        }

        private void CheckCompanionWorker()
        {
            if (IsQuitting || ProbeCompanionHealth(2500)) return;
            if (StopRecoveryIfRequested(false)) return;
            if (++_healthFailCount < 3) return;
            long now = _watchdogClock.ElapsedMilliseconds;
            if (CompanionPortOccupied() || StopRecoveryIfRequested(true) || !CanAttemptRecovery(now)) return;

            _companionReviveHistory.Add(now);
            Log("Companion unreachable (last PID=" + _companionPid + "). Attempting automatic revival (#" +
                _companionReviveHistory.Count + "/5).");
            bool revived = false;
            try { revived = TryReviveCompanion(); }
            catch (Exception ex) { Log("WARN: Companion revival failed: " + ex.Message); }
            if (StopRecoveryIfRequested(false)) return;
            if (revived)
            {
                Log("Companion revived automatically (pid=" + _companionPid + ").");
                return;
            }

            _companionReviveConsecutiveFails++;
            Log("WARN: Companion auto-revival failed (consecutive=" + _companionReviveConsecutiveFails + "/3).");
            if (_companionReviveConsecutiveFails >= 3)
            {
                // Keep the pet and health checks alive while waiting out the cooldown.
                _companionReviveCooldownUntilMs = _watchdogClock.ElapsedMilliseconds + 600000;
                _companionReviveConsecutiveFails = 0;
                Log("WARN: Pausing automatic revival for 10 minutes. Continuing health probes.");
            }
        }

        // Windows 8+ keeps composition enabled. A DWM crash need not deliver
        // WM_DWMCOMPOSITIONCHANGED. Use the serialized health worker to notice a
        // replacement in our logon session, normally with just one kernel call.
        private void CheckSessionDwm()
        {
            uint session;
            if (!Native.ProcessIdToSessionId(_myPid, out session)) return;
            uint cachedSession;
            // Periodically revalidate the executable in case the old PID was reused.
            long now = _watchdogClock.ElapsedMilliseconds;
            long checkedAt = Interlocked.Read(ref _dwmPidCheckedAt);
            if (_sessionDwmPid != 0 && checkedAt > 0 && now - checkedAt < 30000 &&
                Native.ProcessIdToSessionId(_sessionDwmPid, out cachedSession) && cachedSession == session) return;
            // Claim an atomic negative scan token; any concurrent invalidation sets
            // _dwmPidCheckedAt back to 0 so CompareExchange refuses stale publication.
            long scanToken = -Interlocked.Increment(ref _dwmScanSeq);
            Interlocked.Exchange(ref _dwmPidCheckedAt, scanToken);
            uint current = 0;
            foreach (var process in Process.GetProcessesByName("dwm"))
            {
                using (process)
                {
                    try
                    {
                        if (process.SessionId == session) current = (uint)process.Id;
                    }
                    catch { }
                }
            }
            // Keep the previous PID across the gap between exit and replacement.
            if (current == 0)
            {
                Interlocked.CompareExchange(ref _dwmPidCheckedAt, 0, scanToken);
                return;
            }
            Interlocked.CompareExchange(ref _dwmPidCheckedAt, Math.Max(1L, now), scanToken);
            if (current == _sessionDwmPid) return;
            uint previous = _sessionDwmPid;
            if (previous != 0 && !IsQuitting)
            {
                if (_petWin == null || !_petWin.IsHandleCreated || _petWin.IsDisposed) return;
                _petWin.BeginInvoke((MethodInvoker)delegate
                {
                    if (IsQuitting) return;
                    Log("Session DWM changed PID " + previous + " -> " + current + ". Recovering transparent surfaces.");
                    _petVisRestoreRetries = 0;
                    _panelVisRestoreRetries = 0;
                    _surfaceRecovery.Queue(_watchdogClock.ElapsedMilliseconds, 1400, "dwm-composition-changed");
                    ArmDwmRecoverTimer();
                });
            }
            _sessionDwmPid = current;
        }

        private void CheckCompanionLiveness()
        {
            long now = _watchdogClock.ElapsedMilliseconds;
            if (IsQuitting || now - _lastHealthCheckMs < 3500 ||
                Interlocked.CompareExchange(ref _healthProbeInFlight, 1, 0) != 0) return;
            _lastHealthCheckMs = now;
            ThreadPool.QueueUserWorkItem(delegate
            {
                try { CheckSessionDwm(); } catch { }
                try { CheckCompanionWorker(); }
                catch (Exception ex) { Log("WARN: Companion health check failed: " + ex.Message); }
                finally { Interlocked.Exchange(ref _healthProbeInFlight, 0); }
            });
        }

        private void CheckAntigravityCdpAndNotify(Dictionary<string, object> health)
        {
            bool cdpOk = (bool)health["cdpConnected"];
            bool autoAttachOn = GetBool(health, "autoAttachTheme", true);
            string splashM = GetString(health, "splashMode");
            if (string.IsNullOrEmpty(splashM)) splashM = _splashMode;

            bool splashChanged = (_splashMode != splashM);
            _autoAttachTheme = autoAttachOn;
            _splashMode = splashM;
            ApplyCdpConnectionState(cdpOk);
            if (splashChanged) UpdateTrayMenuText();

            long curMs = NowMs();
            if (cdpOk || !_bgEnabled)
            {
                _noCdpFirstSeenMs = 0;
                if (cdpOk) _lastNotifiedNoCdpHwnd = IntPtr.Zero;
                return;
            }
            IntPtr agyHwnd;
            RECT agyRect;
            HashSet<uint> agyPids;
            bool hasAgyWin = FindAntigravityMainWindow(out agyHwnd, out agyRect, out agyPids);
            if (!hasAgyWin && (agyPids == null || agyPids.Count == 0))
            {
                _noCdpFirstSeenMs = 0;
                _lastNotifiedNoCdpHwnd = IntPtr.Zero;
            }
            if (!hasAgyWin) return;
            if (_noCdpFirstSeenMs == 0)
            {
                _noCdpFirstSeenMs = curMs;
                return;
            }
            // When autoAttachTheme is ON, give loop-companion ~18s to auto-relaunch silently before showing fallback balloon
            long notifyDelayMs = _autoAttachTheme ? 18000 : 8000;
            if (curMs - _noCdpFirstSeenMs >= notifyDelayMs &&
                agyHwnd != IntPtr.Zero &&
                agyHwnd != _lastNotifiedNoCdpHwnd &&
                curMs - _lastRelaunchReqMs > 18000 &&
                _trayIcon != null)
            {
                _lastNotifiedNoCdpHwnd = agyHwnd;
                string title = PickLang(
                    "哈基米主题未挂载（检测到 Antigravity 更新/普通启动）",
                    "哈基米主題未掛載（偵測到 Antigravity 更新/一般啟動）",
                    "Hakimi Theme Not Mounted (Antigravity Updated / Normal Launch)",
                    "ハキミテーマ未接続（Antigravity 更新/通常起動を検知）",
                    "하키미 테마 미연결 (Antigravity 업데이트/일반 실행 감지)"
                );
                string text = PickLang(
                    "点击此通知立即以主题模式重启 Antigravity，恢复 4K 壁纸与侧边栏按钮 ✨（也可随时右键右下角托盘星标启用）",
                    "點擊此通知立即以主題模式重啟 Antigravity，恢復 4K 桌布與側邊欄按鈕 ✨（也可隨時右鍵右下角系統匣星標啟用）",
                    "Click this notification to relaunch Antigravity in Theme Mode & restore 4K wallpaper + sidebar buttons ✨",
                    "この通知をクリックするとテーマモードで Antigravity を再起動し、4K壁紙とサイドバーボタンを復元します ✨",
                    "이 알림을 클릭하면 테마 모드로 Antigravity를 재시작하여 4K 배경과 사이드바 버튼을 복원합니다 ✨"
                );
                _lastTrayBalloonKind = "relaunch";
                _trayIcon.ShowBalloonTip(10000, title, text, ToolTipIcon.Info);
                Log("Shown no-CDP recovery balloon tip for Antigravity hwnd=" + agyHwnd);
            }
        }

        #region Can anybody see Antigravity?

        // Antigravity starts Chromium with occlusion tracking disabled, so its window keeps drawing at full rate behind
        // other windows. This walks the window stack from the top and subtracts everything opaque that lies above it.
        // The rules for "opaque" follow Chromium's own native_window_occlusion_tracker_win.cc.
        private readonly Dictionary<uint, bool> _agyPidCache = new Dictionary<uint, bool>();
        private long _agyPidCacheAt;
        private bool _agyCovered;
        private long _agyCoverPostedAt;
        private long _agyCoverCheckedAt;
        private IntPtr _agyCoverForeground;

        private bool IsAgyProcess(uint pid)
        {
            long now = NowMs();
            if (now - _agyPidCacheAt > 20000) { _agyPidCache.Clear(); _agyPidCacheAt = now; }
            bool hit;
            if (_agyPidCache.TryGetValue(pid, out hit)) return hit;
            hit = false;
            IntPtr h = Native.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if (h != IntPtr.Zero)
            {
                try
                {
                    var name = new StringBuilder(1024);
                    uint len = 1024;
                    hit = Native.QueryFullProcessImageName(h, 0, name, ref len) &&
                        name.ToString().EndsWith("\\Antigravity.exe", StringComparison.OrdinalIgnoreCase);
                }
                finally { Native.CloseHandle(h); }
            }
            _agyPidCache[pid] = hit;
            return hit;
        }

        private static bool TryGetVisibleBounds(IntPtr h, out RECT r)
        {
            if (Native.DwmGetWindowAttribute(h, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0 &&
                !Native.GetWindowRect(h, out r)) return false;
            return r.Width > 0 && r.Height > 0;
        }

        private static bool FillsItsMonitor(IntPtr h, RECT r)
        {
            var mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            IntPtr mon = Native.MonitorFromWindow(h, Native.MONITOR_DEFAULTTONEAREST);
            if (mon == IntPtr.Zero || !Native.GetMonitorInfo(mon, ref mi)) return false;
            return r.Left <= mi.rcMonitor.Left && r.Top <= mi.rcMonitor.Top && r.Right >= mi.rcMonitor.Right && r.Bottom >= mi.rcMonitor.Bottom;
        }

        private static bool HidesWhatIsBelow(IntPtr h, IntPtr foreground, RECT r)
        {
            long ex = Native.GetWindowLongPtr(h, Native.GWL_EXSTYLE).ToInt64();
            if ((ex & (Native.WS_EX_TRANSPARENT | Native.WS_EX_TOOLWINDOW)) != 0) return false;
            if ((ex & Native.WS_EX_LAYERED) != 0)
            {
                uint key, flags; byte alpha;
                if (!Native.GetLayeredWindowAttributes(h, out key, out alpha, out flags)) return false;
                if ((flags & 1) != 0 || ((flags & 2) != 0 && alpha < 255)) return false;
            }
            RECT box;
            int rgnType = Native.GetWindowRgnBox(h, out box);
            // 0 = ERROR (no custom region = normal full rect), 1 = NULLREGION (empty), 2 = SIMPLEREGION (rect), 3 = COMPLEXREGION
            if (rgnType == 1 || rgnType == 3) return false;
            if (rgnType == 2 && (box.Left > 4 || box.Top > 4 || box.Right < r.Width - 4 || box.Bottom < r.Height - 4)) return false;
            long style = Native.GetWindowLongPtr(h, Native.GWL_STYLE).ToInt64();
            if ((style & Native.WS_CAPTION) == Native.WS_CAPTION) return true;
            // No title bar: menus, overlays, tooltips... only a game or a video in full screen really hides things.
            return h == foreground && FillsItsMonitor(h, r);
        }

        private static void Subtract(List<RECT> left, RECT c)
        {
            for (int i = left.Count - 1; i >= 0; i--)
            {
                RECT a = left[i];
                int l = Math.Max(a.Left, c.Left), t = Math.Max(a.Top, c.Top), r = Math.Min(a.Right, c.Right), b = Math.Min(a.Bottom, c.Bottom);
                if (l >= r || t >= b) continue;
                left.RemoveAt(i);
                AddPiece(left, a.Left, a.Top, a.Right, t);
                AddPiece(left, a.Left, b, a.Right, a.Bottom);
                AddPiece(left, a.Left, t, l, b);
                AddPiece(left, r, t, a.Right, b);
            }
        }

        private static void AddPiece(List<RECT> list, int l, int t, int r, int b)
        {
            if (r - l < 12 || b - t < 12) return; // slivers from rounded corners and shadows
            list.Add(new RECT { Left = l, Top = t, Right = r, Bottom = b });
        }

        private bool ComputeAgyCovered(IntPtr foreground)
        {
            var covers = new List<RECT>();
            bool sawAgy = false, seen = false;
            int vx = Native.GetSystemMetrics(76), vy = Native.GetSystemMetrics(77); // SM_XVIRTUALSCREEN...
            int vr = vx + Native.GetSystemMetrics(78), vb = vy + Native.GetSystemMetrics(79);
            PruneTrayHiddenAgyHwnds();
            bool hasTrayHidden = _trayHiddenAgyHwnds.Count > 0;
            Native.EnumWindows(delegate(IntPtr h, IntPtr lp)
            {
                if (!Native.IsWindowVisible(h))
                {
                    if (!hasTrayHidden && Native.GetWindow(h, Native.GW_OWNER) == IntPtr.Zero &&
                        Native.GetWindowTextLength(h) > 0 &&
                        string.Equals(GetWindowClassSafe(h), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                    {
                        uint hPid;
                        Native.GetWindowThreadProcessId(h, out hPid);
                        if (IsAgyProcess(hPid)) hasTrayHidden = true;
                    }
                    return true;
                }
                if (Native.IsIconic(h)) return true;
                uint pid;
                Native.GetWindowThreadProcessId(h, out pid);
                if (pid == _myPid) return true;
                RECT r;
                if (!TryGetVisibleBounds(h, out r)) return true;
                int cloaked;
                bool isCloaked = Native.DwmGetWindowAttributeInt(h, Native.DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0;
                if (r.Width >= 360 && r.Height >= 260 && Native.GetWindow(h, Native.GW_OWNER) == IntPtr.Zero && IsAgyProcess(pid))
                {
                    sawAgy = true;
                    if (!isCloaked) // cloaked = on another virtual desktop
                    {
                        var rest = new List<RECT>();
                        AddPiece(rest, Math.Max(r.Left, vx), Math.Max(r.Top, vy), Math.Min(r.Right, vr), Math.Min(r.Bottom, vb));
                        for (int i = 0; i < covers.Count && rest.Count > 0; i++) Subtract(rest, covers[i]);
                        if (rest.Count > 0) { seen = true; return false; }
                    }
                }
                if (!isCloaked && HidesWhatIsBelow(h, foreground, r)) covers.Add(r);
                return true;
            }, IntPtr.Zero);
            return (sawAgy || hasTrayHidden) && !seen;
        }

        private void SyncAgyCoverage()
        {
            if (!_cdpConnected) { _agyCovered = false; return; }
            long now = NowMs();
            IntPtr fg = Native.GetForegroundWindow();
            if (fg == _agyCoverForeground && now - _agyCoverCheckedAt < (_agyCovered ? 300 : 1000)) return;
            _agyCoverForeground = fg;
            _agyCoverCheckedAt = now;
            bool covered = _hostPowerSuspended || ComputeAgyCovered(fg);
            // Changes go out at once. A covered window is confirmed every 15 s, because pages forget it after 45 s.
            if (covered == _agyCovered && (!covered || now - _agyCoverPostedAt < 15000)) return;
            _agyCovered = covered;
            _agyCoverPostedAt = now;
            PostCompanion("/api/agy-covered", "{\"covered\":" + (covered ? "true" : "false") + ",\"ts\":" + now.ToString(CultureInfo.InvariantCulture) + "}");
        }

        #endregion

        private void SyncBindingTick()
        {
            try
            {
                if (_companionShutdown)
                {
                    Environment.ExitCode = 9;
                    ExitThread();
                    return;
                }
                SyncPrefsFileVisibility();
                CheckCompanionLiveness();
                CheckWebViewMemoryWatchdog();
                SyncAgyCoverage();
                // Restore any controller hidden across minimize/COM failure, flush deferred
                // recovery after uncloak/uncover/panel-close, and resume pending DWM recovery.
                SyncPendingControllerVisibility();
                FlushDeferredPetRestartIfVisible();
                ArmDwmRecoverTimer();
                if (_nativeDragging || _hostPowerSuspended) return;

                if (!_boundToAgy)
                {
                    _dockedOnce = true;
                    if (_isPetVisible || _isOrbMode)
                    {
                        bool winHiddenExternally = _petWin.IsHandleCreated && !Native.IsWindowVisible(_petWin.Handle);
                        if (!_isShowingOnScreen || winHiddenExternally)
                        {
                            ShowPetWindowNoActivate();
                            if (_isPanelOpen) ShowPanelWindow();
                        }
                        else
                        {
                            // Keep pet topmost above other Windows apps only when foreground changes or every 4s (avoids 3Hz DWM z-order thrash)
                            IntPtr curFg = Native.GetForegroundWindow();
                            long nowTop = NowMs();
                            if (curFg != _lastTopmostFgHwnd || nowTop - _lastTopmostAssertAt >= 4000)
                            {
                                _lastTopmostFgHwnd = curFg;
                                _lastTopmostAssertAt = nowTop;
                                Native.SetWindowPos(_petWin.Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
                            }
                        }
                    }
                    else if (_isShowingOnScreen)
                    {
                        HidePetWindow();
                        HidePanelWindow();
                    }
                    return;
                }

                IntPtr agyHwnd;
                RECT agyRect;
                HashSet<uint> agyPids;
                bool hasAgyRect = FindAntigravityMainWindow(out agyHwnd, out agyRect, out agyPids);
                bool agyRunning = agyPids.Count > 0;

                if (agyRunning && hasAgyRect && !_dockedOnce)
                {
                    _dockedOnce = true;
                    DockToAntigravity();
                }

                IntPtr fgHwnd = Native.GetForegroundWindow();
                uint fgPid = 0;
                if (fgHwnd != IntPtr.Zero) Native.GetWindowThreadProcessId(fgHwnd, out fgPid);
                bool shouldBeVisible = agyRunning && hasAgyRect && (agyPids.Contains(fgPid) || fgPid == _myPid);

                if (!shouldBeVisible)
                {
                    if (_isShowingOnScreen)
                    {
                        HidePetWindow();
                        HidePanelWindow();
                    }
                    _lastAgyRunning = agyRunning;
                    return;
                }

                if (_hasLastAgyRect && hasAgyRect)
                {
                    int dLeft = agyRect.Left - _lastAgyRect.Left;
                    int dRight = agyRect.Right - _lastAgyRect.Right;
                    int dTop = agyRect.Top - _lastAgyRect.Top;
                    int dBottom = agyRect.Bottom - _lastAgyRect.Bottom;
                    if (Math.Abs(dLeft) >= 1 || Math.Abs(dRight) >= 1 || Math.Abs(dTop) >= 1 || Math.Abs(dBottom) >= 1)
                    {
                        RECT cur;
                        if (Native.GetWindowRect(_petWin.Handle, out cur))
                        {
                            int curCenterX = cur.Left + cur.Width / 2;
                            int curCenterY = cur.Top + cur.Height / 2;
                            int dxAnchor = curCenterX < _lastAgyRect.Left + _lastAgyRect.Width / 2 ? dLeft : dRight;
                            int dyAnchor = curCenterY < _lastAgyRect.Top + _lastAgyRect.Height / 2 ? dTop : dBottom;
                            int nx = cur.Left + dxAnchor;
                            int ny = cur.Top + dyAnchor;
                            if (!_isOrbMode && !string.IsNullOrEmpty(_sideDockEdge))
                            {
                                double scSync = Native.GetDpiScale(_petWin.Handle);
                                RECT waSync = Native.GetWorkAreaForWindow(_petWin.Handle);
                                int sMinX, sMaxX, sMinY, sMaxY;
                                GetIdePetBounds(agyRect, waSync, cur.Width, cur.Height, scSync, out sMinX, out sMaxX, out sMinY, out sMaxY);
                                nx = GetSideDockTargetX(_sideDockEdge, _sideDockPeeking, sMinX, sMaxX, cur.Width, cur.Height, scSync);
                                ny = Math.Max(sMinY, Math.Min(sMaxY, cur.Top + dyAnchor));
                                _sideDockAnimX = nx;
                            }
                            if (nx != cur.Left || ny != cur.Top) MovePetWindowOrigin(nx, ny);
                            _savedFullX = nx;
                            _savedFullY = ny;
                            if (_hasSavedOrbPos) { _savedOrbX += dxAnchor; _savedOrbY += dyAnchor; }
                            if (_hasStrollSub) { _strollSubX = nx; _strollSubY = ny; }
                            if (_isPanelOpen) PositionPanelNearPet();
                        }
                        _lastAgyRect = agyRect;
                    }
                }
                else if (hasAgyRect)
                {
                    _lastAgyRect = agyRect;
                    _hasLastAgyRect = true;
                }

                if (_isPetVisible || _isOrbMode)
                {
                    bool freshlyOpened = !_lastAgyRunning && agyRunning;
                    bool winHiddenExternallyBound = _petWin.IsHandleCreated && !Native.IsWindowVisible(_petWin.Handle);
                    if (!_isShowingOnScreen || winHiddenExternallyBound)
                    {
                        ShowPetWindowNoActivate();
                        if (_isPanelOpen) ShowPanelWindow();
                        if (freshlyOpened && _isPetVisible) TriggerEntrance("launch");
                    }
                }
                _lastAgyRunning = agyRunning;
            }
            catch { }
        }

        private static double GetDouble(Dictionary<string, object> d, string key, double defVal)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try
                {
                    double x = Convert.ToDouble(v, CultureInfo.InvariantCulture);
                    if (!double.IsNaN(x) && !double.IsInfinity(x)) return x;
                }
                catch { }
            }
            return defVal;
        }

        private static bool TryGetDouble(Dictionary<string, object> d, string key, out double val)
        {
            val = 0;
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                try
                {
                    double x = Convert.ToDouble(v, CultureInfo.InvariantCulture);
                    if (!double.IsNaN(x) && !double.IsInfinity(x)) { val = x; return true; }
                }
                catch { }
            }
            return false;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool defVal)
        {
            object v;
            if (d != null && d.TryGetValue(key, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                try { return Convert.ToBoolean(v, CultureInfo.InvariantCulture); } catch { }
            }
            return defVal;
        }

        private static string GetString(Dictionary<string, object> d, string key)
        {
            object v;
            return (d != null && d.TryGetValue(key, out v) && v != null) ? Convert.ToString(v, CultureInfo.InvariantCulture) : "";
        }

        private void OnWebMessage(string jsonStr)
        {
            try
            {
                var body = _json.DeserializeObject(jsonStr) as Dictionary<string, object>;
                if (body == null) return;
                string type = GetString(body, "type");
                if (string.IsNullOrEmpty(type)) return;

                double scale = Native.GetDpiScale(_petWin.Handle);

                if (_pendingReplaySideDockAfterRestart && (type == "alphaMask" || type == "setSize" || type == "setBound"))
                {
                    _pendingReplaySideDockAfterRestart = false;
                    if (!string.IsNullOrEmpty(_sideDockEdge)) NotifySideDockState(true, false);
                }

                if (type == "dragArm")
                {
                    if (_nativeDragging) return;
                    // Freeze any in-flight side-dock peek/tuck slide immediately so grab offset never drifts under the cursor
                    _sideDockAnimActive = false;
                    _sideDockWaitCursorLeave = false;
                    POINT dm;
                    Native.GetCursorPos(out dm);
                    double rawGrabX = 0, rawGrabY = 0, rawGrabTop = 0;
                    bool hasGrabX = TryGetDouble(body, "grabX", out rawGrabX);
                    bool hasGrabY = TryGetDouble(body, "grabY", out rawGrabY);
                    bool hasGrabTop = TryGetDouble(body, "grabTop", out rawGrabTop);
                    UpdateFastTimerPace(true);
                    _dragArmed = true;
                    _dragArmSawNativeBtnDown = IsLeftButtonDown();
                    _dragArmAtMs = NowMs();
                    _dragArmMouseX = dm.X;
                    _dragArmMouseY = dm.Y;
                    _dragArmGrabX = rawGrabX;
                    _dragArmGrabY = rawGrabY;
                    _dragArmGrabTop = rawGrabTop;
                    _dragArmHasGrab = hasGrabX && hasGrabY;
                    _dragArmHasGrabTop = hasGrabX && hasGrabTop;
                    SetWinIgnoresMouse(false);
                }
                else if (type == "dragDisarm")
                {
                    _dragArmed = false;
                    _dragArmSawNativeBtnDown = false;
                }
                else if (type == "dragStart")
                {
                    _dragArmed = false;
                    _dragArmSawNativeBtnDown = false;
                    if (_nativeDragging) return;
                    POINT dm;
                    Native.GetCursorPos(out dm);
                    double rawGrabX = 0, rawGrabY = 0, rawGrabTop = 0;
                    bool hasGrabX = TryGetDouble(body, "grabX", out rawGrabX);
                    bool hasGrabY = TryGetDouble(body, "grabY", out rawGrabY);
                    bool hasGrabTop = TryGetDouble(body, "grabTop", out rawGrabTop);
                    BeginNativeDrag(dm, scale, hasGrabX && hasGrabY, rawGrabX, rawGrabY, hasGrabX && hasGrabTop, rawGrabTop, false);
                }
                else if (type == "dragRelease")
                {
                    _dragArmed = false;
                    _dragArmSawNativeBtnDown = false;
                    FinishNativeDrag();
                }
                else if (type == "dragCancel")
                {
                    _dragArmed = false;
                    _dragArmSawNativeBtnDown = false;
                    _nativeDragging = false;
                    _dragSawNativeBtnDown = false;
                    _dragMagnetEdge = "";
                    if (!string.IsNullOrEmpty(_lastNotifiedDragMagnetEdge))
                    {
                        _lastNotifiedDragMagnetEdge = "";
                        EvalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('');");
                    }
                    _dragStartSideEdge = "";
                    _dragBrokeOutEdge = "";
                    _dragDetachedFromEdge = "";
                    if (!string.IsNullOrEmpty(_sideDockEdge))
                    {
                        RECT cfCancel;
                        if (Native.GetWindowRect(_petWin.Handle, out cfCancel)) _sideDockAnimX = cfCancel.Left;
                        _sideDockAnimActive = true;
                        _sideDockLastTickMs = NowMs();
                        UpdateFastTimerPace(true);
                    }
                    _dragVelX = 0;
                    _dragVelY = 0;
                    _hasDragActiveWa = false;
                    _hasDragSnapZone = false;
                    if (_dragNearComposer)
                    {
                        _dragNearComposer = false;
                        EvalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
                        PostCompanion("/api/composer-snap-hover", "{\"active\":false}");
                    }
                    _landCoastActive = false;
                    _landCoastVx = 0;
                    _hasLandCoastWa = false;
                }
                else if (type == "composerRect")
                {
                    object rObj;
                    if (body.TryGetValue("rect", out rObj) && rObj is Dictionary<string, object>)
                    {
                        var r = (Dictionary<string, object>)rObj;
                        bool vis = GetBool(r, "visible", true);
                        double rl, rt, rr, rb;
                        if (vis && TryGetDouble(r, "relLeft", out rl) && TryGetDouble(r, "relTop", out rt) &&
                            TryGetDouble(r, "relRight", out rr) && TryGetDouble(r, "relBottom", out rb) &&
                            rr > rl && rb > rt)
                        {
                            _compRelLeft = rl;
                            _compRelTop = rt;
                            _compRelRight = rr;
                            _compRelBottom = rb;
                            _compRectValid = true;
                        }
                        else
                        {
                            _compRectValid = false;
                        }
                    }
                }
                else if (type == "alphaMask")
                {
                    int mw = (int)GetDouble(body, "w", 0);
                    int mh = (int)GetDouble(body, "h", 0);
                    string mhex = GetString(body, "hex");
                    DecodeAlphaMaskHex(mw, mh, mhex);
                }
                else if (type == "probeHit")
                {
                    bool hit = GetBool(body, "hit", false);
                    _lastProbeMouseX = double.NaN;
                    _lastProbeMouseY = double.NaN;
                    _probeHitLastSent = 0;
                    if (!hit && _wasInsideWin && !_nativeDragging && !_dragArmed && !_isOrbMode && !_wandActive && !IsLeftButtonDown())
                    {
                        SetWinIgnoresMouse(true);
                    }
                }
                else if (type == "setWand")
                {
                    _wandActive = GetBool(body, "active", false);
                    if (_wandActive)
                    {
                        if (!string.IsNullOrEmpty(_sideDockEdge) && !_sideDockPeeking)
                        {
                            RECT cfWand;
                            if (Native.GetWindowRect(_petWin.Handle, out cfWand)) _sideDockAnimX = cfWand.Left;
                            _sideDockPeeking = true;
                            _sideDockWaitCursorLeave = false;
                            _sideDockAnimActive = true;
                            _sideDockLastTickMs = NowMs();
                            NotifySideDockState();
                        }
                        UpdateFastTimerPace(true);
                    }
                    _lastWandTickMs = 0;
                    if (!_wandActive)
                    {
                        _lastWandSentInside = false;
                        _lastWandSentNear = false;
                        _lastWandSentX = -9999;
                        _lastWandSentY = -9999;
                    }
                }
                else if (type == "strollState")
                {
                    bool stActive = GetBool(body, "active", false);
                    double stVx = GetDouble(body, "vx", 0);
                    double stVy = GetDouble(body, "vy", 0);
                    if (stActive && !_isPanelOpen && !_isOrbMode && !_nativeDragging && string.IsNullOrEmpty(_sideDockEdge) && (Math.Abs(stVx) > 0.1 || Math.Abs(stVy) > 0.1))
                    {
                        _nativeStrolling = true;
                    UpdateFastTimerPace(true);
                        _nativeStrollVx = stVx;
                        _nativeStrollVy = stVy;
                        _lastStrollTickMs = NowMs();
                    }
                    else
                    {
                        _nativeStrolling = false;
                        _nativeStrollVx = 0;
                        _nativeStrollVy = 0;
                    }
                }
                else if (type == "drag")
                {
                    double dx = GetDouble(body, "dx", 0);
                    double dy = GetDouble(body, "dy", 0);
                    RECT f;
                    if (!Native.GetWindowRect(_petWin.Handle, out f)) return;
                    RECT wa = Native.GetWorkAreaForWindow(_petWin.Handle);
                    int padX = _isOrbMode ? 0 : (int)Math.Round(f.Width * 0.28);
                    int minX = wa.Left - padX;
                    int maxX = wa.Right - f.Width + padX;
                    int minY = _isOrbMode ? wa.Top : (wa.Top - ScalePx(16, scale));
                    int maxY = _isOrbMode ? (wa.Bottom - f.Height) : (wa.Bottom - f.Height + ScalePx(24, scale));
                    int nx = Math.Max(minX, Math.Min(maxX, f.Left + ScalePx(dx, scale)));
                    int ny = Math.Max(minY, Math.Min(maxY, f.Top + ScalePx(dy, scale)));
                    MovePetWindowOrigin(nx, ny);
                    if (_isOrbMode) { _savedOrbX = nx; _savedOrbY = ny; _hasSavedOrbPos = true; }
                    else { _savedFullX = nx; _savedFullY = ny; }
                    _strollSubX = nx; _strollSubY = ny; _hasStrollSub = true;
                    if (_isPanelOpen) PositionPanelNearPet();
                }
                else if (type == "strollStep")
                {
                    if (_isPanelOpen || _isOrbMode || _nativeDragging) return;
                    double sdx = GetDouble(body, "dx", 0) * scale;
                    double sdy = GetDouble(body, "dy", 0) * scale;
                    RECT sf;
                    if (!Native.GetWindowRect(_petWin.Handle, out sf)) return;
                    RECT wa = Native.GetWorkAreaForWindow(_petWin.Handle);
                    int pad12 = ScalePx(12, scale);
                    int minXS = wa.Left + pad12;
                    int maxXS = Math.Max(minXS, wa.Right - sf.Width - pad12);
                    int minYS = wa.Top - ScalePx(16, scale);
                    int maxYS = wa.Bottom - sf.Height + ScalePx(24, scale);
                    if (!_hasStrollSub || Math.Abs(_strollSubX - sf.Left) > 3) _strollSubX = sf.Left;
                    _hasStrollSub = true;
                    double rawX = _strollSubX + sdx;
                    double rawY = sf.Top - sdy; // AppKit strollStep dy was +up
                    string hitSide = "";
                    if (sdx < 0 && rawX <= minXS) { rawX = minXS; hitSide = "left"; }
                    else if (sdx > 0 && rawX >= maxXS) { rawX = maxXS; hitSide = "right"; }
                    _strollSubX = rawX;
                    rawY = Math.Max(minYS, Math.Min(maxYS, rawY));
                    int snx = (int)Math.Round(rawX);
                    int sny = (int)Math.Round(rawY);
                    MovePetWindowOrigin(snx, sny);
                    _savedFullX = snx; _savedFullY = sny;
                    if (_isPanelOpen) PositionPanelNearPet();
                    if (hitSide.Length > 0) EvalPetJs("window.__petOnBoundary && window.__petOnBoundary('" + hitSide + "');");
                }
                else if (type == "floatOffset")
                {
                    if (_isOrbMode || _nativeDragging || !string.IsNullOrEmpty(_sideDockEdge)) return;
                    double offX = GetDouble(body, "x", 0);
                    double offY = GetDouble(body, "y", 0); // positive = UP
                    RECT ff;
                    if (!Native.GetWindowRect(_petWin.Handle, out ff)) return;
                    RECT wa = Native.GetWorkAreaForWindow(_petWin.Handle);
                    int pad40 = ScalePx(40, scale);
                    int pad12 = ScalePx(12, scale);
                    int fx = Math.Max(wa.Left - pad40, Math.Min(wa.Right - ff.Width + pad40, _savedFullX + ScalePx(offX, scale)));
                    int fy = Math.Max(wa.Top - pad12, Math.Min(wa.Bottom - ff.Height + pad12, _savedFullY - ScalePx(offY, scale)));
                    MovePetWindowOrigin(fx, fy);
                    if (_isPanelOpen) PositionPanelNearPet();
                }
                else if (type == "setSize")
                {
                    int targetSize = (int)Math.Round(GetDouble(body, "size", 240));
                    targetSize = Math.Max(180, Math.Min(340, targetSize));
                    if (targetSize == _savedSizeH) return;
                    _savedSizeH = targetSize;
                    if (_isOrbMode) return;
                    RECT cur;
                    if (!Native.GetWindowRect(_petWin.Handle, out cur)) return;
                    int logW, logH;
                    CalcPetLogicalDims(_savedSizeH, out logW, out logH);
                    int physW = ScalePx(logW, scale);
                    int physH = ScalePx(logH, scale);
                    int rx = (int)Math.Round(cur.Left + (cur.Width - physW) / 2.0);
                    int ry = cur.Bottom - physH; // Keep feet anchored on resize
                    _savedFullX = rx; _savedFullY = ry;
                    _strollSubX = rx; _strollSubY = ry; _hasStrollSub = true;
                    SetPetWindowPhysicalRect(rx, ry, physW, physH);
                    if (_isPanelOpen) PositionPanelNearPet();
                }
                else if (type == "panelToggle")
                {
                    SetPanelOpenState(!_isPanelOpen);
                }
                else if (type == "panel")
                {
                    SetPanelOpenState(GetBool(body, "open", false));
                }
                else if (type == "setBound")
                {
                    bool nextBound = GetBool(body, "bound", false);
                    if (nextBound != _boundToAgy)
                    {
                        _boundToAgy = nextBound;
                        if (!string.IsNullOrEmpty(_sideDockEdge)) DockToSideEdge("clear");
                        else ClearSideDock();
                    }
                    SyncBindingTick();
                }
                else if (type == "setSmoothMode")
                {
                    _smoothMode = GetBool(body, "smooth", false);
                }
                else if (type == "dockSideEdge")
                {
                    DockToSideEdge(GetString(body, "edge"));
                }
                else if (type == "dock")
                {
                    ClearSideDock();
                    _nativeStrolling = false;
                    _nativeStrollVx = 0;
                    _nativeStrollVy = 0;
                    RECT beforeF;
                    Native.GetWindowRect(_petWin.Handle, out beforeF);
                    DockToAntigravity();
                    RECT afterF;
                    Native.GetWindowRect(_petWin.Handle, out afterF);
                    _strollSubX = afterF.Left; _strollSubY = afterF.Top; _hasStrollSub = true;
                    double dxDock = (afterF.Left - beforeF.Left) / scale;
                    double dyDock = (afterF.Top - beforeF.Top) / scale;
                    int distDock = (int)Math.Round(Math.Sqrt(dxDock * dxDock + dyDock * dyDock));
                    EvalPetJs("window.__petOnDock && window.__petOnDock(" + distDock + ");");
                }
                else if (type == "focusAgy")
                {
                    int reqId = (int)Math.Round(GetDouble(body, "reqId", 0));
                    string focusStatus = FocusAntigravityMainWindow();
                    bool okFocus = focusStatus == "focused" || focusStatus == "restored";
                    EvalPetJs(
                        "window.__petOnFocusAgyResult && window.__petOnFocusAgyResult(" +
                        (okFocus ? "true" : "false") + ",'" + focusStatus + "'," +
                        reqId.ToString(CultureInfo.InvariantCulture) + ");"
                    );
                }
                else if (type == "hideAgyToTray")
                {
                    long seq = (long)Math.Round(GetDouble(body, "seq", 0));
                    string title = GetString(body, "title");
                    bool notify = GetBool(body, "notify", true);
                    HideAntigravityWindowToTray(title, notify, seq);
                }
                else if (type == "restoreAgyFromTray")
                {
                    long seq = (long)Math.Round(GetDouble(body, "seq", 0));
                    if (seq > _lastHandledAgyTraySeq) _lastHandledAgyTraySeq = seq;
                    FocusAntigravityMainWindow();
                }
                else if (type == "cdpStatus")
                {
                    ApplyCdpConnectionState(GetBool(body, "connected", false));
                }
                else if (type == "hide")
                {
                    string dm = GetString(body, "dockMode");
                    if (dm == "composer" || dm == "desktop") _petDockMode = dm;
                    if (body.ContainsKey("overallVisible")) _petEnabledOverall = GetBool(body, "overallVisible", _petEnabledOverall);
                    ApplyVisibility(false, GetBool(body, "orb", false), false);
                }
                else if (type == "show")
                {
                    string dm = GetString(body, "dockMode");
                    if (dm == "composer" || dm == "desktop") _petDockMode = dm;
                    if (body.ContainsKey("overallVisible")) _petEnabledOverall = GetBool(body, "overallVisible", true);
                    bool atCur = GetBool(body, "atCursor", false);
                    bool startDrag = GetBool(body, "startDrag", false);
                    if (atCur && _petWin != null)
                    {
                        ClearSideDock();
                        _composerSnapCooldownUntil = NowMs() + 1400;
                        Point ml = Cursor.Position;
                        double scShow = Native.GetDpiScale(_petWin.Handle);
                        RECT curShowWa = Native.GetWorkAreaForPoint(new POINT { X = ml.X, Y = ml.Y });
                        int bMinX, bMaxX, bMinY, bMaxY;
                        GetDesktopPetBounds(curShowWa, _petWin.Width, _petWin.Height, scShow, out bMinX, out bMaxX, out bMinY, out bMaxY);
                        if (_smoothMode && !(_boundToAgy && _hasLastAgyRect))
                        {
                            RECT lo = GetOutermostWorkAreaForSide(curShowWa, "left", ml.Y);
                            RECT ro = GetOutermostWorkAreaForSide(curShowWa, "right", ml.Y);
                            int ins = (int)Math.Round(_petWin.Width * 0.27);
                            bMinX = lo.Left - ins;
                            bMaxX = Math.Max(bMinX, ro.Right - _petWin.Width + ins);
                        }
                        int nx = Math.Max(bMinX, Math.Min(bMaxX, ml.X - _petWin.Width / 2));
                        int ny = Math.Max(bMinY, Math.Min(bMaxY, ml.Y - _petWin.Height / 2));
                        _petWin.Location = new Point(nx, ny);
                        _savedFullX = nx;
                        _savedFullY = ny;
                    }
                    ApplyVisibility(true, false, GetBool(body, "entrance", false));
                    if (startDrag && !_nativeDragging)
                    {
                        POINT dmCur;
                        Native.GetCursorPos(out dmCur);
                        BeginNativeDrag(dmCur, Native.GetDpiScale(_petWin.Handle), false, 0, 0, false, 0, false);
                    }
                }
                else if (type == "close")
                {
                    _petEnabledOverall = false;
                    ApplyVisibility(false, GetBool(body, "orb", false), false);
                    PostCompanion("/api/pet-visibility", "{\"visible\":false}");
                }
                else if (type == "quit")
                {
                    QuitPetFromUser();
                }
            }
            catch (Exception ex)
            {
                Log("OnWebMessage error: " + ex.Message);
            }
        }

        protected override void ExitThreadCore()
        {
            _internalDisposing = true;
            if (_userQuitRequested || _companionShutdown)
            {
                RestoreAllTrayHiddenAntigravityWindows();
            }
            Log("Exiting host (code=" + Environment.ExitCode + ", companion PID=" + _companionPid +
                ", userQuit=" + _userQuitRequested + ", companionShutdown=" + _companionShutdown + ").");
            try { SystemEvents.SessionSwitch -= OnSystemSessionSwitch; } catch { }
            try { SystemEvents.PowerModeChanged -= OnSystemPowerModeChanged; } catch { }
            try { _fastTimer.Stop(); } catch { }
            try { _bindTimer.Stop(); } catch { }
            try
            {
                if (_dwmRecoverTimer != null)
                {
                    _dwmRecoverTimer.Stop();
                    _dwmRecoverTimer.Dispose();
                    _dwmRecoverTimer = null;
                }
            }
            catch { }
            try
            {
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                    _trayIcon = null;
                }
            }
            catch { }
            try
            {
                if (_trayIconHandle != IntPtr.Zero)
                {
                    Native.DestroyIcon(_trayIconHandle);
                    _trayIconHandle = IntPtr.Zero;
                }
            }
            catch { }
            try { if (_petCtrl != null) _petCtrl.Close(); } catch { }
            try { if (_panelCtrl != null) _panelCtrl.Close(); } catch { }
            try { if (_petWin != null && !_petWin.IsDisposed) _petWin.Dispose(); } catch { }
            try { if (_panelWin != null && !_panelWin.IsDisposed) _panelWin.Dispose(); } catch { }
            base.ExitThreadCore();
        }
    }

    #endregion

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            WebRequest.DefaultWebProxy = null;
            Native.EnablePerMonitorDpi();

            int port = 19829;
            string envPort = Environment.GetEnvironmentVariable("HAKIMI_PORT");
            int parsedEnvPort;
            if (!string.IsNullOrEmpty(envPort) && int.TryParse(envPort, out parsedEnvPort) && parsedEnvPort > 0)
            {
                port = parsedEnvPort;
            }
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            int companionPid = 0;
            bool waitMutex = false;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--port" && i + 1 < args.Length)
                {
                    int p;
                    if (int.TryParse(args[++i], out p) && p > 0) port = p;
                }
                else if (args[i] == "--base-dir" && i + 1 < args.Length)
                {
                    string d = args[++i];
                    if (Directory.Exists(d)) baseDir = d;
                }
                else if (args[i] == "--companion-pid" && i + 1 < args.Length)
                {
                    int pid;
                    if (int.TryParse(args[++i], out pid) && pid > 0) companionPid = pid;
                }
                else if (args[i] == "--restart-wait")
                {
                    waitMutex = true;
                }
            }

            bool createdNew = false;
            Mutex mutex = null;
            int maxAttempts = waitMutex ? 60 : 1;
            for (int attempt = 0; attempt < maxAttempts; attempt++)
            {
                mutex = new Mutex(true, @"Local\AntigravityHakimiFloatingPetWin_" + port, out createdNew);
                if (createdNew) break;
                try { mutex.Close(); } catch { }
                mutex = null;
                if (attempt + 1 < maxAttempts) Thread.Sleep(100);
            }
            if (!createdNew || mutex == null) return 10; // Already running
            if (waitMutex) Thread.Sleep(200);

            using (mutex)
            {
                Native.timeBeginPeriod(1);
                try
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Application.Run(new HakimiPetApp(port, baseDir, companionPid));
                }
                finally
                {
                    Native.timeEndPeriod(1);
                    try { mutex.ReleaseMutex(); } catch { }
                }
            }
            return Environment.ExitCode;
        }
    }
}
