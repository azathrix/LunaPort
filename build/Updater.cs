using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;

// The portable NSIS process owns the EXE until Electron AND its extraction cleanup exit.
internal static class Updater
{
    static string Digest(string path)
    {
        using (var stream = File.OpenRead(path))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static Process Launch(string path, string digest)
    {
        if (Digest(path) != digest) throw new IOException("Unexpected launcher content");
        return Process.Start(new ProcessStartInfo(path) {
            WorkingDirectory = Path.GetDirectoryName(path),
            UseShellExecute = false
        });
    }

    static int Main(string[] args)
    {
        if (args.Length != 4) return 1;
        try
        {
            var current = Path.GetFullPath(args[0]);
            var next = Path.GetFullPath(args[1]);
            var dir = Path.GetDirectoryName(next);
            var backup = Path.Combine(dir, "previous.bak");
            var ready = Path.Combine(dir, "ready");
            if (Path.GetDirectoryName(dir) != Path.GetDirectoryName(current) ||
                !Path.GetFileName(dir).StartsWith(".lunaport-") ||
                !Path.GetFileName(next).StartsWith("LunaPort-") ||
                !next.EndsWith("-x64.exe") || File.Exists(backup) ||
                (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0)
                return 2;

            string original;
            using (var wrapper = Process.GetProcessById(int.Parse(args[3])))
            {
                if (!String.Equals(wrapper.MainModule.FileName, current, StringComparison.OrdinalIgnoreCase))
                    return 3;
                original = Digest(current);
                if (Digest(next) != args[2]) return 4;
                using (File.Open(ready, FileMode.CreateNew)) { }
                if (!wrapper.WaitForExit(90000)) return 5;
            }
            File.Delete(ready);
            if (Digest(current) != original) return 6;
            try
            {
                File.Replace(next, current, backup);
                using (var app = Launch(current, args[2]))
                    if (app.WaitForExit(15000) && app.ExitCode != 0)
                        throw new IOException("New launcher exited with an error");
            }
            catch
            {
                if (File.Exists(backup)) File.Replace(backup, current, next);
                using (Launch(current, original)) { }
                return 7;
            }
            File.Delete(backup);
            Directory.Delete(dir);
            return 0;
        }
        catch (Exception) { return 8; }
    }
}
