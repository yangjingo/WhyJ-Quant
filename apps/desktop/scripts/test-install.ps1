param([string]$InstallerPath, [string]$FailureInstallerPath)
$ErrorActionPreference = 'Stop'
# Installs the real appId: run only on a disposable hosted CI account.
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Installer acceptance requires a disposable GitHub-hosted Windows runner.'
}
$desktopRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$repoRoot = Split-Path (Split-Path $desktopRoot)
. (Join-Path $desktopRoot 'scripts/shell-icons.ps1')
$version = (Get-Content (Join-Path $desktopRoot 'package.json') | ConvertFrom-Json).version
if (-not $InstallerPath) { $InstallerPath = Join-Path $repoRoot "release/WhyJ-Quant-Setup-$version-win-x64.exe" }
$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
$installDir = Join-Path $env:RUNNER_TEMP '安装 验收\WhyJ Quant'
$exe = Join-Path $installDir 'WhyJ Quant.exe'
$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
function Get-InstalledApp {
  if (-not (Test-Path -LiteralPath $uninstallRoot)) { return @() }
  @(Get-ChildItem $uninstallRoot | Get-ItemProperty | Where-Object { $_.DisplayName -match '^WhyJ Quant(?: \d.*)?$' })
}
if ((Get-InstalledApp).Count -ne 0 -or (Test-Path -LiteralPath $installDir)) {
  throw 'Expected a clean account without an existing WhyJ Quant installation.'
}
if ([IO.Path]::GetPathRoot($installDir) -eq [IO.Path]::GetPathRoot($env:SystemRoot)) {
  throw 'Acceptance must install on a non-system drive.'
}
$dataDir = Join-Path $env:APPDATA 'WhyJ Quant\workspace\.ohquant'
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$sentinel = Join-Path $dataDir 'installer-acceptance.txt'
$marker = [Guid]::NewGuid().ToString()
Set-Content -LiteralPath $sentinel -Value $marker -NoNewline
function Assert-InstalledApp([string]$ExpectedVersion = $version) {
  if (-not (Test-Path -LiteralPath $exe)) {
    Get-InstalledApp | Select-Object DisplayName, DisplayVersion, InstallLocation | ConvertTo-Json | Write-Host
    throw "Installed executable missing: $exe"
  }
  if ((Get-InstalledApp).Count -ne 1) { throw 'Per-user uninstall registration missing or duplicated.' }
  if ((Get-InstalledApp)[0].DisplayVersion -ne $ExpectedVersion) { throw 'Registered version does not match the installer.' }
  if ((Get-Content -LiteralPath $sentinel -Raw) -ne $marker) { throw 'Research data changed during installation.' }
  # WScript.Shell.TargetPath replaces non-ANSI characters with '?'. Use the
  # Unicode-aware Windows shell link object to inspect Chinese destinations.
  $shell = New-Object -ComObject Shell.Application
  foreach ($folder in @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))) {
    $link = Join-Path $folder 'WhyJ Quant.lnk'
    if (-not (Test-Path -LiteralPath $link)) { throw "Shortcut missing: $link" }
    $shortcut = $shell.Namespace($folder).ParseName('WhyJ Quant.lnk').GetLink
    Assert-ShortcutIcon $shortcut $exe
  }
}
function Install-App([string[]]$InstallerArguments, [string]$Setup = $installer, [string]$ExpectedVersion = $version) {
  $process = Start-Process -FilePath $Setup -ArgumentList $InstallerArguments -PassThru -Wait -WindowStyle Hidden
  if ($process.ExitCode -ne 0) { throw "Installer failed: $($process.ExitCode)" }
  Assert-InstalledApp $ExpectedVersion
}
# NSIS requires /D last, with no quotes around its value, including spaces.
Install-App @('/S', '/currentuser', "/D=$installDir")
Write-Host 'PASS first install: non-system drive, Unicode/spaces, per-user shortcuts, data retained'
# No /D: the installer must recover the previous folder from its own registry.
Install-App @('/S', '/currentuser')
Write-Host 'PASS reinstall: selected directory and existing research data retained'
if ($FailureInstallerPath) {
  $before = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
  $failure = Start-Process -FilePath $FailureInstallerPath -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
  if ($failure.ExitCode -ne 2) { throw "Expected online checksum failure exit 2, got $($failure.ExitCode)" }
  Assert-InstalledApp
  if ((Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash -ne $before) { throw 'Failed download changed the installed executable.' }
  Write-Host 'PASS rejected online download: installed executable, registration, shortcuts and research data retained'
}
& node (Join-Path $desktopRoot 'scripts/check-package.mjs') $installDir
if ($LASTEXITCODE -ne 0) { throw 'Installed payload and Python runtime checks failed' }
$env:WHYJ_SMOKE_EXE = $exe
$evidence = Join-Path $repoRoot 'output/playwright/desktop'
New-Item -ItemType Directory -Path $evidence -Force | Out-Null
# Compare actual installed Shell icons with the single authored resource.
# Shortcut arrows are a Windows overlay; Assert-ShortcutIcon verifies their
# underlying executable resource before allowing that overlay in the image.
$iconPaths = @(
  @{ Path = $exe; Shortcut = $false },
  @{ Path = $installer; Shortcut = $false },
  @{ Path = (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'WhyJ Quant.lnk'); Shortcut = $true },
  @{ Path = (Join-Path ([Environment]::GetFolderPath('Programs')) 'WhyJ Quant.lnk'); Shortcut = $true }
)
$fullInstaller = Join-Path $repoRoot "release/WhyJ-Quant-Setup-$version-win-x64.exe"
if (Test-Path -LiteralPath $fullInstaller) { $iconPaths += @{ Path = $fullInstaller; Shortcut = $false } }
foreach ($small in @($false, $true)) {
  $reference = Get-ShellIconBitmap (Join-Path $desktopRoot 'assets/app-icon.ico') -Small:$small
  try {
    for ($index = 0; $index -lt $iconPaths.Count; $index++) {
      $entry = $iconPaths[$index]
      $bitmap = Get-ShellIconBitmap $entry.Path -Small:$small
      try {
        $prefix = if ($small) { 'shell-icon-small' } else { 'shell-icon' }
        Assert-RecordedShellIcon $bitmap $reference $evidence $prefix $index -Shortcut:($entry.Shortcut)
      } finally { $bitmap.Dispose() }
    }
  } finally { $reference.Dispose() }
}
Write-Host 'PASS executable, installer and both shortcut icons match the shared brand resource at large and small Shell sizes; captures saved for review'
function Test-InstalledStartup {
  bun run --cwd apps/desktop test:smoke
  if ($LASTEXITCODE) { throw "Installed application smoke failed: $LASTEXITCODE" }
}

function Uninstall-TestApp {
  $uninstaller = Join-Path $installDir 'Uninstall WhyJ Quant.exe'
  $process = Start-Process -FilePath $uninstaller -ArgumentList '/currentuser', '/S' -PassThru -Wait -WindowStyle Hidden
  if ($process.ExitCode -ne 0) { throw "Uninstall failed: $($process.ExitCode)" }
  $removed = @($exe, $uninstaller, (Join-Path $installDir 'resources'),
    (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'WhyJ Quant.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'WhyJ Quant.lnk'))
  # NSIS may finish cleanup in a temporary child process.
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $remaining = @($removed | Where-Object { Test-Path -LiteralPath $_ })
    if (!$remaining.Count -and (Get-InstalledApp).Count -eq 0) { break }
    if ([DateTime]::UtcNow -ge $deadline) { throw "Uninstall left registration or files: $remaining" }
    Start-Sleep -Milliseconds 250
  } while ($true)
  if ((Get-Content -LiteralPath $sentinel -Raw) -ne $marker) { throw 'Research data changed during uninstall.' }
  Write-Host 'PASS uninstall: app, shortcuts and registration removed, research marker retained'
}

Push-Location $repoRoot
try {
  Test-InstalledStartup
  Uninstall-TestApp
  $checks = @('unicode-spaces-non-system-drive', 'per-user-shortcuts', 'reinstall-location', 'data-retention', 'uninstall-retains-data')
  $upgradeFrom = $null
  # Only an explicitly dispatched, non-publishing build downloads a previous installer.
  if ($env:GITHUB_EVENT_NAME -eq 'workflow_dispatch' -and
      [string](Get-Content -LiteralPath $env:GITHUB_EVENT_PATH -Raw | ConvertFrom-Json).inputs.publish_release -eq 'false') {
    Copy-Item -LiteralPath (Join-Path $evidence 'result.json') -Destination (Join-Path $evidence 'reinstall-result.json')
    $upgradeFrom = '1.5.0'
    if ([version]$version -le [version]$upgradeFrom) { throw 'Expected a newer candidate version.' }
    $baselineName = "WhyJ-Quant-Setup-$upgradeFrom-win-x64.exe"
    $baseline = Join-Path $env:RUNNER_TEMP $baselineName
    Invoke-WebRequest -Uri "https://github.com/yangjingo/WhyJ-Quant/releases/download/v$upgradeFrom/$baselineName" `
      -OutFile $baseline -MaximumRetryCount 2 -RetryIntervalSec 5
    if ((Get-FileHash -LiteralPath $baseline -Algorithm SHA256).Hash -ne '579172347269fc6a385426f1231d01a6a17e5603cbb594dea02950003cc69d11') {
      throw 'Previous Windows Setup digest mismatch.'
    }
    Install-App @('/S', '/currentuser', "/D=$installDir") $baseline $upgradeFrom
    $previous = & (Join-Path $installDir 'resources\runtime\whyj.exe') --version
    if ($LASTEXITCODE -ne 0 -or $previous -notmatch 'v1\.5\.0\b') { throw "Unexpected baseline CLI: $previous" }
    Install-App @('/S', '/currentuser') $fullInstaller $version
    foreach ($relative in @('WhyJ Quant.exe', 'resources\app.asar', 'resources\runtime\whyj-host.exe')) {
      $expected = Get-FileHash -LiteralPath (Join-Path $repoRoot "release/win-unpacked/$relative") -Algorithm SHA256
      if ((Get-FileHash -LiteralPath (Join-Path $installDir $relative) -Algorithm SHA256).Hash -ne $expected.Hash) {
        throw "Upgraded file differs from candidate: $relative"
      }
    }
    & node (Join-Path $desktopRoot 'scripts/check-package.mjs') $installDir
    if ($LASTEXITCODE -ne 0) { throw 'Upgraded payload verification failed.' }
    Test-InstalledStartup
    Uninstall-TestApp
    $checks += 'full-setup-upgrade'
    Write-Host "PASS full Setup upgrade: $upgradeFrom to $version, startup, retention and uninstall"
  }
  @{ version = $version; installDir = $installDir; dataDir = $dataDir; upgradeFrom = $upgradeFrom
    setupSha256 = (Get-FileHash -LiteralPath $fullInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
    checks = $checks
  } | ConvertTo-Json | Set-Content output/playwright/desktop/installer-result.json
} finally { Pop-Location }
