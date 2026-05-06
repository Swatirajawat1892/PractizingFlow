#Requires -RunAsAdministrator
<#
  Restart default SQL Server instance, verify TCP 1433, run Prisma smoke test.
  Usage (Admin PowerShell):
    cd C:\Development\PractizingDenialManagement
    powershell -ExecutionPolicy Bypass -File .\script\windows-restart-sql-and-smoke.ps1
#>
$ErrorActionPreference = "Stop"
# script/ -> repo root
$root = Split-Path $PSScriptRoot -Parent
if (-not (Test-Path (Join-Path $root "package.json"))) {
  Write-Host "Could not find package.json above script folder. PSScriptRoot=$PSScriptRoot" -ForegroundColor Red
  exit 1
}

Write-Host "Project root: $root"
Write-Host "`n[1/3] Restarting SQL Server (MSSQLSERVER)..."
try {
  Restart-Service -Name "MSSQLSERVER" -Force
  Get-Service "MSSQLSERVER" | Format-Table Name, Status -AutoSize
} catch {
  Write-Host "ERROR: Could not restart MSSQLSERVER. Run this script as Administrator." -ForegroundColor Red
  throw
}

Start-Sleep -Seconds 4

Write-Host "`n[2/3] Testing TCP 1433 on DESKTOP-K8BS4DU..."
$t = Test-NetConnection -ComputerName "DESKTOP-K8BS4DU" -Port 1433 -WarningAction SilentlyContinue
if (-not $t.TcpTestSucceeded) {
  Write-Host "WARNING: TCP 1433 test failed. Enable TCP/IP in SQL Server Configuration Manager (Protocols for MSSQLSERVER), set IPAll TCP Port = 1433, restart SQL Server." -ForegroundColor Yellow
} else {
  Write-Host "TCP 1433: OK" -ForegroundColor Green
}

Write-Host "`n[3/3] npm run smoke:db ..."
Set-Location $root
npm run smoke:db
if ($LASTEXITCODE -ne 0) {
  Write-Host "`nSmoke test failed. Check DATABASE_URL in .env (must match your instance and port)." -ForegroundColor Red
  exit $LASTEXITCODE
}

Write-Host "`nAll checks passed. Start the app with: npm run dev" -ForegroundColor Green
exit 0
