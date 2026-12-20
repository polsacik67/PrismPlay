using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;

namespace YtmInstaller
{
    public static class InstallerProgram
    {
        private static void TryPinShortcutToTaskbar(string shortcutPath)
        {
            try
            {
                if (string.IsNullOrEmpty(shortcutPath) || !File.Exists(shortcutPath)) return;
                string dir = Path.GetDirectoryName(shortcutPath);
                string file = Path.GetFileName(shortcutPath);
                Type shellType = Type.GetTypeFromProgID("Shell.Application");
                if (shellType == null) return;
                dynamic shell = Activator.CreateInstance(shellType);
                dynamic folder = shell.NameSpace(dir);
                dynamic item = folder.ParseName(file);
                if (item == null) return;
                foreach (dynamic verb in item.Verbs())
                {
                    string name = (verb.Name as string ?? string.Empty).Replace("&", "").Trim();
                    if (name.IndexOf("taskbar", StringComparison.OrdinalIgnoreCase) >= 0
                        || name.IndexOf("paska zadań", StringComparison.OrdinalIgnoreCase) >= 0
                        || name.IndexOf("pasku zadań", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        verb.DoIt();
                        break;
                    }
                }
            }
            catch { }
        }

        private static long PerformInstallCore(
            string targetDir,
            bool addDesktop,
            bool addStart,
            bool pinTaskbar,
            bool registerUninstall,
            Action<int, int> onProgress)
        {
            targetDir = SharedTheme.NormalizeDirPath(targetDir);
            if (SharedTheme.IsProtectedDirectory(targetDir))
            {
                throw new InvalidOperationException("Odmowa instalacji w chronionym katalogu systemowym lub użytkownika.");
            }
            string root = Path.GetPathRoot(targetDir);
            if (!string.IsNullOrEmpty(root) && root.Length >= 2 && char.IsLetter(root[0]))
            {
                DriveInfo di = new DriveInfo(root);
                if (di.IsReady && di.AvailableFreeSpace < 450L * 1024L * 1024L)
                {
                    throw new InvalidOperationException("Za mało miejsca na wybranym dysku (wymagane ok. 450 MB).");
                }
            }

            SharedTheme.StopRunningAppInstances(targetDir);
            Directory.CreateDirectory(targetDir);
            string normalizedDest = Path.GetFullPath(targetDir).TrimEnd('\\') + "\\";
            long bytesSum = 0;
            System.Collections.Generic.List<string> installedFiles = new System.Collections.Generic.List<string>();

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream zipStream = asm.GetManifestResourceStream("app-payload.zip"))
            {
                if (zipStream == null)
                {
                    throw new InvalidOperationException("Brak osadzonej paczki aplikacji.");
                }
                using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read))
                {
                    int total = archive.Entries.Count;
                    int done = 0;
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        done++;
                        string relPath = entry.FullName.Replace('/', '\\').TrimStart('\\');
                        if (string.IsNullOrEmpty(relPath)) continue;

                        string fullOut = Path.GetFullPath(Path.Combine(normalizedDest, relPath));
                        if (!fullOut.StartsWith(normalizedDest, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        string lowerRel = relPath.ToLowerInvariant();
                        bool isNodeModule = lowerRel.StartsWith("resources\\app\\node_modules\\");
                        if (!isNodeModule && (
                            lowerRel == "cookies"
                            || lowerRel.EndsWith("\\cookies")
                            || lowerRel.EndsWith("\\cookies-journal")
                            || lowerRel.StartsWith("user data\\")
                            || lowerRel.Contains("\\user data\\")
                            || lowerRel.EndsWith("theme-config.json")
                            || lowerRel.EndsWith("listening-stats.json")))
                        {
                            continue;
                        }

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(fullOut);
                        }
                        else
                        {
                            string parentDir = Path.GetDirectoryName(fullOut);
                            if (!string.IsNullOrEmpty(parentDir)) Directory.CreateDirectory(parentDir);
                            entry.ExtractToFile(fullOut, true);
                            installedFiles.Add(relPath);
                            bytesSum += entry.Length;
                        }

                        if (onProgress != null && (done == total || done % 8 == 0))
                        {
                            onProgress(done, total);
                        }
                    }
                }
            }

            string uninstallPath = Path.Combine(normalizedDest, SharedTheme.UninstallExeName);
            using (Stream uninstStream = asm.GetManifestResourceStream("Uninstall.exe"))
            {
                if (uninstStream != null)
                {
                    using (FileStream fs = new FileStream(uninstallPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        uninstStream.CopyTo(fs);
                    }
                    bytesSum += new FileInfo(uninstallPath).Length;
                }
            }

            string manifestPath = Path.Combine(normalizedDest, SharedTheme.ManifestFileName);
            File.WriteAllLines(manifestPath, installedFiles.ToArray(), System.Text.Encoding.UTF8);

            string mainExe = Path.Combine(normalizedDest, SharedTheme.ExeFileName);

            if (addDesktop)
            {
                string desktopLnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    SharedTheme.AppDisplayName + ".lnk");
                SharedTheme.CreateShortcut(desktopLnk, mainExe, normalizedDest, SharedTheme.AppDisplayName + " — Dynamic Glass Client");
            }

            if (addStart)
            {
                string startFolder = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                    "Programs",
                    SharedTheme.AppDisplayName);
                string startLnk = Path.Combine(startFolder, SharedTheme.AppDisplayName + ".lnk");
                SharedTheme.CreateShortcut(
                    startLnk,
                    mainExe,
                    normalizedDest,
                    SharedTheme.AppDisplayName);
                SharedTheme.CreateShortcut(
                    Path.Combine(startFolder, "Odinstaluj " + SharedTheme.AppDisplayName + ".lnk"),
                    uninstallPath,
                    normalizedDest,
                    "Odinstaluj " + SharedTheme.AppDisplayName);
                if (pinTaskbar)
                {
                    TryPinShortcutToTaskbar(startLnk);
                }
            }
            else if (pinTaskbar)
            {
                string tempLnk = Path.Combine(Path.GetTempPath(), SharedTheme.AppDisplayName + ".lnk");
                SharedTheme.CreateShortcut(tempLnk, mainExe, normalizedDest, SharedTheme.AppDisplayName);
                TryPinShortcutToTaskbar(tempLnk);
            }

            if (registerUninstall)
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(SharedTheme.RegistryKeyPath))
                {
                    if (key != null)
                    {
                        key.SetValue("DisplayName", SharedTheme.AppDisplayName, RegistryValueKind.String);
                        key.SetValue("DisplayIcon", mainExe + ",0", RegistryValueKind.String);
                        key.SetValue("UninstallString", "\"" + uninstallPath + "\"", RegistryValueKind.String);
                        key.SetValue("QuietUninstallString", "\"" + uninstallPath + "\" /silent", RegistryValueKind.String);
                        key.SetValue("InstallLocation", normalizedDest.TrimEnd('\\'), RegistryValueKind.String);
                        key.SetValue("Publisher", "PrismPlay Contributors (Dynamic Glass)", RegistryValueKind.String);
                        key.SetValue("DisplayVersion", "1.1.0", RegistryValueKind.String);
                        key.SetValue("EstimatedSize", (int)Math.Max(1024, bytesSum / 1024), RegistryValueKind.DWord);
                        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
            }

            return bytesSum;
        }

        [STAThread]
        public static int Main(string[] args)
        {
            if (args != null)
            {
                bool isSilent = false;
                bool addDesktop = true;
                bool addStart = true;
                bool registerUninstall = true;
                string silentDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Programs",
                    SharedTheme.AppDisplayName);

                foreach (string a in args)
                {
                    if (string.Equals(a, "/silent", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(a, "-silent", StringComparison.OrdinalIgnoreCase))
                    {
                        isSilent = true;
                    }
                    else if (string.Equals(a, "/nodesktop", StringComparison.OrdinalIgnoreCase))
                    {
                        addDesktop = false;
                    }
                    else if (string.Equals(a, "/nostart", StringComparison.OrdinalIgnoreCase))
                    {
                        addStart = false;
                    }
                    else if (string.Equals(a, "/noregistry", StringComparison.OrdinalIgnoreCase))
                    {
                        registerUninstall = false;
                    }
                    else if (a != null && a.StartsWith("/dir=", StringComparison.OrdinalIgnoreCase))
                    {
                        string v = a.Substring(5).Trim().Trim('"');
                        if (!string.IsNullOrEmpty(v)) silentDir = v;
                    }
                }

                if (isSilent)
                {
                    try
                    {
                        PerformInstallCore(silentDir, addDesktop, addStart, false, registerUninstall, null);
                        return 0;
                    }
                    catch
                    {
                        return 1;
                    }
                }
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
                "Instalator " + SharedTheme.AppDisplayName,
                "Nieoficjalny klient desktopowy • Dynamic Glass Edition",
                560,
                525,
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
            layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            layout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            // Privacy pill card
            Border privacyCard = SharedTheme.CreateGlassCard(new Thickness(14, 10, 14, 10));
            privacyCard.Margin = new Thickness(0, 0, 0, 12);
            privacyCard.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1D22C55E"));
            privacyCard.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#4422C55E"));

            TextBlock privacyTxt = new TextBlock();
            privacyTxt.Text = "Czysta paczka dystrybucyjna: nie zawiera żadnych prywatnych ciasteczek Google, sesji logowania, motywów ani statystyk.";
            privacyTxt.TextWrapping = TextWrapping.Wrap;
            privacyTxt.FontSize = 12;
            privacyTxt.Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#DCFCE7"));
            privacyCard.Child = privacyTxt;

            // Path card
            Border pathCard = SharedTheme.CreateGlassCard(new Thickness(14, 12, 14, 12));
            pathCard.Margin = new Thickness(0, 0, 0, 12);
            StackPanel pathStack = new StackPanel();

            TextBlock pathLbl = new TextBlock();
            pathLbl.Text = "Folder docelowy instalacji";
            pathLbl.FontSize = 11.5;
            pathLbl.Foreground = new SolidColorBrush(SharedTheme.MutedColor);
            pathLbl.Margin = new Thickness(0, 0, 0, 6);

            Grid pathRow = new Grid();
            pathRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            pathRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            string defaultDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                SharedTheme.AppDisplayName);
            try
            {
                using (RegistryKey existingKey = Registry.CurrentUser.OpenSubKey(SharedTheme.RegistryKeyPath))
                {
                    if (existingKey != null)
                    {
                        string existingLoc = existingKey.GetValue("InstallLocation") as string;
                        if (!string.IsNullOrEmpty(existingLoc))
                        {
                            defaultDir = existingLoc.TrimEnd('\\');
                        }
                    }
                }
            }
            catch { }

            Border pathBoxWrap = new Border();
            pathBoxWrap.CornerRadius = new CornerRadius(9);
            pathBoxWrap.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#18FFFFFF"));
            pathBoxWrap.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#28FFFFFF"));
            pathBoxWrap.BorderThickness = new Thickness(1);
            pathBoxWrap.Padding = new Thickness(10, 6, 10, 6);
            pathBoxWrap.Margin = new Thickness(0, 0, 8, 0);

            TextBox pathBox = new TextBox();
            pathBox.Text = defaultDir;
            pathBox.Background = Brushes.Transparent;
            pathBox.BorderThickness = new Thickness(0);
            pathBox.Foreground = new SolidColorBrush(SharedTheme.TextColor);
            pathBox.CaretBrush = Brushes.White;
            pathBox.FontSize = 12.5;
            pathBox.VerticalContentAlignment = VerticalAlignment.Center;
            pathBoxWrap.Child = pathBox;

            Button browseBtn = SharedTheme.CreatePillButton("Przeglądaj...", false);
            browseBtn.Height = 32;
            browseBtn.Click += delegate
            {
                using (System.Windows.Forms.FolderBrowserDialog fbd = new System.Windows.Forms.FolderBrowserDialog())
                {
                    fbd.Description = (isEn ? "Select destination folder for " : "Wybierz folder docelowy dla ") + SharedTheme.AppDisplayName;
                    fbd.SelectedPath = Directory.Exists(pathBox.Text) ? pathBox.Text : defaultDir;
                    if (fbd.ShowDialog() == System.Windows.Forms.DialogResult.OK && !string.IsNullOrEmpty(fbd.SelectedPath))
                    {
                        string chosen = fbd.SelectedPath;
                        if (!chosen.EndsWith(SharedTheme.AppDisplayName, StringComparison.OrdinalIgnoreCase))
                        {
                            chosen = Path.Combine(chosen, SharedTheme.AppDisplayName);
                        }
                        pathBox.Text = chosen;
                    }
                }
            };

            Grid.SetColumn(pathBoxWrap, 0);
            Grid.SetColumn(browseBtn, 1);
            pathRow.Children.Add(pathBoxWrap);
            pathRow.Children.Add(browseBtn);
            pathStack.Children.Add(pathLbl);
            pathStack.Children.Add(pathRow);
            pathCard.Child = pathStack;

            // Options card
            Border optsCard = SharedTheme.CreateGlassCard(new Thickness(14, 10, 14, 10));
            optsCard.Margin = new Thickness(0, 0, 0, 12);
            StackPanel optsStack = new StackPanel();

            CheckBox chkDesktop = SharedTheme.CreateGlassCheckBox("Utwórz skrót na Pulpicie", true);
            CheckBox chkStartMenu = SharedTheme.CreateGlassCheckBox("Dodaj do Menu Start (wraz z deinstalatorem)", true);
            CheckBox chkTaskbar = SharedTheme.CreateGlassCheckBox("Przypnij do paska zadań", false);
            CheckBox chkLaunchAfter = SharedTheme.CreateGlassCheckBox("Uruchom aplikację po instalacji", true);

            optsStack.Children.Add(chkDesktop);
            optsStack.Children.Add(chkStartMenu);
            optsStack.Children.Add(chkTaskbar);
            optsStack.Children.Add(chkLaunchAfter);
            optsCard.Child = optsStack;

            // Progress area
            StackPanel progressPanel = new StackPanel();
            progressPanel.VerticalAlignment = VerticalAlignment.Center;

            Grid progLabelRow = new Grid();
            progLabelRow.Margin = new Thickness(0, 0, 0, 6);
            progLabelRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            progLabelRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            TextBlock statusTb = new TextBlock();
            statusTb.Text = "Gotowy do instalacji (zostanie też zainstalowany deinstalator Uninstall.exe).";
            statusTb.FontSize = 12;
            statusTb.Foreground = new SolidColorBrush(SharedTheme.MutedColor);
            statusTb.TextTrimming = TextTrimming.CharacterEllipsis;

            TextBlock pctTb = new TextBlock();
            pctTb.Text = "";
            pctTb.FontSize = 12;
            pctTb.FontWeight = FontWeights.SemiBold;
            pctTb.Foreground = new SolidColorBrush(SharedTheme.TextColor);
            Grid.SetColumn(statusTb, 0);
            Grid.SetColumn(pctTb, 1);
            progLabelRow.Children.Add(statusTb);
            progLabelRow.Children.Add(pctTb);

            Border fillBar;
            Grid progressBar = SharedTheme.CreateGlassProgressBar(out fillBar);
            progressPanel.Children.Add(progLabelRow);
            progressPanel.Children.Add(progressBar);

            // Footer buttons
            Grid footerGrid = new Grid();
            footerGrid.Margin = new Thickness(0, 14, 0, 0);
            footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            footerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            Button cancelBtn = SharedTheme.CreatePillButton("Anuluj", false);
            cancelBtn.HorizontalAlignment = HorizontalAlignment.Left;
            cancelBtn.Click += delegate { win.Close(); };

            Button installBtn = SharedTheme.CreatePillButton("Zainstaluj teraz", true);

            Grid.SetColumn(cancelBtn, 0);
            Grid.SetColumn(installBtn, 1);
            footerGrid.Children.Add(cancelBtn);
            footerGrid.Children.Add(installBtn);

            Grid.SetRow(privacyCard, 0);
            Grid.SetRow(pathCard, 1);
            Grid.SetRow(optsCard, 2);
            Grid.SetRow(progressPanel, 3);
            Grid.SetRow(footerGrid, 4);

            layout.Children.Add(privacyCard);
            layout.Children.Add(pathCard);
            layout.Children.Add(optsCard);
            layout.Children.Add(progressPanel);
            layout.Children.Add(footerGrid);
            contentHost.Children.Add(layout);

            bool installedOk = false;
            bool isInstalling = false;
            string installedExePath = string.Empty;

            Action applyInstallerLanguage = delegate
            {
                langBtn.Content = isEn ? "EN" : "PL";
                win.Title = (isEn ? "Setup " : "Instalator ") + SharedTheme.AppDisplayName;
                titleTb.Text = (isEn ? "Setup " : "Instalator ") + SharedTheme.AppDisplayName;
                subTb.Text = isEn
                    ? "Unofficial desktop client • Dynamic Glass Edition"
                    : "Nieoficjalny klient desktopowy • Dynamic Glass Edition";
                privacyTxt.Text = isEn
                    ? "Clean distribution package: contains no private Google cookies, login sessions, themes, or statistics."
                    : "Czysta paczka dystrybucyjna: nie zawiera żadnych prywatnych ciasteczek Google, sesji logowania, motywów ani statystyk.";
                pathLbl.Text = isEn ? "Destination folder" : "Folder docelowy instalacji";
                browseBtn.Content = isEn ? "Browse..." : "Przeglądaj...";
                chkDesktop.Content = isEn ? "Create Desktop shortcut" : "Utwórz skrót na Pulpicie";
                chkStartMenu.Content = isEn ? "Add to Start Menu (with uninstaller)" : "Dodaj do Menu Start (wraz z deinstalatorem)";
                chkTaskbar.Content = isEn ? "Pin to Taskbar" : "Przypnij do paska zadań";
                chkLaunchAfter.Content = isEn ? "Launch app after installation" : "Uruchom aplikację po instalacji";
                if (!isInstalling && !installedOk)
                {
                    statusTb.Text = isEn
                        ? "Ready to install (Uninstall.exe will also be installed)."
                        : "Gotowy do instalacji (zostanie też zainstalowany deinstalator Uninstall.exe).";
                    cancelBtn.Content = isEn ? "Cancel" : "Anuluj";
                    installBtn.Content = isEn ? "Install now" : "Zainstaluj teraz";
                }
                else if (installedOk)
                {
                    statusBadge.Text = isEn ? "Installed" : "Zainstalowano";
                    statusTb.Text = isEn
                        ? "Installation complete! Uninstaller is available in Windows Apps & Start Menu."
                        : "Instalacja zakończona! Deinstalator jest dostępny w Aplikacje Windows oraz Menu Start.";
                    cancelBtn.Content = isEn ? "Close" : "Zamknij";
                    installBtn.Content = (isEn ? "Launch " : "Uruchom ") + SharedTheme.AppDisplayName;
                }
            };

            langBtn.Click += delegate
            {
                if (isInstalling) return;
                isEn = !isEn;
                applyInstallerLanguage();
            };

            win.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e)
            {
                if (isInstalling) e.Cancel = true;
            };

            installBtn.Click += async delegate
            {
                if (installedOk)
                {
                    if (!string.IsNullOrEmpty(installedExePath) && File.Exists(installedExePath))
                    {
                        Process.Start(new ProcessStartInfo(installedExePath) { WorkingDirectory = Path.GetDirectoryName(installedExePath) });
                    }
                    win.Close();
                    return;
                }

                string targetDir = (pathBox.Text ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(targetDir))
                {
                    statusTb.Text = isEn ? "Please enter a valid installation path." : "Podaj prawidłową ścieżkę instalacji.";
                    return;
                }
                try
                {
                    targetDir = SharedTheme.NormalizeDirPath(targetDir);
                    string root = Path.GetPathRoot(targetDir);
                    if (SharedTheme.IsProtectedDirectory(targetDir))
                    {
                        statusTb.Text = isEn
                            ? "Choose a dedicated subfolder (e.g. ...\\" + SharedTheme.AppDisplayName + ") instead of a system folder or Desktop."
                            : "Wybierz osobny podfolder (np. ...\\" + SharedTheme.AppDisplayName + ") zamiast folderu systemowego lub Pulpitu.";
                        return;
                    }
                    if (!string.IsNullOrEmpty(root) && root.Length >= 2 && char.IsLetter(root[0]))
                    {
                        DriveInfo di = new DriveInfo(root);
                        if (di.IsReady && di.AvailableFreeSpace < 450L * 1024L * 1024L)
                        {
                            statusTb.Text = isEn
                                ? "Not enough free space on the selected drive (~450 MB required)."
                                : "Za mało miejsca na wybranym dysku (wymagane ok. 450 MB).";
                            return;
                        }
                    }
                }
                catch
                {
                    statusTb.Text = isEn ? "The selected installation path is invalid." : "Wybrana ścieżka instalacji jest nieprawidłowa.";
                    return;
                }

                bool addDesktop = chkDesktop.IsChecked == true;
                bool addStart = chkStartMenu.IsChecked == true;
                bool pinTaskbar = chkTaskbar.IsChecked == true;
                bool launchNow = chkLaunchAfter.IsChecked == true;

                isInstalling = true;
                langBtn.IsEnabled = false;
                installBtn.IsEnabled = false;
                browseBtn.IsEnabled = false;
                pathBox.IsEnabled = false;
                pathBoxWrap.Opacity = 0.6;
                chkDesktop.IsEnabled = false;
                chkStartMenu.IsEnabled = false;
                chkTaskbar.IsEnabled = false;
                chkLaunchAfter.IsEnabled = false;
                cancelBtn.IsEnabled = false;
                closeBtn.IsEnabled = false;
                statusBadge.Text = isEn ? "Installing..." : "Instalacja...";
                statusTb.Text = isEn ? "Closing running app and preparing files..." : "Zamykanie uruchomionej aplikacji i przygotowywanie plików...";

                try
                {
                    long totalBytesExtracted = await Task.Run(delegate
                    {
                        return PerformInstallCore(targetDir, addDesktop, addStart, pinTaskbar, true, delegate(int curDone, int curTotal)
                        {
                            win.Dispatcher.BeginInvoke(new Action(delegate
                            {
                                double ratio = curTotal > 0 ? (double)curDone / curTotal : 1.0;
                                double maxW = progressBar.ActualWidth > 0 ? progressBar.ActualWidth : 480.0;
                                fillBar.Width = Math.Max(6, maxW * ratio);
                                pctTb.Text = string.Format("{0}%", (int)Math.Round(ratio * 100));
                                statusTb.Text = string.Format(isEn ? "Extracting files ({0}/{1})..." : "Rozpakowywanie plików ({0}/{1})...", curDone, curTotal);
                            }));
                        });
                    });

                    isInstalling = false;
                    installedOk = true;
                    installedExePath = Path.Combine(targetDir, SharedTheme.ExeFileName);
                    try
                    {
                        string appDataDir = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                            SharedTheme.UserDataFolderName);
                        Directory.CreateDirectory(appDataDir);
                        string chosenLang = isEn ? "en" : "pl";
                        File.WriteAllText(Path.Combine(appDataDir, "prism-lang.txt"), chosenLang, System.Text.Encoding.UTF8);
                        string themeCfgPath = Path.Combine(appDataDir, "theme-config.json");
                        if (File.Exists(themeCfgPath))
                        {
                            string cfgJson = File.ReadAllText(themeCfgPath, System.Text.Encoding.UTF8);
                            if (System.Text.RegularExpressions.Regex.IsMatch(cfgJson, "\"language\"\\s*:\\s*\"(pl|en)\""))
                            {
                                cfgJson = System.Text.RegularExpressions.Regex.Replace(cfgJson, "\"language\"\\s*:\\s*\"(pl|en)\"", "\"language\": \"" + chosenLang + "\"");
                            }
                            else
                            {
                                int braceIdx = cfgJson.IndexOf('{');
                                if (braceIdx >= 0)
                                {
                                    cfgJson = cfgJson.Insert(braceIdx + 1, "\n  \"language\": \"" + chosenLang + "\",");
                                }
                            }
                            File.WriteAllText(themeCfgPath, cfgJson, System.Text.Encoding.UTF8);
                        }
                    }
                    catch { }
                    fillBar.Width = progressBar.ActualWidth > 0 ? progressBar.ActualWidth : 480.0;
                    pctTb.Text = "100%";
                    statusBadge.Text = isEn ? "Installed" : "Zainstalowano";
                    closeBtn.IsEnabled = true;
                    langBtn.IsEnabled = true;

                    if (launchNow && File.Exists(installedExePath))
                    {
                        statusTb.Text = (isEn ? "Installation complete! Launching " : "Instalacja zakończona! Uruchamianie ") + SharedTheme.AppDisplayName + "...";
                        await Task.Delay(550);
                        try
                        {
                            Process.Start(new ProcessStartInfo(installedExePath) { WorkingDirectory = targetDir });
                        }
                        catch { }
                        win.Close();
                        return;
                    }

                    statusTb.Text = isEn
                        ? "Installation complete! Uninstaller is available in Windows Apps & Start Menu."
                        : "Instalacja zakończona! Deinstalator jest dostępny w Aplikacje Windows oraz Menu Start.";
                    cancelBtn.Content = isEn ? "Close" : "Zamknij";
                    cancelBtn.IsEnabled = true;
                    installBtn.Content = (isEn ? "Launch " : "Uruchom ") + SharedTheme.AppDisplayName;
                    installBtn.IsEnabled = true;
                }
                catch (Exception ex)
                {
                    isInstalling = false;
                    statusBadge.Text = isEn ? "Error" : "Błąd";
                    statusTb.Text = (isEn ? "Installation error: " : "Błąd instalacji: ") + ex.Message;
                    langBtn.IsEnabled = true;
                    cancelBtn.IsEnabled = true;
                    closeBtn.IsEnabled = true;
                    installBtn.IsEnabled = true;
                    browseBtn.IsEnabled = true;
                    pathBox.IsEnabled = true;
                    pathBoxWrap.Opacity = 1.0;
                    chkDesktop.IsEnabled = true;
                    chkStartMenu.IsEnabled = true;
                    chkTaskbar.IsEnabled = true;
                    chkLaunchAfter.IsEnabled = true;
                }
            };

            app.Run(win);
            return 0;
        }
    }
}
