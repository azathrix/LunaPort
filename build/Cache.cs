using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;

// Runs from the wrapper's private temp directory, never from the cache.
internal static class Cache
{
    const string Inventory = "runtime.sha256";

    static bool Linked(string path)
    {
        return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
    }

    static IEnumerable<string> Files(string dir)
    {
        if (Linked(dir)) throw new IOException();
        foreach (var file in Directory.EnumerateFiles(dir))
        {
            if (Linked(file)) throw new IOException();
            yield return file;
        }
        foreach (var sub in Directory.EnumerateDirectories(dir))
            foreach (var file in Files(sub)) yield return file;
    }

    static bool Matches(string directory, string manifest, bool verify)
    {
        var expected = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var line in File.ReadLines(manifest))
            expected.Add(line.Substring(65), line.Substring(0, 64));
        if (!expected.ContainsKey("LunaPort.exe") || !expected.ContainsKey(@"resources\app.asar"))
            return false;

        using (var sha = new SHA256CryptoServiceProvider())
        {
            foreach (var file in Files(directory))
            {
                var name = file.Substring(directory.Length + 1);
                if (name == Inventory) continue;
                string hash;
                if (!expected.TryGetValue(name, out hash)) return false;
                if (verify)
                {
                    using (var stream = File.OpenRead(file))
                        if (BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant() != hash)
                            return false;
                }
                expected.Remove(name);
            }
        }
        return !verify || expected.Count == 0;
    }

    static int Main(string[] args)
    {
        if (args.Length != 1 && args.Length != 2) return 1;
        var temp = AppDomain.CurrentDomain.BaseDirectory;
        var manifest = Path.Combine(temp, Inventory);
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LunaPort");
        var cache = args[0];
        if (cache != Path.Combine(root, "Runtime") && cache != Path.Combine(root, "Runtime-test")) return 1;
        try
        {
            if (args.Length == 1)
                return !Linked(root) && Matches(cache, manifest, true) ? 0 : 1;
            var stage = args[1];
            if (stage != Path.Combine(temp, "app") || !Matches(stage, manifest, true)) return 1;

            // Only retire an owned tree. Unknown files, links or a locked cache
            // leave it untouched and the wrapper can run the verified stage.
            try
            {
                Directory.CreateDirectory(root);
                if (Linked(root)) return 2;
                File.Copy(manifest, Path.Combine(stage, Inventory));
                if (Directory.Exists(cache))
                {
                    var previous = Path.Combine(cache, Inventory);
                    if (Linked(cache) || Linked(previous) || !Matches(cache, previous, false)) return 2;
                    Directory.Move(cache, Path.Combine(temp, "old"));
                }
                Directory.Move(stage, cache);
                return 0;
            }
            catch (IOException) { return 2; }
            catch (UnauthorizedAccessException) { return 2; }
            catch (ArgumentException) { return 2; } // Invalid old inventory.
        }
        catch (Exception) { return 1; }
    }
}
