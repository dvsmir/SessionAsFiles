param([int]$Count = 26, [int]$IntervalSec = 5)
$dir = 'C:\Users\Dmitriy.Smirnov\Projects\SessionAsFiles\.spikes\snaps'
New-Item -ItemType Directory -Force $dir | Out-Null
$mine = @('f8abdea2','2b5e632c','53de30cd','4d57771d','edc9aa61')
for ($i = 0; $i -lt $Count; $i++) {
  $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $raw = (& claude agents --json --all 2>&1) | Out-String
  $t1 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $n = ('{0:d3}' -f $i)
  Set-Content -Path "$dir\snap-$n.json" -Value $raw -NoNewline
  # per-snapshot summary of just my background jobs, with exact key order
  $lines = @("# snap $n  wallclock_ms=$t0  agents_call_duration_ms=$($t1-$t0)")
  try {
    $arr = $raw | ConvertFrom-Json
    foreach ($r in $arr) {
      $id = $null
      if ($r.PSObject.Properties.Name -contains 'id') { $id = $r.id }
      if ($r.kind -eq 'background' -and $mine -contains $id) {
        $keys = ($r.PSObject.Properties.Name) -join ','
        $vals = ($r.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' | '
        $lines += "ID=$id KEYS=[$keys]"
        $lines += "   VALS: $vals"
      }
    }
  } catch { $lines += "PARSE_ERROR: $($_.Exception.Message)" }
  Set-Content -Path "$dir\summary-$n.txt" -Value ($lines -join "`n")
  if ($i -lt $Count - 1) { Start-Sleep -Seconds $IntervalSec }
}
'POLL_DONE'
