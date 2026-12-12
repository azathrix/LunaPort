using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

// The Hypergryph launcher is shared. Never rely on the window title or the
// position of the yellow button alone: the same button also installs updates.
internal static class EndfieldButton
{
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
    [DllImport("user32")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32")] static extern IntPtr GetLastActivePopup(IntPtr window);

    internal static string Runtime(string root)
    {
        string found = null;
        Version latest = new Version();
        foreach (var folder in new DirectoryInfo(root).GetDirectories()) {
            Version version;
            if ((folder.Attributes & FileAttributes.ReparsePoint) != 0 ||
                !Version.TryParse(folder.Name, out version) || version <= latest) continue;
            var exe = Path.Combine(folder.FullName, "Games.exe");
            if (!File.Exists(exe)) continue;
            latest = version;
            found = exe;
        }
        return found;
    }

    static bool ReadyState(string line)
    {
        return line.Contains("strState:start_game,") && line.Contains("eDownloadBtnState:1,") &&
            line.Contains("bQueryLatestGameInfoResult:1,") && line.Contains("bForGameCompleteCheck: 0,") &&
            line.Contains("bForPatchUpdate: 0,") && line.Contains("bGameServiceStopped:0,") &&
            line.Contains("bNeedLogin:0,") && line.Contains("bNeedPurchase:0,") &&
            line.TrimEnd().EndsWith("bPreparingStartGame:0", StringComparison.Ordinal);
    }

    internal static bool CanStart(TextReader log, uint thread, DateTime started, string game)
    {
        string id = null, line;
        var tag = "[thread " + thread + "] ";
        bool selected = false, ready = false, bridge = false, loaded = false, entry = false;
        while ((line = log.ReadLine()) != null) {
            if (!line.Contains(tag)) continue;
            if (line.Contains("csc PrintConfig item:strProjectName: endfield,")) {
                id = null;
                selected = ready = bridge = loaded = entry = false;
                DateTime time;
                if (!DateTime.TryParseExact(line.Substring(1, 18), "MM-dd HH:mm:ss.fff",
                    CultureInfo.InvariantCulture, DateTimeStyles.None, out time) ||
                    time < started.AddSeconds(-1) || time > started.AddMinutes(2)) continue;
                var match = Regex.Match(line, @"strGameUUID: ([0-9a-fA-F]{32}),");
                if (match.Success) id = match.Groups[1].Value;
            }
            if (id == null) continue;
            if (line.Contains("enter _SwitchGame")) {
                selected = line.TrimEnd().EndsWith("strUUID:" + id, StringComparison.Ordinal);
                ready = loaded = bridge = entry = false;
            }
            if (!selected) continue;
            if (line.Contains("OnMainBtnStateInfoChanged"))
                ready = line.Contains("info:strUUID:" + id + ",") && ReadyState(line);
            if (line.Contains("CheckGameEntry strGameEntry:"))
                entry = line.IndexOf("strGameEntry:" + game + ", bEntryFileValid:true", StringComparison.OrdinalIgnoreCase) >= 0;
            if (line.Contains("OnJsBridgeConnected")) bridge = true;
            if (line.Contains("OnRecvWebPageLoaded")) loaded = true;
        }
        return selected && ready && loaded && bridge && entry;
    }

    static bool CurrentSession(uint thread, DateTime started, string game)
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            @"AppData\LocalLow\Hypergryph");
        foreach (var folder in new DirectoryInfo(root).GetDirectories()) {
            if (!Regex.IsMatch(folder.Name, "^[a-fA-F0-9]{32}$")) continue;
            string path = Path.Combine(folder.FullName, "logs", "games.log");
            if (!File.Exists(path) || File.GetLastWriteTime(path) < started.AddSeconds(-1)) continue;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
                // Only read a bounded tail. If it no longer includes the session header, defer to the user.
                stream.Position = Math.Max(0L, stream.Length - 512 * 1024);
                using (var reader = new StreamReader(stream))
                    if (CanStart(reader, thread, started, game)) return true;
            }
        }
        return false;
    }

    internal static IntPtr Locate(Process launcher, IntPtr window, uint thread, string game)
    {
        Rect rect;
        var version = launcher.MainModule.FileVersionInfo;
        if (launcher.MainWindowTitle != "鹰角启动器" || version.ProductName != "鹰角启动器" ||
            version.FileMajorPart != 1 || version.FileMinorPart != 6 ||
            GetLastActivePopup(window) != window || !GetClientRect(window, out rect) ||
            rect.right < 800 || rect.bottom < 460 || rect.right > 8192 ||
            rect.right < rect.bottom * 1.52 || rect.right > rect.bottom * 1.85 ||
            !CurrentSession(thread, launcher.StartTime, game)) return IntPtr.Zero;
        // Only verified for the 1.6 layout, in client pixels (per-monitor DPI).
        return new IntPtr(((int)(rect.bottom * 0.866) << 16) | (int)(rect.right * 0.835));
    }
}
