@echo off
rem Runs `claude attach <id>` with stdout still on the conpty (so the TUI works normally) but
rem stderr redirected to a file, and appends the client's exit code.
rem
rem This is what separates a graceful Ctrl+Z detach from an EVICTION: a client that was kicked
rem by a second attach prints "Session opened in another window" on stderr, so its absence in
rem the log is evidence the exit was not an eviction.
rem
rem   %1 = job id      %2 = stderr log path
"C:\Users\Dmitriy.Smirnov\.local\bin\claude.exe" attach %1 2>"%~2"
echo EXITCODE=%ERRORLEVEL%>>"%~2"
