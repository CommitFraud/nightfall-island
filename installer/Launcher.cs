using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

internal sealed class Launcher : Form
{
    private readonly string folder = AppDomain.CurrentDomain.BaseDirectory;
#if STORE
    private const string Instance = "NightfallIslandStore";
    private readonly string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Instance);
#else
    private const string Instance = "NightfallIsland";
#endif
    private readonly string state = Path.Combine(Path.GetTempPath(), Instance + "-" + Environment.UserName);
    private readonly Label status;
    private readonly Button play;
    private readonly ProgressBar progress;
    private readonly System.Windows.Forms.Timer timer;
    private readonly NotifyIcon tray;
    private Process server;
    private string address;

    [STAThread]
    private static void Main()
    {
        bool first;
        using (Mutex mutex = new Mutex(true, @"Local\" + Instance + "Launcher", out first))
        {
            if (!first)
            {
                MessageBox.Show("Nightfall Island is already running. Use its notification-area icon to reopen or quit the game.",
                                "Nightfall Island", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            Application.EnableVisualStyles();
            Application.Run(new Launcher());
        }
    }

    private Launcher()
    {
        Text = "Nightfall Island";
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(450, 204);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        BackColor = Color.FromArgb(17, 27, 31);
        ForeColor = Color.White;
        Controls.Add(new Label { Text = Text, Font = new Font("Segoe UI", 22, FontStyle.Bold),
            Location = new Point(24, 16), AutoSize = true });
        status = new Label {
#if STORE
            Text = "Starting the local server…",
#else
            Text = "Checking for updates and starting the local server…",
#endif
            Font = new Font("Segoe UI", 10), Location = new Point(26, 72), Size = new Size(394, 50) };
        progress = new ProgressBar { Location = new Point(26, 128), Size = new Size(398, 8),
            Style = ProgressBarStyle.Marquee };
        play = new Button { Text = "Open game", Enabled = false, Location = new Point(296, 151), Size = new Size(128, 32) };
        play.Click += delegate { OpenGame(); };
        Controls.AddRange(new Control[] { status, progress, play });
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open game", null, delegate { OpenGame(); });
        menu.Items.Add("Quit Nightfall Island", null, delegate { Close(); });
        tray = new NotifyIcon { Icon = SystemIcons.Application, Text = Text, ContextMenuStrip = menu };
        tray.DoubleClick += delegate { OpenGame(); };
        timer = new System.Windows.Forms.Timer { Interval = 250 };
        timer.Tick += delegate { CheckServer(); };
        Shown += delegate { StartServer(); };
    }

    private void StartServer()
    {
        try
        {
            Directory.CreateDirectory(state);
            File.Delete(Path.Combine(state, "ready"));
            File.Delete(Path.Combine(state, "stop"));
            string arguments = "server.py --no-browser --launcher-dir \"" + state + "\"";
            var start = new ProcessStartInfo(Path.Combine(folder, "python", "python.exe"), arguments) {
                WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true };
#if STORE
            Directory.CreateDirectory(data);
            start.Arguments += " --store-managed --worlds-dir \"" + Path.Combine(data, "worlds") + "\"";
            start.EnvironmentVariables["PYTHONDONTWRITEBYTECODE"] = "1";
#endif
            server = Process.Start(start);
            timer.Start();
        }
        catch (Exception error)
        {
            Fail("The local server couldn't start. " + error.Message);
        }
    }

    private void CheckServer()
    {
        if (server.HasExited)
        {
            Fail("The local server stopped. Close this window and try again.");
            return;
        }
        if (address != null) return;
        string ready = Path.Combine(state, "ready");
        if (!File.Exists(ready)) return;
        try
        {
            address = File.ReadAllText(ready).Trim();
            status.Text = "Local server ready.";
            progress.Visible = false;
            play.Enabled = true;
            tray.Visible = true;
            OpenGame();
        }
        catch (IOException)
        {
            address = null;
        }
    }

    private void OpenGame()
    {
        if (address == null || server.HasExited) return;
        var locations = new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) };
        var browserPaths = new[] { @"Microsoft\Edge\Application\msedge.exe",
            @"Google\Chrome\Application\chrome.exe", @"BraveSoftware\Brave-Browser\Application\brave.exe" };
        foreach (string browserPath in browserPaths)
        {
            foreach (string location in locations)
            {
                if (String.IsNullOrEmpty(location)) continue;
                string browser = Path.Combine(location, browserPath);
                if (!File.Exists(browser)) continue;
                try
                {
                    string profile = Path.Combine(
#if STORE
                        data,
#else
                        folder,
#endif
                        "AppWindow");
                    Process.Start(new ProcessStartInfo(browser, "--no-first-run --user-data-dir=\"" + profile +
                        "\" --app=\"" + address + "\"") { UseShellExecute = false });
                    Hide();
                    return;
                }
                catch (System.ComponentModel.Win32Exception) { }
            }
        }
        Show();
        status.Text = "The server is ready. The app window needs Microsoft Edge, Chrome, or Brave.";
    }

    private void Fail(string message)
    {
        timer.Stop();
        progress.Visible = false;
        play.Enabled = false;
        status.Text = message;
        Show();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        timer.Dispose();
        tray.Dispose();
        if (server != null)
        {
            if (!server.HasExited)
            {
                File.WriteAllText(Path.Combine(state, "stop"), "");
                server.WaitForExit(1500);
            }
            server.Dispose();
        }
        base.OnFormClosed(e);
    }
}
