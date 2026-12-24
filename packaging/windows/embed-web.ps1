<#
  Builds the two web UIs and copies them into the Go embed dirs, the same way
  the Makefile's embed-web target does (keep the two in step):

    frontend_v2  (npm run build)       -> backend\internal\web\dist       served at /
    frontend     (npm run build:lama)  -> backend\internal\web\dist_lama  served at /lama
    user_manual  (npm run build)       -> backend\internal\web\dist_manual served at /manual
                 (one MDX source built twice: apotek\ and toko\)

  /lama is the old screens, kept as an emergency fallback that config.yaml
  web.legacy_ui switches (docs/packaging.md). frontend\ is installed first:
  frontend_v2 compiles its generated clients from frontend\src\gen.

  Dot-sourced by build-portable.ps1 and build-windows.ps1:
    . (Join-Path $PSScriptRoot "embed-web.ps1")
    Build-EmbeddedWeb $root

  NOTE: keep this file ASCII-only (Windows PowerShell 5.1 reads -File as Windows-1252).
#>
function Build-EmbeddedWeb([string] $root) {
  # $ErrorActionPreference="Stop" only catches cmdlet errors, NOT native-exe exit
  # codes: check $LASTEXITCODE after each tool so a failed build is never packaged.
  foreach ($step in @(
      @{ dir = "frontend";    args = @("ci") },
      @{ dir = "frontend_v2"; args = @("ci") },
      @{ dir = "frontend_v2"; args = @("run", "build") },
      @{ dir = "frontend";    args = @("run", "build:lama") },
      @{ dir = "user_manual"; args = @("ci") },
      @{ dir = "user_manual"; args = @("run", "build") })) {
    Push-Location (Join-Path $root $step.dir)
    & npm @($step.args)
    $code = $LASTEXITCODE
    Pop-Location
    if ($code -ne 0) {
      $what = "npm " + ($step.args -join " ") + " in " + $step.dir
      if ($step.args[0] -eq "ci") {
        throw "$what failed (exit $code). If this is an EPERM unlink on a rollup *.node file, stop any running Vite dev server first -- it locks node_modules on Windows."
      }
      throw "$what failed (exit $code)."
    }
  }
  $web = Join-Path $root "backend\internal\web"
  foreach ($pair in @(
      @{ src = (Join-Path $root "frontend_v2\dist");  dst = (Join-Path $web "dist") },
      @{ src = (Join-Path $root "frontend\dist-lama"); dst = (Join-Path $web "dist_lama") },
      @{ src = (Join-Path $root "user_manual\dist");  dst = (Join-Path $web "dist_manual"); index = "toko\index.html" })) {
    $index = "index.html"
    if ($pair.index) { $index = $pair.index }
    if (-not (Test-Path (Join-Path $pair.src $index))) { throw "no build at $($pair.src)" }
    # Empty the embed dir but keep its committed .gitkeep stub.
    Get-ChildItem -Force $pair.dst -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -ne ".gitkeep" } |
      Remove-Item -Recurse -Force
    New-Item -ItemType Directory -Force -Path $pair.dst | Out-Null
    Copy-Item -Recurse -Force (Join-Path $pair.src "*") $pair.dst
  }
}
