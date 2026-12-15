# Sobe servidor local para o dashboard (necessário para carregar o JSON)
Set-Location (Split-Path $PSScriptRoot -Parent)
$port = 8765
Write-Host "Dashboard: http://127.0.0.1:$port" -ForegroundColor Cyan
python -m http.server $port --bind 127.0.0.1
