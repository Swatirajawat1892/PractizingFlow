<#
  Lists Docker containers whose published ports mention Temporal-ish ports (7233, 7234, etc.)
  or Temporal Web/UI (8233, 8080, 18233).

  Temporal Web (e.g. http://127.0.0.1:18233) is HTTP only — DenialFlow needs the *gRPC Frontend*
  port mapped on the host, usually :7233->7233/tcp on the temporal / frontend container.

  After you see HOST:7233 (or HOST:YOURPORT->7233), set in .env:
    TEMPORAL_ADDRESS=127.0.0.1:HOST_PORT
    TEMPORAL_NAMESPACE=default

  Usage (PowerShell):
    .\script\temporal-docker-ports.ps1
#>
$ErrorActionPreference = "Continue"
Write-Host "`nTemporal-related Docker ports (look for HOST->7233/tcp for TEMPORAL_ADDRESS):`n" -ForegroundColor Cyan
try {
  docker ps --format "table {{.Names}}`t{{.Image}}`t{{.Ports}}"
} catch {
  Write-Host "Docker command failed. Is Docker running?" -ForegroundColor Red
  exit 1
}
Write-Host "`nTip: HOST_PORT in '0.0.0.0:HOST_PORT->7233/tcp' is what you put in TEMPORAL_ADDRESS." -ForegroundColor Gray
Write-Host "The Web UI port (18233) is not valid for TEMPORAL_ADDRESS.`n" -ForegroundColor Gray
