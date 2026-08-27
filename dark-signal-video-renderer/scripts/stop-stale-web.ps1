$ErrorActionPreference = "Stop"
$port = 4173

$listenerLines = & netstat -ano -p tcp | Select-String "^\s*TCP\s+127\.0\.0\.1:$port\s+.*LISTENING\s+(\d+)\s*$"
if (-not $listenerLines) {
  exit 0
}

try {
  $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2
} catch {
  Write-Host "[DARK SIGNAL] Port $port is occupied by another application." -ForegroundColor Red
  exit 20
}

if ($health.ok -ne $true -or -not ($health.PSObject.Properties.Name -contains "queued")) {
  Write-Host "[DARK SIGNAL] Port $port is not a recognized DARK SIGNAL service." -ForegroundColor Red
  exit 21
}

if ($health.activeJobId) {
  Write-Host "[DARK SIGNAL] A render is still running. Wait for it to finish before restarting." -ForegroundColor Yellow
  exit 22
}

$processIds = $listenerLines | ForEach-Object {
  [int]$_.Matches[0].Groups[1].Value
} | Sort-Object -Unique

foreach ($processId in $processIds) {
  $process = Get-Process -Id $processId -ErrorAction Stop
  if ($process.ProcessName -ne "node") {
    Write-Host "[DARK SIGNAL] Refusing to stop non-Node process $processId." -ForegroundColor Red
    exit 23
  }
}

foreach ($processId in $processIds) {
  Write-Host "[DARK SIGNAL] Restarting stale renderer process $processId..."
  Stop-Process -Id $processId -Force
}

Start-Sleep -Milliseconds 700
exit 0
