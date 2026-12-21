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
 node --input-type=module -e "import {MongoClient} from 'mongodb';const c=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});try{await c.connect();await c.db().command({ping:1});console.log('Atlas connected')}catch{console.error('Check database credentials, access list and network');process.exitCode=1}finally{await c.close()}"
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
