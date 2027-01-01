// 知鱼 DeepFin · Windows 启动器（极简 C# WinExe，.NET Framework 4.x；由 scripts/build-launcher.mjs 用系统自带 csc.exe 编译）
// 作用：在保持 electron-builder 便携版为标准交付物的同时，兼容 Chromium 沙箱无法启动的旧版 Windows 内核
// （Windows 10 2004 / build 19041 之前，例如 Windows Server 2019 build 17763）：
//   - 正常系统（build ≥ 19041）：原样启动 DeepFin-*-portable.exe（不改变环境、不加参数，Chromium 沙箱保持开启）；
//   - 旧内核：仅对本次子进程设置 ELECTRON_DISABLE_SANDBOX=1 并追加 --no-sandbox（已是本机不兼容环境下的必要兼容处理）；
// 也支持环境变量 DEEPFIN_FORCE_SANDBOX=1 强制不改沙箱、DEEPFIN_APP_EXE 指定要启动的主程序路径。
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("知鱼 DeepFin")]
[assembly: System.Reflection.AssemblyDescription("知鱼 DeepFin launcher")]
[assembly: System.Reflection.AssemblyProduct("知鱼 DeepFin")]
[assembly: System.Reflection.AssemblyVersion("0.4.2.0")]
[assembly: System.Reflection.AssemblyFileVersion("0.4.2.0")]

static class DeepFinLauncher
{
    [STAThread]
    static int Main(string[] args)
    {
        bool legacy;
        try
        {
            int build = GetWindowsBuild();
            legacy = build > 0 && build < 19041 && Environment.GetEnvironmentVariable("DEEPFIN_FORCE_SANDBOX") != "1";
            if (legacy)
            {
                // 只影响当前进程与随后启动的子进程；Chromium 启动时读取该变量
                Environment.SetEnvironmentVariable("ELECTRON_DISABLE_SANDBOX", "1", EnvironmentVariableTarget.Process);
            }
        }
        catch { legacy = false; }

        try
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string target = FindTarget(dir);
            if (target == null)
            {
                MessageBox.Show(
                    "未找到知鱼 DeepFin 主程序（DeepFin-*-portable.exe 或 win-unpacked\\*.exe）。\n请先在项目根目录运行 npm.cmd run build:win 重新构建，或直接运行 DeepFin-*-portable.exe。",
                    "知鱼 DeepFin", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }

            StringBuilder sb = new StringBuilder();
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (sb.Length > 0) sb.Append(' ');
                    sb.Append(QuoteArg(args[i]));
                }
            }
            if (legacy)
            {
                if (sb.Length > 0) sb.Append(' ');
                sb.Append("--no-sandbox");
            }

            ProcessStartInfo psi = new ProcessStartInfo(target, sb.ToString());
            psi.UseShellExecute = false;
            psi.WorkingDirectory = dir;
            Process p = Process.Start(psi);
            if (p == null) return 1;
            p.WaitForExit();
            return p.ExitCode;
        }
        catch (Exception ex)
        {
            try
            {
                MessageBox.Show("启动知鱼 DeepFin 失败：\n" + ex.Message, "知鱼 DeepFin", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            catch { }
            return 1;
        }
    }

    static int GetWindowsBuild()
    {
        try
        {
            object v = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows NT\CurrentVersion", "CurrentBuildNumber", null);
            int b;
            if (v != null && int.TryParse(v.ToString(), out b) && b > 0) return b;
        }
        catch { }
        return Environment.OSVersion.Version.Build;
    }

    static string FindTarget(string dir)
    {
        try
        {
            string overrideExe = Environment.GetEnvironmentVariable("DEEPFIN_APP_EXE");
            if (!string.IsNullOrEmpty(overrideExe) && File.Exists(overrideExe)) return overrideExe;
            string[] files = Directory.GetFiles(dir, "DeepFin-*-portable.exe");
            if (files.Length > 0)
            {
                Array.Sort(files, StringComparer.OrdinalIgnoreCase);
                return files[files.Length - 1];
            }
            string unpacked = Path.Combine(dir, "win-unpacked");
            if (Directory.Exists(unpacked))
            {
                string[] exes = Directory.GetFiles(unpacked, "*.exe");
                for (int i = 0; i < exes.Length; i++)
                {
                    if (Path.GetFileName(exes[i]).IndexOf("electron", StringComparison.OrdinalIgnoreCase) < 0) return exes[i];
                }
                if (exes.Length > 0) return exes[0];
            }
        }
        catch { }
        return null;
    }

    static string QuoteArg(string a)
    {
        if (string.IsNullOrEmpty(a)) return "\"\"";
        if (a.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return a;
        return "\"" + a.Replace("\"", "\\\"") + "\"";
    }
}
