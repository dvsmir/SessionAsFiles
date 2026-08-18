# Launch the spike harness in a THROWAWAY VS Code window.
#
# Uses an isolated --user-data-dir and --extensions-dir so the real profile, its settings and
# the installed anthropic.claude-code extension are never touched.
#
#   .\launch.ps1                                   # idle: just log one snapshot
#   .\launch.ps1 -Scenario s2 -Variant version     # S-2 with claude.exe --version
#   .\launch.ps1 -Scenario s2 -Variant sleep       # S-2 with a long-lived powershell process
#   .\launch.ps1 -Scenario s2 -Variant attach      # S-2 against a real `claude attach` client
#   .\launch.ps1 -Scenario s3                      # S-3 Ctrl+Z through conpty
#   .\launch.ps1 -Scenario s2 -Variant sleep -PersistentSessions false
#
# -Variant attach and -Scenario s3 need attach-target.txt to hold a live job id.

param(
	[ValidateSet('idle', 's2', 's3', 's3ctl', 's3wrap', 's3evict', 's2reopen')] [string] $Scenario = 'idle',
	[ValidateSet('version', 'sleep', 'attach')] [string] $Variant = 'version',
	[ValidateSet('default', 'true', 'false')] [string] $PersistentSessions = 'default',
	[switch] $CtrlZAfterReload,
	[switch] $KeepRunner,   # relaunch without resetting runner.json (needed for s2reopen step 1)
	[switch] $Reset
)

$ErrorActionPreference = 'Stop'
$Harness = $PSScriptRoot
$Code = 'C:\Users\Dmitriy.Smirnov\AppData\Local\Programs\Microsoft VS Code\bin\code.cmd'
$Scratch = Join-Path $env:TEMP 'spike-e-vscode'
$Ud = Join-Path $Scratch 'ud'
$Ext = Join-Path $Scratch 'ext'
$Workspace = (Resolve-Path (Join-Path $Harness '..\..')).Path

New-Item -ItemType Directory -Force (Join-Path $Ud 'User') | Out-Null
New-Item -ItemType Directory -Force $Ext | Out-Null

$settings = [ordered]@{
	'security.workspace.trust.enabled'     = $false
	'window.restoreWindows'                = 'none'
	'workbench.startupEditor'              = 'none'
	'update.mode'                          = 'none'
	'telemetry.telemetryLevel'             = 'off'
	'extensions.autoUpdate'                = $false
	'terminal.integrated.confirmOnExit'    = 'never'
	'terminal.integrated.confirmOnKill'    = 'never'
	'terminal.integrated.showExitAlert'    = $false
}
if ($PersistentSessions -ne 'default') {
	$settings['terminal.integrated.enablePersistentSessions'] = ($PersistentSessions -eq 'true')
}
$settings | ConvertTo-Json | Set-Content -Path (Join-Path $Ud 'User\settings.json') -Encoding utf8

if ($Reset) {
	Remove-Item (Join-Path $Harness 'observations.log') -ErrorAction SilentlyContinue
}
Remove-Item (Join-Path $Harness 'DONE.txt') -ErrorAction SilentlyContinue

if (-not $KeepRunner) {
	@{ scenario = $Scenario; variant = $Variant; step = 0; ctrlzAfterReload = [bool]$CtrlZAfterReload } | ConvertTo-Json |
		Set-Content -Path (Join-Path $Harness 'runner.json') -Encoding utf8
}
Write-Output ("runner.json: " + ((Get-Content (Join-Path $Harness 'runner.json') -Raw) -replace "\s+", ' '))

Write-Output "scenario=$Scenario variant=$Variant persistentSessions=$PersistentSessions"
Write-Output "user-data-dir=$Ud"

& $Code --new-window --user-data-dir=$Ud --extensions-dir=$Ext `
	--extensionDevelopmentPath=$Harness --disable-workspace-trust `
	$Workspace
