# Tunnel installer for @@DOMAIN@@ (Windows PowerShell)
# Usage: & ([scriptblock]::Create((irm @@ORIGIN@@/admin/install.ps1))) -Token <TOKEN> -Port 3000 [-Name myapp]
param([string]$Token = "", [Parameter(Mandatory=$true)][int]$Port, [string]$Name = "")
$ErrorActionPreference = "Stop"
$o = "@@ORIGIN@@"; $v = "@@FRPV@@"
$d = "$env:USERPROFILE\frp"; New-Item -ItemType Directory -Force $d | Out-Null
$conf = "$d\frpc.toml"
if (-not $Token -and (Test-Path $conf)) { $Token = ((Select-String -Path $conf -Pattern '^metadatas.token\s*=\s*"(.*)"').Matches[0].Groups[1].Value) }
if (-not $Token) { throw "Token needed the first time. Copy the command from the panel." }
if (-not (Test-Path "$d\frpc.exe")) {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "amd64" }
  $f = "frp_${v}_windows_$arch"
  Invoke-WebRequest "https://github.com/fatedier/frp/releases/download/v$v/$f.zip" -OutFile "$d\frp.zip"
  Expand-Archive "$d\frp.zip" -DestinationPath $d -Force
  Copy-Item "$d\$f\frpc.exe" "$d\frpc.exe" -Force
}
$h = @{ Authorization = "Bearer $Token" }
$body = @{ port = $Port; name = $Name } | ConvertTo-Json
$r = Invoke-RestMethod -Method Post -Uri "$o/admin/client/expose" -Headers $h -ContentType "application/json" -Body $body
Invoke-WebRequest -Headers $h -Uri "$o/admin/client/config" -OutFile $conf
& "$d\frpc.exe" verify -c $conf | Out-Null
schtasks /End /TN "frpc" 2>$null | Out-Null
schtasks /Create /TN "frpc" /SC ONLOGON /RL LIMITED /F /TR "`"$d\frpc.exe`" -c `"$conf`"" | Out-Null
schtasks /Run /TN "frpc" | Out-Null
Write-Host "Done. Port $Port is live at: $($r.url)"
Write-Host "It runs in the background and starts at sign-in."
