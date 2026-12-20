using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;

namespace YtmInstaller
{
    internal static class SharedTheme
    {
        public const string AppDisplayName = "PrismPlay";
        public const string ExeFileName = "PrismPlay.exe";
        public const string UninstallExeName = "Uninstall.exe";
        public const string ManifestFileName = "install-manifest.txt";
        public const string RegistryKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\PrismPlay";
        public const string UserDataFolderName = "PrismPlay";

        public static readonly Color BgColor = (Color)ColorConverter.ConvertFromString("#07070B");
        public static readonly Color SurfaceColor = (Color)ColorConverter.ConvertFromString("#CC12121A");
        public static readonly Color CardColor = (Color)ColorConverter.ConvertFromString("#8A171722");
        public static readonly Color AccentColor = (Color)ColorConverter.ConvertFromString("#FF375F");
        public static readonly Color AccentViolet = (Color)ColorConverter.ConvertFromString("#A855F7");
        public static readonly Color TextColor = (Color)ColorConverter.ConvertFromString("#F4F4F5");
        public static readonly Color MutedColor = (Color)ColorConverter.ConvertFromString("#A1A1B5");
        public static readonly Color BorderColor = (Color)ColorConverter.ConvertFromString("#26FFFFFF");

        public static Brush CreateAccentGradientBrush()
        {
            LinearGradientBrush b = new LinearGradientBrush();
            b.StartPoint = new Point(0, 0);
            b.EndPoint = new Point(1, 0);
            b.GradientStops.Add(new GradientStop(AccentColor, 0.0));
            b.GradientStops.Add(new GradientStop(AccentViolet, 1.0));
            return b;
        }

        public static Window CreateGlassShell(
            string title,
            string subtitle,
            double width,
            double height,
            out Grid contentHost,
            out TextBlock statusBadge,
            out Button closeBtn,
            out TextBlock titleTbOut,
            out TextBlock subTbOut,
            out Button langBtnOut)
        {
            Window win = new Window();
            win.Title = title;
            win.Width = width;
            win.Height = height;
            win.WindowStyle = WindowStyle.None;
            win.AllowsTransparency = true;
            win.Background = Brushes.Transparent;
            win.ResizeMode = ResizeMode.CanMinimize;
            win.WindowStartupLocation = WindowStartupLocation.CenterScreen;
            win.FontFamily = new FontFamily("Segoe UI");
            win.Foreground = new SolidColorBrush(TextColor);

            try
            {
                Stream icoStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-icon.ico");
                if (icoStream != null)
                {
                    win.Icon = BitmapFrame.Create(icoStream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                }
            }
            catch { }

            Border outerShadowWrap = new Border();
            outerShadowWrap.Margin = new Thickness(16);
            outerShadowWrap.CornerRadius = new CornerRadius(18);
            outerShadowWrap.Background = new SolidColorBrush(BgColor);
            outerShadowWrap.BorderBrush = new SolidColorBrush(BorderColor);
            outerShadowWrap.BorderThickness = new Thickness(1);
            outerShadowWrap.Effect = new DropShadowEffect
            {
                Color = Colors.Black,
                BlurRadius = 26,
                ShadowDepth = 4,
                Opacity = 0.72
            };

            Grid backdropGrid = new Grid();
            backdropGrid.ClipToBounds = true;

            System.Windows.Shapes.Rectangle clipMask = new System.Windows.Shapes.Rectangle();
            clipMask.RadiusX = 18;
            clipMask.RadiusY = 18;
            backdropGrid.Loaded += delegate
            {
                RectangleGeometry geom = new RectangleGeometry(new Rect(0, 0, backdropGrid.ActualWidth, backdropGrid.ActualHeight), 18, 18);
                backdropGrid.Clip = geom;
            };
            backdropGrid.SizeChanged += delegate
            {
                RectangleGeometry geom = new RectangleGeometry(new Rect(0, 0, backdropGrid.ActualWidth, backdropGrid.ActualHeight), 18, 18);
                backdropGrid.Clip = geom;
            };

            // Dynamic Glass multi-layer radial glow matching the app screenshot
            RadialGradientBrush topLeftGlow = new RadialGradientBrush();
            topLeftGlow.Center = new Point(0.16, 0.12);
            topLeftGlow.GradientOrigin = new Point(0.16, 0.12);
            topLeftGlow.RadiusX = 0.75;
            topLeftGlow.RadiusY = 0.75;
            topLeftGlow.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#44FF375F"), 0.0));
            topLeftGlow.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#00FF375F"), 1.0));
            System.Windows.Shapes.Rectangle glowLayer1 = new System.Windows.Shapes.Rectangle();
            glowLayer1.Fill = topLeftGlow;
            glowLayer1.IsHitTestVisible = false;

            RadialGradientBrush bottomRightGlow = new RadialGradientBrush();
            bottomRightGlow.Center = new Point(0.86, 0.88);
            bottomRightGlow.GradientOrigin = new Point(0.86, 0.88);
            bottomRightGlow.RadiusX = 0.7;
            bottomRightGlow.RadiusY = 0.7;
            bottomRightGlow.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#2C7C3AED"), 0.0));
            bottomRightGlow.GradientStops.Add(new GradientStop((Color)ColorConverter.ConvertFromString("#007C3AED"), 1.0));
            System.Windows.Shapes.Rectangle glowLayer2 = new System.Windows.Shapes.Rectangle();
            glowLayer2.Fill = bottomRightGlow;
            glowLayer2.IsHitTestVisible = false;

            backdropGrid.Children.Add(glowLayer1);
            backdropGrid.Children.Add(glowLayer2);

            Grid mainLayout = new Grid();
            mainLayout.Margin = new Thickness(24, 20, 24, 22);
            mainLayout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            mainLayout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            // Header bar
            Grid headerGrid = new Grid();
            headerGrid.Margin = new Thickness(0, 0, 0, 16);
            headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            headerGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            Border iconFrame = new Border();
            iconFrame.Width = 42;
            iconFrame.Height = 42;
            iconFrame.CornerRadius = new CornerRadius(12);
            iconFrame.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#20FFFFFF"));
            iconFrame.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#30FFFFFF"));
            iconFrame.BorderThickness = new Thickness(1);
            iconFrame.Margin = new Thickness(0, 0, 14, 0);

            try
            {
                Stream iconStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-icon.ico");
                if (iconStream != null)
                {
                    Image img = new Image();
                    img.Source = BitmapFrame.Create(iconStream, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                    img.Width = 26;
                    img.Height = 26;
                    RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
                    iconFrame.Child = img;
                }
            }
            catch { }

            StackPanel titleStack = new StackPanel();
            titleStack.VerticalAlignment = VerticalAlignment.Center;

            StackPanel titleRow = new StackPanel();
            titleRow.Orientation = Orientation.Horizontal;
            titleRow.VerticalAlignment = VerticalAlignment.Center;

            TextBlock titleTb = new TextBlock();
            titleTb.Text = title;
            titleTb.FontSize = 18;
            titleTb.FontWeight = FontWeights.SemiBold;
            titleTb.Foreground = new SolidColorBrush(TextColor);
            titleRow.Children.Add(titleTb);

            Border pillBadge = new Border();
            pillBadge.CornerRadius = new CornerRadius(99);
            pillBadge.Padding = new Thickness(8, 2, 8, 2);
            pillBadge.Margin = new Thickness(10, 0, 0, 0);
            pillBadge.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2AFF375F"));
            pillBadge.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#66FF375F"));
            pillBadge.BorderThickness = new Thickness(1);
            pillBadge.VerticalAlignment = VerticalAlignment.Center;

            statusBadge = new TextBlock();
            statusBadge.Text = "Dynamic Glass";
            statusBadge.FontSize = 10.5;
            statusBadge.FontWeight = FontWeights.SemiBold;
            statusBadge.Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#FFD5DF"));
            pillBadge.Child = statusBadge;
            titleRow.Children.Add(pillBadge);

            TextBlock subTb = new TextBlock();
            subTb.Text = subtitle;
            subTb.FontSize = 12;
            subTb.Foreground = new SolidColorBrush(MutedColor);
            subTb.Margin = new Thickness(0, 2, 0, 0);

            titleStack.Children.Add(titleRow);
            titleStack.Children.Add(subTb);

            titleTbOut = titleTb;
            subTbOut = subTb;

            langBtnOut = CreateMiniIconButton("PL");
            langBtnOut.Width = 42;
            langBtnOut.FontSize = 11.5;
            langBtnOut.FontWeight = FontWeights.SemiBold;
            langBtnOut.Margin = new Thickness(0, 0, 8, 0);
            langBtnOut.ToolTip = "Zmień język / Switch language (PL / EN)";

            closeBtn = CreateMiniIconButton("✕");
            closeBtn.ToolTip = "Zamknij / Close (Esc)";
            closeBtn.Click += delegate { win.Close(); };

            StackPanel rightControls = new StackPanel();
            rightControls.Orientation = Orientation.Horizontal;
            rightControls.VerticalAlignment = VerticalAlignment.Center;
            rightControls.Children.Add(langBtnOut);
            rightControls.Children.Add(closeBtn);

            Button headerCloseRef = closeBtn;
            win.PreviewKeyDown += delegate(object sender, KeyEventArgs e)
            {
                if (e.Key == Key.Escape && headerCloseRef.IsEnabled)
                {
                    e.Handled = true;
                    win.Close();
                }
            };

            Grid.SetColumn(iconFrame, 0);
            Grid.SetColumn(titleStack, 1);
            Grid.SetColumn(rightControls, 2);
            headerGrid.Children.Add(iconFrame);
            headerGrid.Children.Add(titleStack);
            headerGrid.Children.Add(rightControls);

            contentHost = new Grid();
            Grid.SetRow(headerGrid, 0);
            Grid.SetRow(contentHost, 1);
            mainLayout.Children.Add(headerGrid);
            mainLayout.Children.Add(contentHost);

            backdropGrid.Children.Add(mainLayout);
            outerShadowWrap.Child = backdropGrid;
            win.Content = outerShadowWrap;

            win.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e)
            {
                DependencyObject src = e.OriginalSource as DependencyObject;
                while (src != null)
                {
                    if (src is Button || src is TextBox || src is CheckBox)
                    {
                        return;
                    }
                    src = VisualTreeHelper.GetParent(src);
                }
                if (e.ButtonState == MouseButtonState.Pressed)
                {
                    try { win.DragMove(); } catch { }
                }
            };

            return win;
        }

        public static Border CreateGlassCard(Thickness padding)
        {
            Border card = new Border();
            card.Background = new SolidColorBrush(CardColor);
            card.BorderBrush = new SolidColorBrush(BorderColor);
            card.BorderThickness = new Thickness(1);
            card.CornerRadius = new CornerRadius(14);
            card.Padding = padding;
            return card;
        }

        public static Button CreateMiniIconButton(string glyph)
        {
            Button btn = new Button();
            btn.Content = glyph;
            btn.Width = 30;
            btn.Height = 30;
            btn.Cursor = Cursors.Hand;
            btn.FontSize = 13;
            btn.Foreground = new SolidColorBrush(MutedColor);

            ControlTemplate tpl = new ControlTemplate(typeof(Button));
            FrameworkElementFactory bd = new FrameworkElementFactory(typeof(Border), "bd");
            bd.SetValue(Border.CornerRadiusProperty, new CornerRadius(99));
            bd.SetValue(Border.BackgroundProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#16FFFFFF")));
            bd.SetValue(Border.BorderBrushProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#24FFFFFF")));
            bd.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            bd.AppendChild(cp);
            tpl.VisualTree = bd;

            Trigger hover = new Trigger { Property = UIElement.IsMouseOverProperty, Value = true };
            hover.Setters.Add(new Setter(Border.BackgroundProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#28FFFFFF")), "bd"));
            hover.Setters.Add(new Setter(Control.ForegroundProperty, Brushes.White));
            tpl.Triggers.Add(hover);

            btn.Template = tpl;
            return btn;
        }

        public static Button CreatePillButton(string text, bool primary)
        {
            Button btn = new Button();
            btn.Content = text;
            btn.Height = 38;
            btn.Padding = new Thickness(18, 0, 18, 0);
            btn.Cursor = Cursors.Hand;
            btn.FontSize = 13;
            btn.FontWeight = FontWeights.SemiBold;
            btn.Foreground = Brushes.White;

            ControlTemplate tpl = new ControlTemplate(typeof(Button));
            FrameworkElementFactory bd = new FrameworkElementFactory(typeof(Border), "bd");
            bd.SetValue(Border.CornerRadiusProperty, new CornerRadius(11));
            bd.SetValue(Border.PaddingProperty, new Thickness(18, 0, 18, 0));
            if (primary)
            {
                bd.SetValue(Border.BackgroundProperty, CreateAccentGradientBrush());
            }
            else
            {
                bd.SetValue(Border.BackgroundProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1CFFFFFF")));
                bd.SetValue(Border.BorderBrushProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2EFFFFFF")));
                bd.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            }

            FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            bd.AppendChild(cp);
            tpl.VisualTree = bd;

            Trigger hover = new Trigger { Property = UIElement.IsMouseOverProperty, Value = true };
            if (primary)
            {
                hover.Setters.Add(new Setter(Border.OpacityProperty, 0.90, "bd"));
            }
            else
            {
                hover.Setters.Add(new Setter(Border.BackgroundProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2CFFFFFF")), "bd"));
            }
            tpl.Triggers.Add(hover);

            Trigger disabled = new Trigger { Property = UIElement.IsEnabledProperty, Value = false };
            disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.45, "bd"));
            tpl.Triggers.Add(disabled);

            btn.Template = tpl;
            return btn;
        }

        public static CheckBox CreateGlassCheckBox(string label, bool isChecked)
        {
            CheckBox cb = new CheckBox();
            TextBlock labelTb = new TextBlock();
            labelTb.Text = label;
            labelTb.TextWrapping = TextWrapping.Wrap;
            labelTb.VerticalAlignment = VerticalAlignment.Center;
            cb.Content = labelTb;
            cb.IsChecked = isChecked;
            cb.Foreground = new SolidColorBrush(TextColor);
            cb.FontSize = 12.5;
            cb.Cursor = Cursors.Hand;
            cb.Margin = new Thickness(0, 5, 0, 5);
            cb.HorizontalAlignment = HorizontalAlignment.Stretch;
            cb.VerticalContentAlignment = VerticalAlignment.Center;

            ControlTemplate tpl = new ControlTemplate(typeof(CheckBox));
            FrameworkElementFactory grid = new FrameworkElementFactory(typeof(Grid), "root");
            FrameworkElementFactory col1 = new FrameworkElementFactory(typeof(ColumnDefinition));
            col1.SetValue(ColumnDefinition.WidthProperty, GridLength.Auto);
            FrameworkElementFactory col2 = new FrameworkElementFactory(typeof(ColumnDefinition));
            col2.SetValue(ColumnDefinition.WidthProperty, new GridLength(1, GridUnitType.Star));
            grid.AppendChild(col1);
            grid.AppendChild(col2);

            FrameworkElementFactory box = new FrameworkElementFactory(typeof(Border), "box");
            box.SetValue(Grid.ColumnProperty, 0);
            box.SetValue(Border.WidthProperty, 18.0);
            box.SetValue(Border.HeightProperty, 18.0);
            box.SetValue(Border.CornerRadiusProperty, new CornerRadius(5));
            box.SetValue(Border.BackgroundProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#18FFFFFF")));
            box.SetValue(Border.BorderBrushProperty, new SolidColorBrush((Color)ColorConverter.ConvertFromString("#44FFFFFF")));
            box.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            box.SetValue(Border.MarginProperty, new Thickness(0, 1, 10, 0));
            box.SetValue(Border.VerticalAlignmentProperty, VerticalAlignment.Top);

            FrameworkElementFactory check = new FrameworkElementFactory(typeof(TextBlock), "chk");
            check.SetValue(TextBlock.TextProperty, "✓");
            check.SetValue(TextBlock.FontSizeProperty, 12.0);
            check.SetValue(TextBlock.FontWeightProperty, FontWeights.Bold);
            check.SetValue(TextBlock.ForegroundProperty, Brushes.White);
            check.SetValue(TextBlock.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            check.SetValue(TextBlock.VerticalAlignmentProperty, VerticalAlignment.Center);
            check.SetValue(UIElement.VisibilityProperty, Visibility.Collapsed);
            box.AppendChild(check);

            FrameworkElementFactory cp = new FrameworkElementFactory(typeof(ContentPresenter));
            cp.SetValue(Grid.ColumnProperty, 1);
            cp.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);

            grid.AppendChild(box);
            grid.AppendChild(cp);
            tpl.VisualTree = grid;

            Trigger checkedTrig = new Trigger { Property = CheckBox.IsCheckedProperty, Value = true };
            checkedTrig.Setters.Add(new Setter(Border.BackgroundProperty, new SolidColorBrush(AccentColor), "box"));
            checkedTrig.Setters.Add(new Setter(Border.BorderBrushProperty, new SolidColorBrush(AccentColor), "box"));
            checkedTrig.Setters.Add(new Setter(UIElement.VisibilityProperty, Visibility.Visible, "chk"));
            tpl.Triggers.Add(checkedTrig);

            Trigger disabledTrig = new Trigger { Property = UIElement.IsEnabledProperty, Value = false };
            disabledTrig.Setters.Add(new Setter(UIElement.OpacityProperty, 0.50, "root"));
            tpl.Triggers.Add(disabledTrig);

            cb.Template = tpl;
            return cb;
        }

        public static Grid CreateGlassProgressBar(out Border fillBar)
        {
            Grid trackWrap = new Grid();
            trackWrap.Height = 8;

            Border track = new Border();
            track.CornerRadius = new CornerRadius(99);
            track.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#1EFFFFFF"));

            fillBar = new Border();
            fillBar.CornerRadius = new CornerRadius(99);
            fillBar.Background = CreateAccentGradientBrush();
            fillBar.HorizontalAlignment = HorizontalAlignment.Left;
            fillBar.Width = 0;
            fillBar.Effect = new DropShadowEffect
            {
                Color = AccentColor,
                BlurRadius = 10,
                ShadowDepth = 0,
                Opacity = 0.55
            };

            trackWrap.Children.Add(track);
            trackWrap.Children.Add(fillBar);
            return trackWrap;
        }

        public static void StopRunningAppInstances(string installDir)
        {
            string normalizedDir = string.Empty;
            try
            {
                normalizedDir = Path.GetFullPath(installDir).TrimEnd('\\') + "\\";
            }
            catch { }

            bool stoppedAny = false;
            Process[] procs = Process.GetProcessesByName("PrismPlay");
            foreach (Process p in procs)
            {
                try
                {
                    bool matches = string.IsNullOrEmpty(normalizedDir);
                    if (!string.IsNullOrEmpty(normalizedDir))
                    {
                        try
                        {
                            string exePath = p.MainModule != null ? p.MainModule.FileName : string.Empty;
                            if (!string.IsNullOrEmpty(exePath))
                            {
                                matches = exePath.StartsWith(normalizedDir, StringComparison.OrdinalIgnoreCase);
                            }
                        }
                        catch
                        {
                            matches = false;
                        }
                    }
                    if (!matches) continue;

                    stoppedAny = true;
                    p.CloseMainWindow();
                    if (!p.WaitForExit(1800))
                    {
                        p.Kill();
                        p.WaitForExit(2000);
                    }
                }
                catch { }
            }
            if (stoppedAny)
            {
                try { System.Threading.Thread.Sleep(250); } catch { }
            }
        }

        public static string NormalizeDirPath(string dirPath)
        {
            if (string.IsNullOrWhiteSpace(dirPath)) return string.Empty;
            string trimmed = dirPath.Trim();
            if (trimmed.Length == 2 && char.IsLetter(trimmed[0]) && trimmed[1] == ':')
            {
                trimmed += "\\";
            }
            string full = Path.GetFullPath(trimmed);
            string root = Path.GetPathRoot(full);
            if (!string.IsNullOrEmpty(root) && string.Equals(full.TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            {
                return root.EndsWith("\\") ? root : (root + "\\");
            }
            return full.TrimEnd('\\');
        }

        public static bool IsProtectedDirectory(string dirPath)
        {
            try
            {
                string normDir = NormalizeDirPath(dirPath);
                if (string.IsNullOrEmpty(normDir)) return true;
                string normNoSlash = normDir.TrimEnd('\\');
                string rootDrive = Path.GetPathRoot(normDir).TrimEnd('\\');
                if (string.Equals(normNoSlash, rootDrive, StringComparison.OrdinalIgnoreCase)) return true;

                string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
                string[] protectedFolders = new string[]
                {
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
                    Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    Environment.GetFolderPath(Environment.SpecialFolder.MyMusic),
                    Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
                    Environment.GetFolderPath(Environment.SpecialFolder.MyVideos),
                    userProfile,
                    !string.IsNullOrEmpty(userProfile) ? Path.Combine(userProfile, "Downloads") : string.Empty,
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs")
                };
                foreach (string pf in protectedFolders)
                {
                    if (!string.IsNullOrEmpty(pf) && string.Equals(normNoSlash, NormalizeDirPath(pf).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
            }
            catch
            {
                return true;
            }
            return false;
        }

        public static bool IsSafeToRemoveEmptyInstallDir(string installDir, string registeredLocation)
        {
            try
            {
                if (IsProtectedDirectory(installDir)) return false;
                string normDir = NormalizeDirPath(installDir);

                string folderName = Path.GetFileName(normDir);
                if (string.Equals(folderName, "PrismPlay", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(folderName, "YouTube Music", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                if (!string.IsNullOrEmpty(registeredLocation))
                {
                    string normReg = NormalizeDirPath(registeredLocation);
                    if (string.Equals(normDir, normReg, StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
            }
            catch { }
            return false;
        }

        public static void CreateShortcut(string shortcutPath, string targetExePath, string workingDir, string description)
        {
            string dir = Path.GetDirectoryName(shortcutPath);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);
            try
            {
                dynamic lnk = shell.CreateShortcut(shortcutPath);
                lnk.TargetPath = targetExePath;
                lnk.WorkingDirectory = workingDir;
                lnk.Description = description;
                lnk.IconLocation = targetExePath + ",0";
                lnk.Save();
                Marshal.FinalReleaseComObject(lnk);
            }
            finally
            {
                Marshal.FinalReleaseComObject(shell);
            }
        }

        public static void RemoveShortcutIfMatches(string shortcutPath, string installDir)
        {
            try
            {
                if (!File.Exists(shortcutPath)) return;
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                dynamic shell = Activator.CreateInstance(shellType);
                try
                {
                    dynamic lnk = shell.CreateShortcut(shortcutPath);
                    string target = lnk.TargetPath as string;
                    Marshal.FinalReleaseComObject(lnk);
                    string normInstall = Path.GetFullPath(installDir).TrimEnd('\\') + "\\";
                    if (!string.IsNullOrEmpty(target) && target.StartsWith(normInstall, StringComparison.OrdinalIgnoreCase))
                    {
                        File.Delete(shortcutPath);
                    }
                }
                finally
                {
                    Marshal.FinalReleaseComObject(shell);
                }
            }
            catch { }
        }
    }
}
