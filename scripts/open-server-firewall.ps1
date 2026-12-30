param(
  [int]$Port = 4000,
  [string]$RuleName = "Selfbooth Server Port $Port"
)

$ErrorActionPreference = "Stop"

$existing = Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue
if ($existing) {
  Write-Host "Quy tac Firewall '$RuleName' da ton tai."
  exit 0
}

New-NetFirewallRule `
  -DisplayName $RuleName `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort $Port `
  -Action Allow `
  -Profile Any | Out-Null

Write-Host "Da mo cong TCP $Port (Inbound) cho Selfbooth Server tren moi profile mang."
Write-Host "May Phong 1/2 trong cung mang LAN co the ket noi toi http://<IP-LAN-May-Quay>:$Port"
