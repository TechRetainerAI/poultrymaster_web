# =============================================================================
# Apply migrations 656-662: Transaction Impact Explorer (read-only functions).
#   656 core contract + fnti_fa_effects (reads Financial Activity)
#   657 Water  658 Poultry  659 Generic  660 Hotel  661 Restaurant  662 Livestock
# Functions and one composite type only: no table changes, no data, no postings.
#
# DEPLOY ORDER: this script FIRST, then the Farm API, then the web app.
#
#   .\apply-transaction-impact.ps1                       # measure + dry run
#   .\apply-transaction-impact.ps1 -Apply                # ... then apply
#   .\apply-transaction-impact.ps1 -Only 656_...,657_... # a subset (core first)
# =============================================================================

[CmdletBinding()]
param(
    [string] $DbHost   = '34.175.134.7',
    [int]    $Port     = 5432,
    [string] $Database = 'VisibilityCoreDB',
    [string] $User     = 'poultryapp',
    [string] $Psql     = 'C:\Program Files\PostgreSQL\18\bin\psql.exe',
    [string] $MigrationsDir = (Join-Path $PSScriptRoot '..\..\poultrycore_Backend\PoultryFarmAPI\Migrations'),
    [string] $ChecksDir = (Join-Path $PSScriptRoot 'checks'),
    [string] $OutDir   = (Join-Path $env:TEMP 'transaction-impact'),
    # Apply only these (e.g. -Only 422_FlockReportsSkipDeletedAndPending.postgres.sql when 420/421 are already in).
    [string[]] $Only,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'

if (-not $env:PGPASSWORD) { throw 'Set $env:PGPASSWORD first.' }
if (-not (Test-Path $Psql)) { throw "psql not found at $Psql" }
if (-not (Test-Path $MigrationsDir)) { throw "Migrations dir not found: $MigrationsDir" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$files  = @(
    '656_Enock_TransactionImpactCore.postgres.sql',
    '657_Enock_TransactionImpactWater.postgres.sql',
    '658_Enock_TransactionImpactPoultry.postgres.sql',
    '659_Enock_TransactionImpactGeneric.postgres.sql',
    '660_Enock_TransactionImpactHotel.postgres.sql',
    '661_Enock_TransactionImpactRestaurant.postgres.sql',
    '662_Enock_TransactionImpactLivestock.postgres.sql'
)
if ($Only) { $files = @($files | Where-Object { $Only -contains $_ }); if (-not $files) { throw 'Nothing matches -Only.' } }
# One check file per adapter, run only when its migration is in the run.
$checkOf = @{
    '657_Enock_TransactionImpactWater.postgres.sql'      = 'transaction-impact-water'
    '658_Enock_TransactionImpactPoultry.postgres.sql'    = 'transaction-impact-poultry'
    '659_Enock_TransactionImpactGeneric.postgres.sql'    = 'transaction-impact-generic'
    '660_Enock_TransactionImpactHotel.postgres.sql'      = 'transaction-impact-hotel'
    '661_Enock_TransactionImpactRestaurant.postgres.sql' = 'transaction-impact-restaurant'
    '662_Enock_TransactionImpactLivestock.postgres.sql'  = 'transaction-impact-livestock'
}
$checks = @($files | Where-Object { $checkOf.ContainsKey($_) } | ForEach-Object { "$($checkOf[$_]).test.sql" })
$passMarkers = @($files | Where-Object { $checkOf.ContainsKey($_) } | ForEach-Object { "$($checkOf[$_] -replace '-', ' '): all checks passed" })
# The 40 spec scenarios (PART 30) need every adapter: run them on a full run only.
if (-not $Only) {
    $checks += 'transaction-impact-scenarios.test.sql'
    $passMarkers += 'transaction impact scenarios: all checks passed'
}
foreach ($f in $files)  { if (-not (Test-Path (Join-Path $MigrationsDir $f))) { throw "Missing migration: $f" } }
foreach ($c in $checks) { if (-not (Test-Path (Join-Path $ChecksDir $c)))     { throw "Missing check: $c" } }

# Redirection is handed to cmd.exe rather than done in PowerShell on purpose.
# PowerShell 5.1 wraps a native command's stderr in ErrorRecords, so a single
# psql NOTICE trips $ErrorActionPreference and aborts a run that was going fine.
function Invoke-Psql {
    param([string] $File, [string] $LogPath, [string] $Extra = '')
    $line = '"{0}" -h {1} -p {2} -U {3} -d {4} -X -w -v ON_ERROR_STOP=1 {6} -f "{5}"' -f `
            $Psql, $DbHost, $Port, $User, $Database, $File, $Extra
    if ($LogPath) { $line += ' > "{0}" 2>&1' -f $LogPath }
    & cmd.exe /c $line
    return $LASTEXITCODE
}

# --- the measurements ---------------------------------------------------------
$invariantSql = @'
\pset footer off
\pset pager off
\echo '-- row counts and totals of the money tables (656-662 must not change any)'
SELECT 'watersales', count(*), sum(totalamount) FROM public.watersales
UNION ALL SELECT 'waterpayments', count(*), sum(amount) FROM public.waterpayments
UNION ALL SELECT 'watercashtransactions', count(*), sum(amount) FROM public.watercashtransactions
UNION ALL SELECT 'waterexpenses', count(*), sum(amount) FROM public.waterexpenses
UNION ALL SELECT 'waterstocktransactions', count(*), sum(quantity) FROM public.waterstocktransactions
UNION ALL SELECT 'sale', count(*), sum(totalamount) FROM public.sale
UNION ALL SELECT 'poultrypayments', count(*), sum(amount) FROM public.poultrypayments
UNION ALL SELECT 'expense', count(*), sum(amount) FROM public.expense
UNION ALL SELECT 'poultrystocktransactions', count(*), sum(quantity) FROM public.poultrystocktransactions
UNION ALL SELECT 'genericsales', count(*), sum(totalamount) FROM public.genericsales
UNION ALL SELECT 'genericexpenses', count(*), sum(amount) FROM public.genericexpenses
UNION ALL SELECT 'genericcashtransactions', count(*), sum(amount) FROM public.genericcashtransactions
UNION ALL SELECT 'genericstockmovements', count(*), sum(quantity) FROM public.genericstockmovements
UNION ALL SELECT 'hotelcashtransactions', count(*), sum(amount) FROM public.hotelcashtransactions
UNION ALL SELECT 'restaurantcashtransactions', count(*), sum(amount) FROM public.restaurantcashtransactions
UNION ALL SELECT 'livestockcashtransactions', count(*), sum(amount) FROM public.livestockcashtransactions
ORDER BY 1;
'@

$invariantFile = Join-Path $OutDir 'invariant.sql'
Set-Content -Path $invariantFile -Value $invariantSql -Encoding utf8

Write-Host "Host:       $DbHost/$Database"
Write-Host "Migrations: $($files -join ', ')"
Write-Host "Checks:     $($checks -join ', ')"
Write-Host ''

# --- phase 1: measure before -------------------------------------------------
Write-Host '=== 1. BEFORE ===' -ForegroundColor Cyan
$before = Join-Path $OutDir 'before.txt'
if ((Invoke-Psql -File $invariantFile -LogPath $before) -ne 0) {
    Get-Content $before | Write-Host
    throw 'Could not read the baseline. Nothing has been changed.'
}
Write-Host "  $((Get-Content $before).Count) invariant line(s) captured" -ForegroundColor Gray

# --- phase 2: dry run, rolled back ------------------------------------------
Write-Host ''
Write-Host '=== 2. DRY RUN + CHECKS (rolled back) ===' -ForegroundColor Cyan
$dryFile = Join-Path $OutDir 'dryrun.sql'
$sb = [System.Text.StringBuilder]::new()
[void]$sb.AppendLine('BEGIN;')
$parts = @($files | ForEach-Object { Join-Path $MigrationsDir $_ }) + @($checks | ForEach-Object { Join-Path $ChecksDir $_ })
foreach ($path in $parts) {
    [void]$sb.AppendLine("\echo '--- $(Split-Path $path -Leaf) ---'")
    Get-Content $path | ForEach-Object {
        if ($_ -notmatch '^\s*(BEGIN|COMMIT|ROLLBACK)\s*;\s*$' -and $_ -notmatch '^\s*\\set\s+ON_ERROR_STOP') {
            [void]$sb.AppendLine($_)
        }
    }
}
[void]$sb.AppendLine('ROLLBACK;')
Set-Content -Path $dryFile -Value $sb.ToString() -Encoding utf8

$dryLog = Join-Path $OutDir 'dryrun.log'
$dryCode = Invoke-Psql -File $dryFile -LogPath $dryLog
Get-Content $dryLog | Where-Object { $_ -match 'FAIL|ERROR|all checks passed' } | Write-Host
if ($dryCode -ne 0) {
    throw "DRY RUN FAILED (see $dryLog). Nothing has been changed."
}
foreach ($m in $passMarkers) {
    if (-not (Get-Content $dryLog | Where-Object { $_ -match [regex]::Escape($m) })) {
        throw "A check file did not report success ('$m'). Do not apply."
    }
}
$okCount = (Get-Content $dryLog | Where-Object { $_ -match 'NOTICE:\s+ok ' }).Count
Write-Host "Dry run clean -- $okCount checks passed, transaction discarded." -ForegroundColor Green

if (-not $Apply) {
    Write-Host ''
    Write-Host 'Stopping here. Re-run with -Apply to commit (then deploy the API).' -ForegroundColor Yellow
    return
}

# --- phase 3: apply ----------------------------------------------------------
Write-Host ''
Write-Host '=== 3. APPLY ===' -ForegroundColor Cyan
foreach ($f in $files) {
    Write-Host "  $f" -NoNewline
    $log = Join-Path $OutDir "$f.log"
    $code = Invoke-Psql -File (Join-Path $MigrationsDir $f) -LogPath $log
    if ($code -ne 0) {
        Write-Host '  FAILED' -ForegroundColor Red
        Get-Content $log | Write-Host
        throw "$f failed (see $log)."
    }
    Write-Host '  ok' -ForegroundColor Green
}

# --- phase 4: measure after and diff ----------------------------------------
Write-Host ''
Write-Host '=== 4. AFTER ===' -ForegroundColor Cyan
$after   = Join-Path $OutDir 'after.txt'
[void](Invoke-Psql -File $invariantFile -LogPath $after)

Write-Host ''
Write-Host '=== INVARIANTS (expected: identical -- only structure changed) ===' -ForegroundColor Cyan
$diff = Compare-Object (Get-Content $before) (Get-Content $after)
if (-not $diff) {
    Write-Host "No money moved. ($((Get-Content $after).Count) lines compared)" -ForegroundColor Green
} else {
    $diff | Select-Object -First 40 | Format-Table -AutoSize | Out-String | Write-Host
    Write-Host 'Any line here is a bug -- 656-662 are read-only.' -ForegroundColor Red
}

Write-Host ''
