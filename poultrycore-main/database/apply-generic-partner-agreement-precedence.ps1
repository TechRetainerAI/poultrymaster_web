# =============================================================================
# Apply 612 (Generic partnership: profit agreement precedence and filtering).
#   612 a project's own approved agreement in force always governs that project
#       (before: only when the project's mode was 'Custom', so a project left on
#       'Inherit' was shared by the company agreement); a Custom project inherits
#       the company agreement before its first agreement starts; the Profit
#       Agreements tab lists one filter's agreements; Profit Sharing carries the
#       agreement actually used per scope.
# Expected invariants: sales / purchases / expenses / cash / ledgers / stock /
# P&L / partner capital unchanged (612 writes no financial row). Partner
# ESTIMATED shares move only in scopes that have their own agreement: listed
# under "expected changes", that is the correction.
#
#   .pply-generic-partner-agreement-precedence.ps1           # measure + dry run
#   .pply-generic-partner-agreement-precedence.ps1 -Apply    # ... then apply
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
    [string] $OutDir   = (Join-Path $env:TEMP 'generic-partner-agreement-precedence'),
    # Apply only these (e.g. -Only 422_FlockReportsSkipDeletedAndPending.postgres.sql when 420/421 are already in).
    [string[]] $Only,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'

if (-not $env:PGPASSWORD) { throw 'Set $env:PGPASSWORD first.' }
if (-not (Test-Path $Psql)) { throw "psql not found at $Psql" }
if (-not (Test-Path $MigrationsDir)) { throw "Migrations dir not found: $MigrationsDir" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$files  = @('612_Enock_GenericPartnerAgreementPrecedence.postgres.sql')
if ($Only) { $files = @($files | Where-Object { $Only -contains $_ }); if (-not $files) { throw 'Nothing matches -Only.' } }
$checks = @('generic-567-partner-sharing-modes.test.sql', 'generic-568-partner-sharing-dashboard.test.sql', 'generic-580-partner-overdistribution.test.sql', 'generic-581-partner-repayments.test.sql', 'generic-582-partner-recovery.test.sql', 'generic-583-partner-reserves-reviews.test.sql', 'generic-584-partner-contribution-summary.test.sql', 'generic-585-partner-distribution-class.test.sql', 'generic-586-partner-net-sharing.test.sql', 'generic-612-partner-agreement-precedence.test.sql')
$passMarkers = @('generic 567: all checks passed', 'generic 568: all checks passed', 'generic 580: all checks passed', 'generic 581: all checks passed', 'generic 582: all checks passed', 'generic 583: all checks passed', 'generic 584: all checks passed', 'generic 585: all checks passed', 'generic 586: all checks passed', 'generic 612: all checks passed')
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
\echo '-- generic sales'
SELECT farmid, status, count(*), sum(totalamount), sum(amountpaid) FROM public.genericsales GROUP BY 1, 2 ORDER BY 1, 2;
\echo '-- generic purchases'
SELECT farmid, status, count(*), sum(totalamount), sum(amountpaid) FROM public.genericpurchases GROUP BY 1, 2 ORDER BY 1, 2;
\echo '-- generic expenses'
SELECT farmid, status, count(*), sum(amount) FROM public.genericexpenses GROUP BY 1, 2 ORDER BY 1, 2;
\echo '-- generic cash ledger'
SELECT farmid, transactiontype, count(*), sum(amount) FROM public.genericcashtransactions GROUP BY 1, 2 ORDER BY 1, 2;
\echo '-- generic supplier + customer ledgers'
SELECT farmid, count(*), sum(debitamount), sum(creditamount) FROM public.genericsupplierledger GROUP BY 1 ORDER BY 1;
SELECT farmid, count(*), sum(debitamount), sum(creditamount) FROM public.genericcustomerledger GROUP BY 1 ORDER BY 1;
\echo '-- generic stock movements'
SELECT farmid, movementtype, count(*), sum(quantity), sum(totalcostvalue) FROM public.genericstockmovements GROUP BY 1, 2 ORDER BY 1, 2;
\echo '-- generic products: stock and cost price'
SELECT farmid, count(*), sum(currentstock), sum(costprice) FROM public.genericproducts GROUP BY 1 ORDER BY 1;
\echo '-- generic P&L per company, all time'
SELECT f.farmid, e.section, round(sum(e.amount), 2)
FROM   (SELECT DISTINCT farmid FROM public.genericproducts) f
CROSS  JOIN LATERAL public.fngenericpnl_entries(f.farmid, DATE '2000-01-01', current_date) e
GROUP  BY 1, 2 ORDER BY 1, 2;
\echo '-- generic Cash Flow per company, all time'
SELECT f.farmid, c.moneyin, c.moneyout, c.netcashflow
FROM   (SELECT DISTINCT farmid FROM public.genericproducts) f
CROSS  JOIN LATERAL public.spgenericcashflow_summary(f.farmid, NULL, NULL) c ORDER BY 1;
\echo '-- generic Financial Activity per company, all time'
SELECT f.farmid, round(sum(e.moneyin), 2), round(sum(e.moneyout), 2), round(sum(e.revenue), 2), round(sum(e.expense), 2)
FROM   (SELECT DISTINCT farmid FROM public.genericproducts) f
CROSS  JOIN LATERAL public.fngenericfa_events(f.farmid, DATE '2000-01-01', current_date) e
GROUP  BY 1 ORDER BY 1;
\echo '-- generic project P&L per company, all time'
SELECT f.farmid, round(sum(r.amount), 2), count(*)
FROM   (SELECT DISTINCT farmid FROM public.genericproducts) f
CROSS  JOIN LATERAL public.fngenericproject_pnl(f.farmid, DATE '2000-01-01', current_date) r
GROUP  BY 1 ORDER BY 1;
\echo '-- partner positions per partnership company'
SELECT m.farmid, p.partnerid, p.contributed, p.capitalbalance
FROM   public.genericmodulesettings m
CROSS  JOIN LATERAL public.fngenericpartner_positions(m.farmid, 'all', NULL, NULL) p
WHERE  m.enablepartnerships ORDER BY 1, 2;
'@

$sharesSql = @'
\pset footer off
\pset pager off
SELECT m.farmid, coalesce(l.projectid::text, 'General') AS scope, l.partnerid, round(sum(l.amount), 2) AS estimated
FROM   public.genericmodulesettings m
CROSS  JOIN LATERAL public.fngenericpartner_liveshares(m.farmid) l
WHERE  m.enablepartnerships GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;
'@
$sharesFile = Join-Path $OutDir 'shares.sql'
Set-Content -Path $sharesFile -Value $sharesSql -Encoding utf8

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
$sharesBefore = Join-Path $OutDir 'shares-before.txt'
[void](Invoke-Psql -File $sharesFile -LogPath $sharesBefore)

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
Get-Content $dryLog | Where-Object { $_ -match 'FAIL|ERROR|all checks passed|diff  got' } | Write-Host
if ($dryCode -ne 0) {
    throw "DRY RUN FAILED (see $dryLog). Nothing has been changed."
}
foreach ($m in $passMarkers) {
    if (-not (Get-Content $dryLog | Where-Object { $_ -match [regex]::Escape($m) })) {
        throw "A check file did not report success ('$m'). Do not apply."
    }
}
# the 316 reconciliation prints "expect 0.00 diff  got X": every X must be 0.00
$badDiff = @(Get-Content $dryLog | Where-Object { $_ -match 'diff\s+got' -and $_ -notmatch 'got\s+0\.00\s*$' })
if ($badDiff.Count -gt 0) { $badDiff | Write-Host -ForegroundColor Red; throw 'The P&L no longer reconciles to periodpnl. Do not apply.' }
$okCount = (Get-Content $dryLog | Where-Object { $_ -match 'NOTICE:\s+ok ' }).Count
Write-Host "Dry run clean -- $okCount checks passed, transaction discarded." -ForegroundColor Green

if (-not $Apply) {
    Write-Host ''
    Write-Host 'Stopping here. Re-run with -Apply to commit. The Profit Agreements filter and Profit Sharing agreement card need the API + web deploy.' -ForegroundColor Yellow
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
$sharesAfter = Join-Path $OutDir 'shares-after.txt'
[void](Invoke-Psql -File $sharesFile -LogPath $sharesAfter)

Write-Host ''
Write-Host '=== INVARIANTS (all identical expected) ===' -ForegroundColor Cyan
$diff = Compare-Object (Get-Content $before) (Get-Content $after)
if (-not $diff) {
    Write-Host "No money moved. ($((Get-Content $after).Count) lines compared)" -ForegroundColor Green
} else {
    $diff | Select-Object -First 40 | Format-Table -AutoSize | Out-String | Write-Host
    Write-Host 'Expected: nothing. Any change must be explained before going further.' -ForegroundColor Red
}

Write-Host ''

Write-Host ''
Write-Host '=== EXPECTED CHANGES: partner estimated shares (scopes with their own agreement) ===' -ForegroundColor Cyan
$sd = Compare-Object (Get-Content $sharesBefore) (Get-Content $sharesAfter)
if (-not $sd) { Write-Host 'No estimated share changed.' -ForegroundColor Green }
else { $sd | Sort-Object InputObject | Format-Table -AutoSize | Out-String -Width 200 | Write-Host }
