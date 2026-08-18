$dir = 'C:\Users\Dmitriy.Smirnov\Projects\SessionAsFiles\.spikes'
$proj = 'C:\Users\Dmitriy.Smirnov\.claude\projects\C--Users-Dmitriy-Smirnov-Projects-SessionAsFiles'
$log = "$dir\prompted.log"
$disp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
Add-Content $log "DISPATCH_EPOCH_MS=$disp"
$out = (& claude --bg --name spike-a-prompted 'Reply with exactly the word OK. Do not use any tools.' 2>&1) | Out-String
Add-Content $log "DISPATCH_OUTPUT: $($out.Trim())"
$id = $null
if ($out -match 'backgrounded\s+.\s+([0-9a-f]{8})') { $id = $Matches[1] }
Add-Content $log "CAPTURED_ID=$id"
for ($i = 0; $i -lt 30; $i++) {
  $t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $raw = (& claude agents --json --all 2>&1) | Out-String
  $line = "t=$t dt=$($t-$disp)ms "
  try {
    $r = @($raw | ConvertFrom-Json) | Where-Object { $_.kind -eq 'background' -and $_.id -eq $id }
    if ($r) {
      $keys = ($r.PSObject.Properties.Name) -join ','
      $line += "KEYS=[$keys] state=$($r.state) status=$($r.status) pid=$($r.pid) startedAt=$($r.startedAt) startedAtType=$($r.startedAt.GetType().Name) startedAt_ge_dispatch=$($r.startedAt -ge $disp) sessionId=$($r.sessionId)"
    } else { $line += "ROW ABSENT" }
  } catch { $line += "PARSE_ERR" }
  $tf = @(Get-ChildItem $proj -Filter "$id*.jsonl" -ErrorAction SilentlyContinue)
  if ($tf) { $line += " TRANSCRIPT=YES len=$($tf[0].Length)" } else { $line += " TRANSCRIPT=NO" }
  Add-Content $log $line
  Start-Sleep -Seconds 2
}
Add-Content $log 'POLL2_DONE'
