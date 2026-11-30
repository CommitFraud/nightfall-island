using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

internal static class StoreLogos
{
    private static void Main(string[] args)
    {
        string folder = args[0];
        using (var source = Image.FromFile(Path.Combine(folder, "icon-192.png")))
        {
            foreach (int size in new[] { 44, 50, 150 })
            {
                using (var image = new Bitmap(size, size))
                using (var graphics = Graphics.FromImage(image))
                {
                    graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    graphics.DrawImage(source, 0, 0, size, size);
                    image.Save(Path.Combine(folder, "StoreLogo" + size + ".png"), ImageFormat.Png);
                }
            }
        }
    }
}
