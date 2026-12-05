# Start the Go auth/content API with local secrets loaded from services/api-go/.env.local
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root 'services/api-go/.env.local'
if (Test-Path $envFile) {
  Get-Content $envFile | Where-Object { $_ -match '^[A-Z0-9_]+=' } | ForEach-Object {
    $i = $_.IndexOf('=')
    if ($i -gt 0) {
      [Environment]::SetEnvironmentVariable($_.Substring(0, $i), $_.Substring($i + 1), 'Process')
    }
  }
}
Write-Host "dazidian-auth starting (env: $(if (Test-Path $envFile) { '.env.local' } else { 'process only' }))"
& (Join-Path $root 'services/api-go/dazidian-auth.exe')
