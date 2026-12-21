$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$target = Join-Path $PSScriptRoot '.env'
if (Test-Path -LiteralPath $target) { throw 'Existing .env detected. Update MONGODB_URI there privately.' }
$atlasUser = Read-Host 'Atlas database username'
$atlasHost = Read-Host 'Atlas cluster hostname without protocol'
if ($atlasHost -notmatch '^[a-zA-Z0-9.-]+[.]mongodb[.]net$') { throw 'Invalid Atlas hostname' }
$secure = Read-Host 'New Atlas password' -AsSecureString
$encoded = [Uri]::EscapeDataString([Net.NetworkCredential]::new('', $secure).Password)
$env:MONGODB_URI = 'mongodb+srv://' + [Uri]::EscapeDataString($atlasUser) + ':' + $encoded + '@' + $atlasHost + '/rashi_crm?retryWrites=true&w=majority'
try {
 $pingScript = @'
import { MongoClient } from 'mongodb'

const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 })
try {
  await client.connect()
  await client.db().command({ ping: 1 })
  console.log('Atlas connected')
} catch (error) {
  // Report diagnostic codes only. Error messages may contain connection details.
  const causes = [error, ...Array.from(error.reason?.servers?.values() ?? [], server => server.error)]
  const codes = new Set()
  for (let cause of causes) {
    while (cause) {
      for (const value of [cause.name, cause.code, cause.codeName]) {
        if (/^[A-Za-z0-9_]+$/.test(String(value ?? ''))) codes.add(value)
      }
      cause = cause.cause
    }
  }
  console.error('Atlas connection diagnostic:', [...codes].join(', '))
  process.exitCode = 1
} finally {
  await client.close()
}
'@
 $pingScript | node --input-type=module
 if ($LASTEXITCODE -ne 0) {throw 'Atlas connection failed. No file written.'}
 $jwt = node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
 if ($LASTEXITCODE -ne 0) {throw 'Secret generation failed'}
 $lines = @("MONGODB_URI=$env:MONGODB_URI","JWT_SECRET=$jwt",'FRONTEND_ORIGIN=http://localhost:5173')
 [IO.File]::WriteAllLines($target,$lines,[Text.UTF8Encoding]::new($false))
 Write-Output 'Private backend/.env created. Run npm.cmd run bootstrap -- --atlas for a new database.'
} finally {
 Remove-Item Env:MONGODB_URI -ErrorAction SilentlyContinue
 $encoded = $null
 $secure.Dispose()
}
