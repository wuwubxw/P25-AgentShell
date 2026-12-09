param([string]$DevEcoHome = 'D:\DevEco Studio')
$ErrorActionPreference = 'Stop'
$sourceRoot = Split-Path -Parent $PSScriptRoot
# Hvigor rejects Chinese paths. Build a fresh ASCII copy, leaving source untouched.
$buildRoot = Join-Path $env:TEMP ('p25-build-' + [guid]::NewGuid().ToString('N').Substring(0, 10))
New-Item -ItemType Directory -Path $buildRoot | Out-Null
& robocopy $sourceRoot $buildRoot /E /XD .hvigor oh_modules node_modules build .git .local evidence deliverables /XF local.properties /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Source staging failed: $LASTEXITCODE" }
Write-Host "Build directory: $buildRoot"
Push-Location $buildRoot
try {
  $env:JAVA_HOME = Join-Path $DevEcoHome 'jbr'
  $env:NODE_HOME = Join-Path $DevEcoHome 'tools/node'
  $env:DEVECO_SDK_HOME = Join-Path $DevEcoHome 'sdk'
  $previousPath = $env:PATH
  $env:PATH = (Join-Path $env:JAVA_HOME 'bin') + ';' + $env:NODE_HOME + ';' + $env:PATH
  $sdkPath = $env:DEVECO_SDK_HOME.Replace('\', '/')
  Set-Content -LiteralPath 'local.properties' -Value "sdk.dir=$sdkPath" -Encoding utf8
  $artifacts = Join-Path $sourceRoot 'evidence'
  New-Item -ItemType Directory -Path $artifacts -Force | Out-Null
  & (Join-Path $DevEcoHome 'tools/node/node.exe') (Join-Path $DevEcoHome 'tools/ohpm/bin/pm-cli.js') install --all
  if ($LASTEXITCODE -ne 0) { throw "Local package resolution failed: $LASTEXITCODE" }
  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  & (Join-Path $DevEcoHome 'tools/node/node.exe') (Join-Path $DevEcoHome 'tools/hvigor/bin/hvigorw.js') --mode module -p product=default -p module=entry@default -p buildMode=debug assembleHap --no-daemon 2>&1 | Tee-Object -FilePath (Join-Path $artifacts 'build.log')
  $hvigorExitCode = $LASTEXITCODE
  $ErrorActionPreference = $previousErrorActionPreference
  if ($hvigorExitCode -ne 0) { throw "Hvigor failed: $hvigorExitCode" }
  Get-ChildItem -LiteralPath 'entry/build/default/outputs/default' -Filter '*.hap' |
    Copy-Item -Destination $artifacts -Force
} finally {
  if ($previousPath) { $env:PATH = $previousPath }
  Pop-Location
}
