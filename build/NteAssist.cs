using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Automation;

// This helper never launches a supplied executable. Only the official CN
// launcher window can receive the single Play click.
internal static class NteAssist
{
    const int Manual = 2, AlreadyRunning = 3, Cancelled = 4, NotStarted = 5;
    const int MinimizeInactive = 7, Restore = 9;
    const uint MouseMove = 0x200, LeftDown = 0x201, LeftUp = 0x202;
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
    [DllImport("user32")] static extern bool ScreenToClient(IntPtr window, ref Point pt);
    [DllImport("user32")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32")] static extern bool PostMessage(IntPtr window, uint msg, IntPtr wp, IntPtr lp);
    [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("kernel32")] static extern IntPtr OpenProcess(int access, bool inherit, int id);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr handle, int flags, StringBuilder path, ref int size);

    static bool Owned(IntPtr window, int id)
    {
        int owner;
        return GetWindowThreadProcessId(window, out owner) != 0 && owner == id;
    }

    static Process Find(string path)
    {
        var processes = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(path));
        Process found = null;
        try {
            foreach (var p in processes) {
                try {
                    // Limited query access works even when the game is elevated.
                    var handle = OpenProcess(0x1000, false, p.Id);
                    if (handle == IntPtr.Zero) continue;
                    try {
                        int size = 1024;
                        var image = new StringBuilder(size);
                        if (QueryFullProcessImageName(handle, 0, image, ref size) &&
                            String.Equals(image.ToString(), path, StringComparison.OrdinalIgnoreCase)) {
                            found = p;
                            break;
                        }
                    } finally { CloseHandle(handle); }
                } catch (InvalidOperationException) { /* Process just exited. */ }
            }
            return found;
        } finally {
            foreach (var p in processes) if (p != found) p.Dispose();
        }
    }

    static bool Playing(string game)
    {
        using (var process = Find(game)) return process != null;
    }

    static bool Ready(IntPtr window, int id)
    {
        return Owned(window, id) && IsWindowVisible(window) && IsWindowEnabled(window) && !IsIconic(window);
    }

    static bool Click(Process launcher, Process parent, string game)
    {
        var window = launcher.MainWindowHandle;
        if (!Ready(window, launcher.Id) || launcher.MainWindowTitle != "异环启动器") return false;
        var root = AutomationElement.FromHandle(window);
        var buttons = root.FindAll(TreeScope.Descendants, new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
            new PropertyCondition(AutomationElement.NameProperty, "开始游戏")));
        if (buttons.Count != 1) return false;
        var button = buttons[0];
        var rect = button.Current.BoundingRectangle;
        if (button.Current.ProcessId != launcher.Id || !button.Current.IsEnabled || button.Current.IsOffscreen ||
            rect.IsEmpty || !root.Current.BoundingRectangle.Contains(rect) || rect.Width < 40 || rect.Height < 12)
            return false;

        // Qt exposes a button but Invoke() can return without starting the game.
        // Use its current physical bounds, never a saved coordinate or the system cursor.
        var pt = new Point { x = (int)(rect.Left + rect.Width / 2), y = (int)(rect.Top + rect.Height / 2) };
        if (!ScreenToClient(window, ref pt) || pt.x < 0 || pt.y < 0 || pt.x > 32767 || pt.y > 32767) return false;
        var position = new IntPtr((pt.y << 16) | pt.x);
        if (!PostMessage(window, MouseMove, IntPtr.Zero, position)) return false;
        Thread.Sleep(80);
        if (parent.HasExited || launcher.HasExited || !Ready(window, launcher.Id) || Playing(game) ||
            button.Current.Name != "开始游戏" || !button.Current.IsEnabled || button.Current.IsOffscreen ||
            button.Current.BoundingRectangle != rect) return false;
        if (!PostMessage(window, LeftDown, new IntPtr(1), position)) return false;
        Thread.Sleep(60);
        if (Owned(window, launcher.Id)) PostMessage(window, LeftUp, IntPtr.Zero, position);
        return true;
    }

    static int WaitForGame(IntPtr window, int id, string game)
    {
        Thread.Sleep(500);
        bool minimized = Ready(window, id) && ShowWindowAsync(window, MinimizeInactive);
        try {
            var timer = Stopwatch.StartNew();
            while (timer.ElapsedMilliseconds < 30000) {
                using (var process = Find(game)) {
                    if (process != null) {
                        if (process.WaitForExit(3000)) return NotStarted;
                        minimized = false;
                        return 0;
                    }
                }
                if (Owned(window, id) && !IsWindowEnabled(window)) return Manual;
                Thread.Sleep(300);
            }
            return NotStarted;
        } finally {
            if (minimized && Owned(window, id) && IsIconic(window)) ShowWindowAsync(window, Restore);
        }
    }

    static int Run(string path, Process parent)
    {
        var root = Path.GetDirectoryName(path);
        var game = Path.Combine(root, @"Client\WindowsNoEditor\HT\Binaries\Win64\HTGame.exe");
        var target = Path.Combine(root, @"NTELauncher\NTEGame.exe");
        if (!File.Exists(game) || !File.Exists(target)) return Manual;
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        var timer = Stopwatch.StartNew();
        while (!parent.HasExited && timer.ElapsedMilliseconds < 18000) {
            if (Playing(game)) return AlreadyRunning;
            using (var launcher = Find(target)) {
                if (launcher != null && launcher.MainWindowHandle != IntPtr.Zero) {
                    try {
                        if (!String.Equals(launcher.MainModule.FileName, target, StringComparison.OrdinalIgnoreCase))
                            return Manual;
                    } catch (Win32Exception error) {
                        // Elevation is optional, only before a click on the exact target.
                        if (error.NativeErrorCode != 5 || parent.HasExited ||
                            new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator))
                            return Manual;
                        using (var self = Process.GetCurrentProcess())
                        using (var elevated = Process.Start(new ProcessStartInfo(
                            self.MainModule.FileName, "\"" + path + "\" " + self.Id) {
                            UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden
                        })) {
                            while (!elevated.WaitForExit(300))
                                if (parent.HasExited) return Cancelled;
                            return elevated.ExitCode;
                        }
                    }
                    var window = launcher.MainWindowHandle;
                    if (Click(launcher, parent, game)) return WaitForGame(window, launcher.Id, game);
                }
            }
            Thread.Sleep(450);
        }
        return Manual;
    }

    static int Main(string[] args)
    {
        try {
            int pid;
            if (args.Length != 2 || !Int32.TryParse(args[1], out pid)) return Manual;
            var path = Path.GetFullPath(args[0]);
            if (!String.Equals(Path.GetFileName(path), "NTELauncher.exe", StringComparison.OrdinalIgnoreCase) ||
                !File.Exists(path) || path.StartsWith(@"\\")) return Manual;
            using (var parent = Process.GetProcessById(pid)) return Run(path, parent);
        } catch (Win32Exception error) { return error.NativeErrorCode == 1223 ? Cancelled : Manual; }
        catch (Exception) { return Manual; }
    }
}
