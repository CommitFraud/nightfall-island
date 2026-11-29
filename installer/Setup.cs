using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Windows.Forms;

internal static class Setup
{
    private const string Title = "Nightfall Island";

    [STAThread]
    private static void Main()
    {
        if (MessageBox.Show("Install Nightfall Island and add shortcuts to your desktop and Start menu?",
                            Title, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK)
            return;

        try
        {
            string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                         "NightfallIsland");
            string runtime = Path.Combine(folder, "python");
            Directory.CreateDirectory(folder);
            using (ZipArchive game = OpenArchive("Game"))
            {
                string versionPath = Path.Combine(folder, "VERSION");
                Version current;
                using (StreamReader packagedVersion = new StreamReader(game.GetEntry("VERSION").Open()))
                {
                    Version bundled = new Version(packagedVersion.ReadToEnd().Trim());
                    if (!File.Exists(versionPath) || !Version.TryParse(File.ReadAllText(versionPath).Trim(), out current)
                        || current <= bundled)
                        Extract(game, folder, true);
                }
            }
            if (!File.Exists(Path.Combine(runtime, "python.exe")))
            {
                using (ZipArchive python = OpenArchive("Runtime"))
                    Extract(python, runtime, false);
            }
            string pathConfig = Path.Combine(runtime, "python313._pth");
            string[] paths = File.ReadAllLines(pathConfig);
            if (Array.IndexOf(paths, "..") < 0)
                File.AppendAllText(pathConfig, Environment.NewLine + ".." + Environment.NewLine);

            string executable = Path.Combine(folder, "NightfallIsland.exe");
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Launcher"))
            using (FileStream output = File.Create(executable))
                payload.CopyTo(output);
            CreateShortcut(Environment.SpecialFolder.DesktopDirectory, executable, folder);
            CreateShortcut(Environment.SpecialFolder.Programs, executable, folder);
            Process.Start(new ProcessStartInfo(executable) { WorkingDirectory = folder });
        }
        catch (Exception error)
        {
            MessageBox.Show("Setup could not finish. " + error.Message, Title,
                            MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static ZipArchive OpenArchive(string name)
    {
        return new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream(name), ZipArchiveMode.Read);
    }

    private static void Extract(ZipArchive archive, string directory, bool preserveSettings)
    {
        string root = Path.GetFullPath(directory) + Path.DirectorySeparatorChar;
        foreach (ZipArchiveEntry entry in archive.Entries)
        {
            if (String.IsNullOrEmpty(entry.Name))
                continue;
            string path = Path.GetFullPath(Path.Combine(root, entry.FullName));
            if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("Unexpected setup file path.");
            if (preserveSettings && entry.FullName == "update.json" && File.Exists(path))
                continue;
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            entry.ExtractToFile(path, true);
        }
    }

    private static void CreateShortcut(Environment.SpecialFolder location, string executable, string directory)
    {
        string shortcutPath = Path.Combine(Environment.GetFolderPath(location), Title + ".lnk");
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut = shell.CreateShortcut(shortcutPath);
        shortcut.TargetPath = executable;
        shortcut.Arguments = "";
        shortcut.WorkingDirectory = directory;
        shortcut.Description = "Play Nightfall Island";
        shortcut.Save();
    }
}
