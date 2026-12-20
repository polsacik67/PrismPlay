param(
    [Parameter(Mandatory = $true)]
    [string]$Version,
    [string]$Notes = ""
)

$ErrorActionPreference = 'Stop'

$cleanVer = $Version.Trim().TrimStart('v', 'V')
if ($cleanVer -notmatch '^\d+\.\d+\.\d+$') {
    throw "Podaj wersje w formacie X.Y.Z (np. 1.1.1). Otrzymano: $Version"
}
$tag = "v$cleanVer"

$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location $appRoot

$ghCmd = Get-Command gh -ErrorAction SilentlyContinue
$ghExe = if ($ghCmd) { $ghCmd.Source } elseif (Test-Path 'C:\Program Files\GitHub CLI\gh.exe') { 'C:\Program Files\GitHub CLI\gh.exe' } else { throw 'Brak GitHub CLI (gh). Zainstaluj przez: winget install --id GitHub.cli' }

& $ghExe auth status | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw "Nie jestes zalogowany w gh. Uruchom: `"$ghExe`" auth login"
}

# 1. Aktualizacja wersji w package.json
$pkgPath = Join-Path $appRoot 'resources\app\package.json'
$pkgRaw = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
$pkgUpdated = [regex]::Replace($pkgRaw, '("version"\s*:\s*")[^"]+(")', "`${1}$cleanVer`${2}", 1)
[System.IO.File]::WriteAllText($pkgPath, $pkgUpdated, [System.Text.UTF8Encoding]::new($false))

# 2. Aktualizacja DisplayVersion w InstallerApp.cs
$instPath = Join-Path $PSScriptRoot 'InstallerApp.cs'
$instRaw = [System.IO.File]::ReadAllText($instPath, [System.Text.Encoding]::UTF8)
$instUpdated = [regex]::Replace($instRaw, '("DisplayVersion",\s*")[^"]+(")', "`${1}$cleanVer`${2}", 1)
[System.IO.File]::WriteAllText($instPath, $instUpdated, [System.Text.UTF8Encoding]::new($false))

Write-Output "Zaktualizowano wersje do $cleanVer"

# 3. Budowanie czystego instalatora PrismPlay-Setup.exe
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-installer.ps1')
if ($LASTEXITCODE -ne 0) { throw "Blad podczas build-installer.ps1" }

$setupExe = Join-Path $PSScriptRoot 'PrismPlay-Setup.exe'
if (-not (Test-Path $setupExe)) { throw "Brak zbudowanego pliku $setupExe" }

# 4. Commit i push na GitHub
git add .
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    git commit -m "Release $tag"
    if ($LASTEXITCODE -ne 0) { throw "Blad podczas git commit" }
}
git push origin main
if ($LASTEXITCODE -ne 0) { throw "Blad podczas git push" }

# 5. Publikacja Release z zalacznikiem PrismPlay-Setup.exe
if ([string]::IsNullOrWhiteSpace($Notes)) {
    & $ghExe release create $tag $setupExe --title "PrismPlay $tag" --generate-notes
} else {
    & $ghExe release create $tag $setupExe --title "PrismPlay $tag" --notes $Notes
}
if ($LASTEXITCODE -ne 0) { throw "Blad podczas gh release create" }

Write-Output "RELEASE_OK: opublikowano PrismPlay $tag na GitHub Releases!"
