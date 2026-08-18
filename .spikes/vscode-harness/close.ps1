# Close ONLY the throwaway harness VS Code instance.
#
# Safety: matches exclusively on the scratch --user-data-dir marker "spike-e-vscode", so the
# user's real VS Code windows (which use the default user-data-dir) can never be selected.

$ErrorActionPreference = 'Stop'

$mine = Get-CimInstance Win32_Process -Filter "Name='Code.exe'" |
	Where-Object { $_.CommandLine -like '*spike-e-vscode*' }

if (-not $mine) { Write-Output 'no harness instance running'; return }

Write-Output ("closing harness pids: " + (($mine | ForEach-Object { $_.ProcessId }) -join ', '))
foreach ($p in $mine) {
	try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { Write-Output ("  pid $($p.ProcessId): $($_.Exception.Message)") }
}
Start-Sleep -Milliseconds 1500
$left = Get-CimInstance Win32_Process -Filter "Name='Code.exe'" | Where-Object { $_.CommandLine -like '*spike-e-vscode*' }
Write-Output ("remaining harness pids: " + (($left | ForEach-Object { $_.ProcessId }) -join ', '))
