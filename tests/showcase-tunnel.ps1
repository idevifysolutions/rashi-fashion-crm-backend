$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$port=Get-NetTCPConnection -LocalPort 5191 -State Listen -ErrorAction Stop
$preview=Get-Process -Id $port.OwningProcess
$command=(Get-CimInstance Win32_Process -Filter "ProcessId=$($preview.Id)").CommandLine
if ($command -notlike '*tests/showcase.mjs') {throw 'Expected the isolated preview listener'}
if (Get-NetTCPConnection -LocalPort 4040 -State Listen -ErrorAction SilentlyContinue) {throw 'Another agent is using 4040'}
$agent=Start-Process -FilePath (Get-Command ngrok).Source -ArgumentList 'http http://127.0.0.1:5191 --inspect=false --log=stdout' -PassThru -WindowStyle Hidden -RedirectStandardOutput "$PWD/showcase-tunnel.log" -RedirectStandardError "$PWD/showcase-tunnel-error.log"
try {
 for($i=0;$i -lt 20;$i++){
  Start-Sleep -Seconds 1
  if($agent.HasExited){throw 'Agent did not start'}
  try{$tunnels=(Invoke-RestMethod 'http://127.0.0.1:4040/api/tunnels' -TimeoutSec 2).tunnels}catch{continue}
  $tunnel=$tunnels|Where-Object {$_.config.addr -eq 'http://127.0.0.1:5191' -and $_.public_url -match '^https://[a-zA-Z0-9.-]+$'}|Select-Object -First 1
  if($tunnel){break}
 }
 if(!$tunnel){throw 'No HTTPS tunnel to the preview'}
 $tunnel.public_url | Set-Content -Encoding ascii showcase-origin.log
 Write-Host ("Preview base " + $tunnel.public_url + "/share")
 Write-Host 'Append the # and private key from the local preview link. Use sample data only.'
 $null=$preview.WaitForExit(7200000)
} finally {
 if(!$agent.HasExited){$agent.Kill()}
}
