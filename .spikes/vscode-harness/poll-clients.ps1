# Independently polls the OS process table for `claude attach <id>` clients, twice a second.
# Proves how many attach clients existed at every instant — which is what separates a Ctrl+Z
# detach from an eviction by a second attach.
#
#   Start-Process pwsh -ArgumentList '-NoProfile','-File','poll-clients.ps1','<jobid>','<seconds>'

param([Parameter(Mandatory)] [string] $JobId, [int] $Seconds = 70)

$out = Join-Path $PSScriptRoot 'attach-clients-poll.log'
$deadline = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $deadline) {
	$t = (Get-Date).ToUniversalTime().ToString('HH:mm:ss.fff')
	$p = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" |
		Where-Object { $_.CommandLine -like "*attach $JobId*" })
	Add-Content -Path $out -Value ("{0}Z count={1} pids={2}" -f $t, $p.Count, (($p | ForEach-Object { $_.ProcessId }) -join ','))
	Start-Sleep -Milliseconds 500
}
