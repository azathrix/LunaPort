using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;

internal static class IconReader
{
    static int Main(string[] args)
    {
        if (args.Length != 1 || !File.Exists(args[0])) return 1;
        try {
            using (var icon = Icon.ExtractAssociatedIcon(args[0]))
            using (var bitmap = icon.ToBitmap())
            using (var output = Console.OpenStandardOutput()) {
                bitmap.Save(output, ImageFormat.Png);
            }
            return 0;
        } catch (Exception) { return 1; }
    }
}
