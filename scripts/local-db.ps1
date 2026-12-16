param([switch]$Stop)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$local = Join-Path $root '.local'
$data = Join-Path $local 'postgres'
$bin = if (Get-Command pg_ctl -ErrorAction SilentlyContinue) { Split-Path (Get-Command pg_ctl).Source } else { 'C:\Program Files\PostgreSQL\18\bin' }
if (-not (Test-Path (Join-Path $bin 'pg_ctl.exe'))) { throw 'Install PostgreSQL 18 or add its bin directory to PATH.' }
if ($Stop) {
    if (Test-Path (Join-Path $data 'PG_VERSION')) { & "$bin\pg_ctl.exe" -D $data -m fast stop }
    exit
}
New-Item -ItemType Directory -Force -Path $local | Out-Null
$envFile = Join-Path $root 'backend\.env'
if (-not (Test-Path (Join-Path $data 'PG_VERSION'))) {
    if (Test-Path $envFile) { throw 'backend/.env already exists. Configure that database or back up this file before using automatic setup.' }
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $password = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    $passwordFile = Join-Path $local 'init-password.txt'
    [IO.File]::WriteAllText($passwordFile, $password, (New-Object Text.UTF8Encoding($false)))
    try {
        & "$bin\initdb.exe" -D $data -U servicehouse_owner --pwfile=$passwordFile -A scram-sha-256 --encoding=UTF8 --locale=C
        if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
    } finally { Remove-Item -LiteralPath $passwordFile }
    $config = @"
DATABASE_URL=postgresql://servicehouse_owner:${password}@127.0.0.1:55432/repair_db
PORT=3000
APP_ORIGIN=http://localhost:5173
NODE_ENV=development
ORGANIZATION_NAME=ServiceHouse
ORGANIZATION_DETAILS=Educational project. Configure legal details before signing acts.
"@
    [IO.File]::WriteAllText($envFile, $config, (New-Object Text.UTF8Encoding($false)))
}
& "$bin\pg_ctl.exe" -D $data status | Out-Null
if ($LASTEXITCODE -ne 0) {
    & "$bin\pg_ctl.exe" -D $data -l (Join-Path $local 'postgres.log') -o '-h 127.0.0.1 -p 55432' -w start
    if ($LASTEXITCODE -ne 0) { throw 'Could not start local database. Check .local/postgres.log and port 55432.' }
}
$urlLine = (Get-Content $envFile | Where-Object { $_ -like 'DATABASE_URL=*' } | Select-Object -First 1)
$uri = [Uri]($urlLine.Substring(13))
$env:PGPASSWORD = [Uri]::UnescapeDataString($uri.UserInfo.Split(':',2)[1])
try {
    $exists = & "$bin\psql.exe" -h 127.0.0.1 -p 55432 -U servicehouse_owner -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='repair_db'"
    if ($exists -ne '1') {
        & "$bin\createdb.exe" -h 127.0.0.1 -p 55432 -U servicehouse_owner repair_db
        if ($LASTEXITCODE -ne 0) { throw 'Could not create repair_db' }
    }
} finally { Remove-Item Env:\PGPASSWORD }
Write-Output 'Local PostgreSQL is ready on 127.0.0.1:55432. Existing Windows PostgreSQL service was not changed.'
