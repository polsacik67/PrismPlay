using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;

namespace YtmInstaller
{
    public static class UninstallerProgram
    {
        private static string GetRegisteredInstallLocation()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(SharedTheme.RegistryKeyPath))
                {
                    if (key != null)
                    {
                        string loc = key.GetValue("InstallLocation") as string;
                        if (!string.IsNullOrEmpty(loc)) return loc.TrimEnd('\\');
                    }
                }
            }
            catch { }
            return string.Empty;
        }

        private static string ResolveInstallDir(string registeredLocation)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            if (File.Exists(Path.Combine(baseDir, SharedTheme.ExeFileName)))
            {
                return baseDir;
            }
            if (!string.IsNullOrEmpty(registeredLocation) && Directory.Exists(registeredLocation))
            {
                return registeredLocation;
            }
            return baseDir;
        }

        private static void DeleteEmptyDirsBottomUp(string rootDir)
        {
            try
            {
                if (!Directory.Exists(rootDir)) return;
                foreach (string sub in Directory.GetDirectories(rootDir))
                {
                    DeleteEmptyDirsBottomUp(sub);
                    try
                    {
                        if (Directory.GetFiles(sub).Length == 0 && Directory.GetDirectories(sub).Length == 0)
                        {
                            Directory.Delete(sub, false);
                        }
                    }
                    catch { }
                }
            }
            catch { }
        }

        private static void PerformUninstallCore(string installDir, string selfExePath, string userDataDir, bool wipeUserData)
        {
            installDir = SharedTheme.NormalizeDirPath(installDir);
            if (SharedTheme.IsProtectedDirectory(installDir))
            {
                throw new InvalidOperationException("Odmowa usunięcia chronionego katalogu systemowego lub użytkownika.");
            }

            SharedTheme.StopRunningAppInstances(installDir);

            SharedTheme.RemoveShortcutIfMatches(
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), SharedTheme.AppDisplayName + ".lnk"),
                installDir);

            string startFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                "Programs",
                SharedTheme.AppDisplayName);
            SharedTheme.RemoveShortcutIfMatches(Path.Combine(startFolder, SharedTheme.AppDisplayName + ".lnk"), installDir);
            SharedTheme.RemoveShortcutIfMatches(Path.Combine(startFolder, "Odinstaluj " + SharedTheme.AppDisplayName + ".lnk"), installDir);
            try
            {
                if (Directory.Exists(startFolder) && Directory.GetFiles(startFolder).Length == 0 && Directory.GetDirectories(startFolder).Length == 0)
                {
                    Directory.Delete(startFolder, true);
                }
            }
            catch { }

            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(SharedTheme.RegistryKeyPath, false);
            }
            catch { }

            if (Directory.Exists(installDir))
            {
                string normRoot = Path.GetFullPath(installDir).TrimEnd('\\') + "\\";
                string manifestPath = Path.Combine(installDir, SharedTheme.ManifestFileName);

                if (File.Exists(manifestPath))
                {
                    // Safe manifest-based removal: delete ONLY files tracked by InstallerApp
                    string[] lines = File.ReadAllLines(manifestPath, System.Text.Encoding.UTF8);
                    foreach (string rawRel in lines)
                    {
                        string rel = (rawRel ?? string.Empty).Trim();
                        if (string.IsNullOrEmpty(rel)) continue;
                        try
                        {
                            string targetFile = Path.GetFullPath(Path.Combine(normRoot, rel));
                            if (!targetFile.StartsWith(normRoot, StringComparison.OrdinalIgnoreCase)) continue;
                            if (string.Equals(targetFile, selfExePath, StringComparison.OrdinalIgnoreCase)) continue;
                            if (File.Exists(targetFile)) File.Delete(targetFile);
                        }
                        catch { }
                    }
                    try { File.Delete(manifestPath); } catch { }
                    DeleteEmptyDirsBottomUp(installDir);
                }
                else
                {
                    // Legacy fallback without manifest: delete ONLY known Electron/YTM directories and root binaries
                    string[] knownSubDirs = new string[] { "locales", "resources" };
                    foreach (string d in knownSubDirs)
                    {
                        string p = Path.Combine(installDir, d);
                        if (Directory.Exists(p))
                        {
                            try { Directory.Delete(p, true); } catch { }
                        }
                    }
                    string[] knownRootFiles = new string[]
                    {
                        "PrismPlay.exe", "YouTube Music.exe", "chrome_100_percent.pak", "chrome_200_percent.pak",
                        "d3dcompiler_47.dll", "dxcompiler.dll", "electron_wer.dll", "ffmpeg.dll", "icudtl.dat",
                        "libEGL.dll", "libGLESv2.dll", "LICENSE", "LICENSES.chromium.html", "resources.pak",
                        "snapshot_blob.bin", "v8_context_snapshot.bin", "version", "vk_swiftshader.dll",
                        "vk_swiftshader_icd.json", "vulkan-1.dll"
                    };
                    foreach (string rf in knownRootFiles)
                    {
                        string p = Path.Combine(installDir, rf);
                        if (File.Exists(p))
                        {
                            try { File.Delete(p); } catch { }
                        }
                    }
                }
            }

            if (wipeUserData && Directory.Exists(userDataDir))
            {
                try { Directory.Delete(userDataDir, true); } catch { }
            }
        }

        private static void ScheduleSelfCleanup(string installDir, string selfExePath, string registeredLocation)
        {
            if (!File.Exists(selfExePath)) return;
            try
            {
                bool safeToRemoveDir = SharedTheme.IsSafeToRemoveEmptyInstallDir(installDir, registeredLocation);
                string cmd = safeToRemoveDir
                    ? string.Format("/c ping 127.0.0.1 -n 3 > nul & del /f /q \"{0}\" & rmdir \"{1}\"", selfExePath, installDir)
                    : string.Format("/c ping 127.0.0.1 -n 3 > nul & del /f /q \"{0}\"", selfExePath);
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmd);
                psi.WorkingDirectory = Path.GetTempPath();
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
        }

        [STAThread]
        public static void Main(string[] args)
        {
            string registeredLoc = GetRegisteredInstallLocation();
            string installDir = ResolveInstallDir(registeredLoc);
            string selfExePath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'), SharedTheme.UninstallExeName);
            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                SharedTheme.UserDataFolderName);

            bool isSilent = false;
            if (args != null)
            {
                foreach (string arg in args)
                {
                    if (string.Equals(arg, "/silent", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(arg, "--silent", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase))
                    {
                        isSilent = true;
                        break;
                    }
                }
            }

            if (isSilent)
            {
                PerformUninstallCore(installDir, selfExePath, userDataDir, false);
                ScheduleSelfCleanup(installDir, selfExePath, registeredLoc);
                return;
            }

            Application app = new Application();
            app.ShutdownMode = ShutdownMode.OnMainWindowClose;

            Grid contentHost;
            TextBlock statusBadge;
            Button closeBtn;
            TextBlock titleTb;
            TextBlock subTb;
            Button langBtn;
            Window win = SharedTheme.CreateGlassShell(
                "Deinstalator " + SharedTheme.AppDisplayName,
                "Usuwanie aplikacji • Dynamic Glass Edition",
                520,
                420,
                out contentHost,
                out statusBadge,
                out closeBtn,
                out titleTb,
                out subTb,
                out langBtn);

            bool isEn = false;

            Grid layout = new Grid();
            layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            layout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            Border infoCard = SharedTheme.CreateGlassCard(new Thickness(14, 12, 14, 12));
            infoCard.Margin = new Thickness(0, 0, 0, 12);
            StackPanel infoStack = new StackPanel();

            TextBlock infoTitle = new TextBlock();
            infoTitle.Text = "Aplikacja zostanie usunięta z folderu:";
            infoTitle.FontSize = 12;
            infoTitle.Foreground = new SolidColorBrush(SharedTheme.MutedColor);

            TextBlock dirTb = new TextBlock();
            dirTb.Text = installDir;
            dirTb.FontSize = 12.5;
            dirTb.FontWeight = FontWeights.SemiBold;
            dirTb.Foreground = new SolidColorBrush(SharedTheme.TextColor);
            dirTb.TextTrimming = TextTrimming.CharacterEllipsis;
            dirTb.Margin = new Thickness(0, 4, 0, 6);

            TextBlock scopeTb = new TextBlock();
            scopeTb.Text = "Usunięte zostaną też skróty z Pulpitu, Menu Start oraz wpis z listy Aplikacje Windows.";
            scopeTb.FontSize = 11.5;
            scopeTb.TextWrapping = TextWrapping.Wrap;
            scopeTb.Foreground = new SolidColorBrush(SharedTheme.MutedColor);

            infoStack.Children.Add(infoTitle);
            infoStack.Children.Add(dirTb);
            infoStack.Children.Add(scopeTb);
            infoCard.Child = infoStack;

            Border optCard = SharedTheme.CreateGlassCard(new Thickness(14, 10, 14, 10));
            optCard.Margin = new Thickness(0, 0, 0, 12);
            bool hasUserData = Directory.Exists(userDataDir);
            CheckBox chkUserData = SharedTheme.CreateGlassCheckBox(
                hasUserData
                    ? "Usuń również profil użytkownika (%APPDATA%: sesja Google, motywy, statystyki)"
                    : "Brak zapisanego profilu użytkownika (%APPDATA%) na tym komputerze",
                false);
            chkUserData.IsEnabled = hasUserData;
            optCard.Child = chkUserData;

            StackPanel progressPanel = new StackPanel();
            progressPanel.VerticalAlignment = VerticalAlignment.Center;

            TextBlock statusTb = new TextBlock();
            statusTb.Text = "Kliknij „Odinstaluj”, aby bezpiecznie zamknąć aplikację i usunąć pliki.";
            statusTb.FontSize = 12;
            statusTb.Foreground = new SolidColorBrush(SharedTheme.MutedColor);
            statusTb.Margin = new Thickness(0, 0, 0, 6);
            statusTb.TextWrapping = TextWrapping.Wrap;

            Border fillBar;
            Grid progressBar = SharedTheme.CreateGlassProgressBar(out fillBar);
            progressPanel.Children.Add(statusTb);
            progressPanel.Children.Add(progressBar);

            Grid footerGrid = new Grid();
            footerGrid.Margin = new Thickness(0, 14, 0, 0);
            footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            Button cancelBtn = SharedTheme.CreatePillButton("Anuluj", false);
            cancelBtn.HorizontalAlignment = HorizontalAlignment.Left;
            cancelBtn.Click += delegate { win.Close(); };

            Button uninstallBtn = SharedTheme.CreatePillButton("Odinstaluj", true);

            Grid.SetColumn(cancelBtn, 0);
            Grid.SetColumn(uninstallBtn, 1);
            footerGrid.Children.Add(cancelBtn);
            footerGrid.Children.Add(uninstallBtn);

            Grid.SetRow(infoCard, 0);
            Grid.SetRow(optCard, 1);
            Grid.SetRow(progressPanel, 2);
            Grid.SetRow(footerGrid, 3);

            layout.Children.Add(infoCard);
            layout.Children.Add(optCard);
            layout.Children.Add(progressPanel);
            layout.Children.Add(footerGrid);
            contentHost.Children.Add(layout);

            bool uninstallDone = false;
            bool isUninstalling = false;

            Action applyUninstallerLanguage = delegate
            {
                langBtn.Content = isEn ? "EN" : "PL";
                win.Title = (isEn ? "Uninstall " : "Deinstalator ") + SharedTheme.AppDisplayName;
                titleTb.Text = (isEn ? "Uninstall " : "Deinstalator ") + SharedTheme.AppDisplayName;
                subTb.Text = isEn
                    ? "Removing application • Dynamic Glass Edition"
                    : "Usuwanie aplikacji • Dynamic Glass Edition";
                scopeTb.Text = isEn
                    ? "Desktop shortcuts, Start Menu entries and the Windows Apps entry will also be removed."
                    : "Usunięte zostaną też skróty z Pulpitu, Menu Start oraz wpis z listy Aplikacje Windows.";
                chkUserData.Content = hasUserData
                    ? (isEn ? "Also delete user profile (%APPDATA%: Google session, themes, stats)" : "Usuń również profil użytkownika (%APPDATA%: sesja Google, motywy, statystyki)")
                    : (isEn ? "No saved user profile (%APPDATA%) found on this PC" : "Brak zapisanego profilu użytkownika (%APPDATA%) na tym komputerze");
                if (uninstallDone)
                {
                    statusBadge.Text = isEn ? "Removed" : "Usunięto";
                    infoTitle.Text = isEn ? "Application was removed from folder:" : "Aplikacja została usunięta z folderu:";
                    statusTb.Text = SharedTheme.AppDisplayName + (isEn ? " was successfully uninstalled." : " został pomyślnie odinstalowany.");
                    uninstallBtn.Content = isEn ? "Finish" : "Zakończ";
                }
                else if (!isUninstalling)
                {
                    infoTitle.Text = isEn ? "Application will be removed from folder:" : "Aplikacja zostanie usunięta z folderu:";
                    cancelBtn.Content = isEn ? "Cancel" : "Anuluj";
                    uninstallBtn.Content = isEn ? "Uninstall" : "Odinstaluj";
                    if (SharedTheme.IsProtectedDirectory(installDir))
                    {
                        statusBadge.Text = isEn ? "Blocked" : "Zablokowano";
                        statusTb.Text = isEn
                            ? "For safety reasons, uninstalling from a system folder or Desktop is blocked."
                            : "Ze względów bezpieczeństwa odmówiono odinstalowania z folderu systemowego lub Pulpitu.";
                    }
                    else
                    {
                        statusTb.Text = isEn
                            ? "Click \"Uninstall\" to safely close the app and remove files."
                            : "Kliknij „Odinstaluj”, aby bezpiecznie zamknąć aplikację i usunąć pliki.";
                    }
                }
            };

            langBtn.Click += delegate
            {
                if (isUninstalling) return;
                isEn = !isEn;
                applyUninstallerLanguage();
            };

            win.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e)
            {
                if (isUninstalling) e.Cancel = true;
            };

            uninstallBtn.Click += async delegate
            {
                if (uninstallDone)
                {
                    win.Close();
                    return;
                }

                bool wipeUserData = hasUserData && chkUserData.IsChecked == true;
                isUninstalling = true;
                langBtn.IsEnabled = false;
                uninstallBtn.IsEnabled = false;
                cancelBtn.IsEnabled = false;
                closeBtn.IsEnabled = false;
                chkUserData.IsEnabled = false;
                statusBadge.Text = isEn ? "Removing..." : "Usuwanie...";
                statusTb.Text = isEn ? "Closing app and removing files..." : "Zamykanie aplikacji i usuwanie plików...";

                try
                {
                    await Task.Run(delegate
                    {
                        win.Dispatcher.BeginInvoke(new Action(delegate
                        {
                            double maxW = progressBar.ActualWidth > 0 ? progressBar.ActualWidth : 440.0;
                            fillBar.Width = maxW * 0.25;
                        }));

                        PerformUninstallCore(installDir, selfExePath, userDataDir, wipeUserData);

                        win.Dispatcher.BeginInvoke(new Action(delegate
                        {
                            double maxW = progressBar.ActualWidth > 0 ? progressBar.ActualWidth : 440.0;
                            fillBar.Width = maxW * 0.75;
                        }));
                    });

                    isUninstalling = false;
                    uninstallDone = true;
                    fillBar.Width = progressBar.ActualWidth > 0 ? progressBar.ActualWidth : 440.0;
                    statusBadge.Text = isEn ? "Removed" : "Usunięto";
                    infoTitle.Text = isEn ? "Application was removed from folder:" : "Aplikacja została usunięta z folderu:";
                    statusTb.Text = SharedTheme.AppDisplayName + (isEn ? " was successfully uninstalled." : " został pomyślnie odinstalowany.");
                    cancelBtn.Visibility = Visibility.Collapsed;
                    closeBtn.IsEnabled = true;
                    langBtn.IsEnabled = true;
                    uninstallBtn.Content = isEn ? "Finish" : "Zakończ";
                    uninstallBtn.IsEnabled = true;
                }
                catch (Exception ex)
                {
                    isUninstalling = false;
                    statusBadge.Text = isEn ? "Error" : "Błąd";
                    statusTb.Text = (isEn ? "Failed to complete uninstall: " : "Nie udało się dokończyć deinstalacji: ") + ex.Message;
                    cancelBtn.IsEnabled = true;
                    closeBtn.IsEnabled = true;
                    langBtn.IsEnabled = true;
                    uninstallBtn.IsEnabled = true;
                    chkUserData.IsEnabled = hasUserData;
                }
            };

            if (SharedTheme.IsProtectedDirectory(installDir))
            {
                statusBadge.Text = "Zablokowano";
                statusTb.Text = "Ze względów bezpieczeństwa odmówiono odinstalowania z folderu systemowego lub Pulpitu.";
                uninstallBtn.IsEnabled = false;
                chkUserData.IsEnabled = false;
            }
            else if (!File.Exists(Path.Combine(installDir, SharedTheme.ExeFileName)) && string.IsNullOrEmpty(registeredLoc))
            {
                statusTb.Text = "Uwaga: w tym folderze nie wykryto pliku " + SharedTheme.ExeFileName + " — usunięte zostaną tylko ewentualne skróty i wpis rejestru.";
            }

            win.Closed += delegate
            {
                if (uninstallDone)
                {
                    ScheduleSelfCleanup(installDir, selfExePath, registeredLoc);
                }
            };

            app.Run(win);
        }
    }
}
