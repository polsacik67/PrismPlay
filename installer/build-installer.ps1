$ErrorActionPreference = 'Stop'

$appRoot = Split-Path -Parent $PSScriptRoot
$installerDir = $PSScriptRoot
$iconPath = Join-Path $appRoot 'resources\app\icon.ico'
$fwDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$cscExe = Join-Path $fwDir 'csc.exe'

if (-not (Test-Path $cscExe)) {
    throw "Brak kompilatora C#: $cscExe"
}
if (-not (Test-Path $iconPath)) {
    throw "Brak ikony aplikacji: $iconPath"
}

$workTmp = Join-Path $installerDir '_build_tmp'
$stageDir = Join-Path $workTmp 'payload'
$payloadZip = Join-Path $workTmp 'app-payload.zip'
$uninstallExe = Join-Path $workTmp 'Uninstall.exe'
$setupExe = Join-Path $installerDir 'PrismPlay-Setup.exe'
$legacySetupExe = Join-Path $installerDir 'YouTubeMusic-Setup.exe'

if (Test-Path $workTmp) {
    Remove-Item -Recurse -Force $workTmp
}
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

# Kopiowanie tylko czystych plikow aplikacji (bez folderu installer i bez zadnych prywatnych danych / ciasteczek)
$topItems = Get-ChildItem -Force $appRoot
$forbiddenNames = @(
    'installer', 'extension', 'user data', 'cache', 'code cache', 'gpucache', 'network',
    'cookies', 'cookies-journal', 'local storage', 'session storage', 'indexeddb',
    'theme-config.json', 'listening-stats.json', 'prismplay-test.exe'
)

foreach ($item in $topItems) {
    $lower = $item.Name.ToLowerInvariant()
    if ($forbiddenNames -contains $lower) { continue }
    if ($lower -eq 'youtube music.exe') { continue }
    if ($item.Name -like '*Setup*.exe' -or $item.Name -like '*Uninstall*.exe') { continue }
    Copy-Item -Path $item.FullName -Destination (Join-Path $stageDir $item.Name) -Recurse -Force
}

# Dodatkowa weryfikacja bezpieczenstwa: upewnij sie, ze w paczce nie ma zadnych prywatnych plikow ani cookies Chromium (poza kodem bibliotek w node_modules)
$suspicious = Get-ChildItem -Recurse -Force $stageDir | Where-Object {
    $full = $_.FullName.ToLowerInvariant()
    $n = $_.Name.ToLowerInvariant()
    if ($full -like '*\node_modules\*') { return $false }
    $n -eq 'cookies' -or $n -eq 'cookies-journal' -or $n -eq 'theme-config.json' -or $n -eq 'listening-stats.json' -or $n -eq 'user data' -or $n -eq 'prismplay-test.exe'
}
if ($suspicious) {
    throw "Wykryto potencjalnie prywatne pliki w paczce: $($suspicious.FullName -join ', ')"
}

Write-Output "Staged clean app payload (verified zero cookies / userData)."

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $stageDir,
    $payloadZip,
    [System.IO.Compression.CompressionLevel]::Optimal,
    $false
)

$wpfRefs = @(
    "$fwDir\WPF\PresentationFramework.dll",
    "$fwDir\WPF\PresentationCore.dll",
    "$fwDir\WPF\WindowsBase.dll",
    "$fwDir\System.Xaml.dll",
    "$fwDir\Microsoft.CSharp.dll",
    "$fwDir\System.Windows.Forms.dll",
    "$fwDir\System.IO.Compression.dll",
    "$fwDir\System.IO.Compression.FileSystem.dll"
)

$refArgs = $wpfRefs | ForEach-Object { "/reference:$_" }

# 1. Kompilacja Uninstall.exe
& $cscExe /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
    "/win32icon:$iconPath" `
    "/resource:$iconPath,app-icon.ico" `
    "/out:$uninstallExe" `
    @refArgs `
    (Join-Path $installerDir 'SharedTheme.cs') `
    (Join-Path $installerDir 'UninstallerApp.cs')

if ($LASTEXITCODE -ne 0) {
    throw "Blad kompilacji UninstallerApp.cs (exit $LASTEXITCODE)"
}

# 2. Kompilacja PrismPlay-Setup.exe (osadza Uninstall.exe oraz app-payload.zip)
if (Test-Path $setupExe) {
    Remove-Item -Force $setupExe
}
if (Test-Path $legacySetupExe) {
    Remove-Item -Force $legacySetupExe
}

& $cscExe /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
    "/win32icon:$iconPath" `
    "/resource:$iconPath,app-icon.ico" `
    "/resource:$uninstallExe,Uninstall.exe" `
    "/resource:$payloadZip,app-payload.zip" `
    "/out:$setupExe" `
    @refArgs `
    (Join-Path $installerDir 'SharedTheme.cs') `
    (Join-Path $installerDir 'InstallerApp.cs')

if ($LASTEXITCODE -ne 0) {
    throw "Blad kompilacji InstallerApp.cs (exit $LASTEXITCODE)"
}

# Czyszczenie plikow tymczasowych
Remove-Item -Recurse -Force $workTmp

$info = Get-Item $setupExe
Write-Output ("BUILD_OK: {0} ({1:N2} MB)" -f $info.FullName, ($info.Length / 1MB))
