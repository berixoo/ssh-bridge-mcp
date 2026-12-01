@echo off
setlocal EnableExtensions
title Windows OpenSSH Server Setup
set "LOG=%~dp0enable-remote.log"
echo === %DATE% %TIME% === >> "%LOG%" 2>&1

rem ---- self-elevate ----
net session >nul 2>&1
if errorlevel 1 (
  echo Requesting administrator privileges...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo ============================================================
echo  Windows OpenSSH Server Setup
echo  Installs and starts OpenSSH Server on TCP 22.
echo ============================================================
echo.

echo [1/3] Installing OpenSSH Server ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $cap='OpenSSH.Server~~~~0.0.1.0'; $s=Get-WindowsCapability -Online -Name $cap; if($s.State -ne 'Installed'){ Add-WindowsCapability -Online -Name $cap | Out-Null }; if((Get-WindowsCapability -Online -Name $cap).State -ne 'Installed'){ exit 3 }; exit 0" >> "%LOG%" 2>&1
if errorlevel 1 (
  echo   Capability install failed; trying DISM ...
  dism /online /add-capability /capabilityname:OpenSSH.Server~~~~0.0.1.0 /quiet /norestart >> "%LOG%" 2>&1
)

sc.exe query sshd >nul 2>&1
if errorlevel 1 (
  if not exist "%SystemRoot%\System32\OpenSSH\sshd.exe" (
    if not exist "%ProgramFiles%\OpenSSH\sshd.exe" (
      echo   Trying the official Win32-OpenSSH MSI from GitHub ...
      powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $r=Invoke-RestMethod 'https://api.github.com/repos/PowerShell/Win32-OpenSSH/releases/latest' -Headers @{ 'User-Agent'='ssh-bridge-setup' }; $a=$r.assets | Where-Object { $_.name -match '^OpenSSH-Win64(?:-v.*)?\.msi$' } | Select-Object -First 1; if(-not $a){ exit 4 }; $msi=Join-Path $env:TEMP 'OpenSSH-Win64.msi'; Invoke-WebRequest $a.browser_download_url -OutFile $msi; $p=Start-Process msiexec.exe -ArgumentList @('/i',$msi,'/qn') -Wait -PassThru; exit $p.ExitCode" >> "%LOG%" 2>&1
    )
  )
)

sc.exe query sshd >nul 2>&1
if errorlevel 1 (
  echo   [WARN] sshd is still not installed. See the log.
) else (
  sc.exe config sshd start= auto >> "%LOG%" 2>&1
  net start sshd >> "%LOG%" 2>&1
  echo   sshd installed and started.
)

netsh advfirewall firewall show rule name="OpenSSH-Server-In-TCP" >nul 2>&1
if errorlevel 1 (
  netsh advfirewall firewall add rule name="OpenSSH-Server-In-TCP" dir=in action=allow protocol=TCP localport=22 >> "%LOG%" 2>&1
)

reg add "HKLM\SOFTWARE\OpenSSH" /v DefaultShell /t REG_SZ /d "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" /f >> "%LOG%" 2>&1
reg add "HKLM\SOFTWARE\OpenSSH" /v DefaultShellCommandOption /t REG_SZ /d "-c" /f >> "%LOG%" 2>&1

echo [2/3] Service status ...
sc.exe query sshd | findstr /i "STATE"
echo.
echo [3/3] Network addresses ...
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' } | Select-Object InterfaceAlias,IPAddress | Format-Table -AutoSize"
echo.
echo SSH: ssh %USERNAME%@^<VM-IP^>
echo Default shell: PowerShell
echo.
echo Log: %LOG%
pause
