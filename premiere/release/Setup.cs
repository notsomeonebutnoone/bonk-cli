using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Bonk for Premiere Pro Setup")]
[assembly: AssemblyCompany("chiragvenkatesh.com")]
[assembly: AssemblyProduct("Bonk for Premiere Pro")]
[assembly: AssemblyVersion("__VERSION__.0")]
[assembly: AssemblyFileVersion("__VERSION__.0")]

internal sealed class Setup : Form {
    const string PayloadHash = "__PAYLOAD_SHA256__";
    readonly Label status = new Label();
    readonly Button install = new Button();
    readonly Button close = new Button();
    readonly ProgressBar progress = new ProgressBar();
    bool installing;

    [STAThread]
    static int Main(string[] args) {
        // A read-only build smoke test: verify the embedded archive without installing.
        if (args.Length == 1 && args[0] == "/verify-payload") {
            try { using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Bonk.Payload")) {
                return Verify(stream) ? 0 : 2;
            }} catch { return 3; }
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Setup());
        return 0;
    }
    static bool Verify(Stream stream) {
        using (SHA256 sha = SHA256.Create()) {
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant() == PayloadHash;
        }
    }
    Setup() {
        Text = "Bonk for Premiere Pro — Setup";
        ClientSize = new Size(560, 390);
        AutoScaleMode = AutoScaleMode.Dpi;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(7, 10, 15);
        ForeColor = Color.FromArgb(234, 247, 255);
        Font = new Font("Segoe UI", 10);
        Label title = new Label {Text = "BONK", Font = new Font("Consolas", 30, FontStyle.Bold),
            ForeColor = Color.FromArgb(34, 211, 238), Location = new Point(28, 20), Size = new Size(480, 60)};
        Label subtitle = new Label {Text = "MEDIA IN. EDIT-READY OUT.\nPremiere Pro 2026 · Windows x64 · __VERSION__\nchiragvenkatesh.com",
            Location = new Point(30, 88), Size = new Size(490, 78)};
        status.Text = "Close Premiere Pro, then click Install.\nRequires Adobe Creative Cloud desktop.\nMedia tools download automatically on first use.";
        status.Location = new Point(30, 178); status.Size = new Size(490, 95);
        progress.Location = new Point(30, 284); progress.Size = new Size(490, 8); progress.Visible = false;
        install.Text = "Install"; install.Location = new Point(300, 320); install.Size = new Size(105, 38);
        install.BackColor = Color.FromArgb(34, 211, 238); install.ForeColor = Color.FromArgb(7, 16, 24);
        install.FlatStyle = FlatStyle.Flat;
        close.Text = "Close"; close.Location = new Point(415, 320); close.Size = new Size(105, 38);
        close.FlatStyle = FlatStyle.Flat;
        close.Click += delegate { Close(); };
        install.Click += async delegate { await Install(); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) { if (installing) e.Cancel = true; };
        Controls.AddRange(new Control[] {title, subtitle, status, progress, install, close});
    }
    static string FindAdobeInstaller() {
        string suffix = @"Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe";
        foreach (string folder in new string[] {Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFiles),
                Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFilesX86)}) {
            string candidate = Path.Combine(folder, suffix);
            if (File.Exists(candidate)) return candidate;
        }
        throw new InvalidOperationException("Install or update Adobe Creative Cloud desktop first, then run this installer again.");
    }
    async Task Install() {
        installing = true; install.Enabled = false; close.Enabled = false;
        progress.Visible = true; progress.Style = ProgressBarStyle.Marquee;
        string temporary = null;
        try {
            if (!Environment.Is64BitOperatingSystem || String.Equals(Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE"), "ARM64", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("This installer supports Windows x64. Windows ARM is not currently supported.");
            if (Process.GetProcessesByName("Adobe Premiere Pro").Length > 0)
                throw new InvalidOperationException("Save your work and close Premiere Pro, then click Install again.");
            string adobe = FindAdobeInstaller();
            temporary = Path.Combine(Path.GetTempPath(), "Bonk-Setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temporary);
            string zxp = Path.Combine(temporary, "Bonk.zxp");
            status.Text = "Verifying the signed extension package…";
            await Task.Run(delegate {
                using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Bonk.Payload")) {
                    if (!Verify(stream)) throw new InvalidOperationException("Package verification failed. Download the installer again from chiragvenkatesh.com.");
                    stream.Position = 0;
                    using (FileStream file = File.Create(zxp)) stream.CopyTo(file);
                }
            });
            status.Text = "Installing Bonk through Adobe’s extension installer…";
            string logPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Bonk", "setup.log");
            int result = await Task.Run(delegate {
                ProcessStartInfo info = new ProcessStartInfo(adobe, "/install \"" + zxp + "\"") {
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
                };
                using (Process process = Process.Start(info)) {
                    Task<string> stdout = process.StandardOutput.ReadToEndAsync();
                    Task<string> stderr = process.StandardError.ReadToEndAsync();
                    process.WaitForExit();
                    Directory.CreateDirectory(Path.GetDirectoryName(logPath));
                    File.WriteAllText(logPath, "Exit: " + process.ExitCode + "\r\n" + stdout.Result + "\r\n" + stderr.Result);
                    return process.ExitCode;
                }
            });
            if (result != 0) throw new InvalidOperationException("Adobe could not install Bonk (code " + result + ").\nCheck Creative Cloud is updated and signed in.\nDetails: " + logPath);
            status.Text = "Bonk is installed.\nOpen Premiere Pro > Window > Extensions > Bonk.\nNo separate Node installation is needed.";
            install.Visible = false;
        } catch (Exception error) {
            status.Text = error.Message;
            install.Enabled = true;
        } finally {
            installing = false; close.Enabled = true; progress.Visible = false;
            if (temporary != null) {
                // Only this randomly-created setup directory is removed; user media is untouched.
                try { Directory.Delete(temporary, true); } catch { }
            }
        }
    }
}
