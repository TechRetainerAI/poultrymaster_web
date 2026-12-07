# =============================================================================
# Apply 580-585 (Generic partnership: overdistribution & recovery programme).
#   580 per-scope calculation (signed undistributed, overdistributed, economic
#       loss, reserves, obligations; INDEPENDENT default, CONSOLIDATED opt-in),
#       enforced on profit distributions
#   581 profit distribution repayments + reversal guards
#   582 repayment requests (tracked obligation) + cross-scope offsets
#   583 distribution policy, reserves, financial review
#   584 Partner Contribution Summary (read only)
#   585 Interim / Final on a distribution run (Draft only)
# 483 is not in the check list: it fails on dev without these migrations
# (ck_genericcustomerledger_debitorcredit exists live but in no repo migration).
# 500 is not in it either: its working copy expects 574's wording (574 is the
# inventory-movements branch work, not applied yet).
# Dev has no profit distributions, so no partner balance changes; the only
# visible change is that eligibility never shows a negative figure.
#
#   .pply-generic-partner-overdistribution.ps1           # measure + dry run
#   .pply-generic-partner-overdistribution.ps1 -Apply    # ... then apply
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
    [string] $OutDir   = (Join-Path $env:TEMP 'generic-partner-overdistribution'),
    # Apply only these (e.g. -Only 422_FlockReportsSkipDeletedAndPending.postgres.sql when 420/421 are already in).
    [string[]] $Only,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'

if (-not $env:PGPASSWORD) { throw 'Set $env:PGPASSWORD first.' }
if (-not (Test-Path $Psql)) { throw "psql not found at $Psql" }
if (-not (Test-Path $MigrationsDir)) { throw "Migrations dir not found: $MigrationsDir" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$files  = @('580_Enock_GenericPartnerOverdistribution.postgres.sql', '581_Enock_GenericPartnerRepayments.postgres.sql', '582_Enock_GenericPartnerRecovery.postgres.sql', '583_Enock_GenericPartnerReservesReviews.postgres.sql', '584_Enock_GenericPartnerContributionSummary.postgres.sql', '585_Enock_GenericPartnerDistributionClass.postgres.sql')
if ($Only) { $files = @($files | Where-Object { $Only -contains $_ }); if (-not $files) { throw 'Nothing matches -Only.' } }
$checks = @('generic-482-walkin-sale-payment.test.sql', 'generic-485-sale-correction.test.sql', 'generic-501-cashflow-supplier-payments.test.sql', 'generic-502-stock-movements-whole-day.test.sql', 'generic-504-expense-reversal.test.sql', 'generic-505-expense-list-reversed.test.sql', 'generic-520-expense-purchase-correction.test.sql', 'generic-521-purchase-mirror-lock.test.sql', 'generic-catchup-smoke.test.sql', 'generic-555-costing-foundation.test.sql', 'generic-557-cost-recognition.test.sql', 'generic-559-cost-expense-rows.test.sql', 'generic-565-cost-recognition-adjustments.test.sql', 'generic-567-partner-sharing-modes.test.sql', 'generic-568-partner-sharing-dashboard.test.sql', 'generic-580-partner-overdistribution.test.sql', 'generic-581-partner-repayments.test.sql', 'generic-582-partner-recovery.test.sql', 'generic-583-partner-reserves-reviews.test.sql', 'generic-584-partner-contribution-summary.test.sql', 'generic-585-partner-distribution-class.test.sql')
$passMarkers = @('generic 482: all checks passed', 'generic 485: all checks passed', 'generic 501: all checks passed', 'generic 502: all checks passed', 'generic 504: all checks passed', 'generic 505: all checks passed', 'generic 520: all checks passed', 'generic 521: all checks passed', 'generic catch-up: all checks passed', 'generic 555: all checks passed', 'generic 557: all checks passed', 'generic 559: all checks passed', 'generic 565: all checks passed', 'generic 567: all checks passed', 'generic 568: all checks passed', 'generic 580: all checks passed', 'generic 581: all checks passed', 'generic 582: all checks passed', 'generic 583: all checks passed', 'generic 584: all checks passed', 'generic 585: all checks passed')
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
    Write-Host 'Stopping here. Re-run with -Apply to commit. The repayment / recovery / review API and screens need the API + web deploy.' -ForegroundColor Yellow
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
Write-Host '=== INVARIANTS (all identical expected) ===' -ForegroundColor Cyan
$diff = Compare-Object (Get-Content $before) (Get-Content $after)
if (-not $diff) {
    Write-Host "No money moved. ($((Get-Content $after).Count) lines compared)" -ForegroundColor Green
} else {
    $diff | Select-Object -First 40 | Format-Table -AutoSize | Out-String | Write-Host
    Write-Host 'Expected: nothing. Any change must be explained before going further.' -ForegroundColor Red
}

Write-Host ''
