!macro customUnInstall
  ; Remove per-user Shiro Standby Helper startup entry and stop any running helper process
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ShiroStandby"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ShiruStandby"
  nsExec::ExecToLog 'powershell -NoProfile -WindowStyle Hidden -Command "Get-CimInstance Win32_Process | Where-Object { $$_.CommandLine -like ''*remote-standby.cjs*'' } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
!macroend
