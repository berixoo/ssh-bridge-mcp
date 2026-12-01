@echo off
setlocal EnableExtensions
title Windows OpenSSH Server Setup
set "LOG=%~dp0enable-remote.log"
set "LOCAL_MSI=%~dp0OpenSSH-Win64.msi"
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
echo.
echo  Offline: keep OpenSSH-Win64.msi next to this file.
echo  Online : Windows optional feature or GitHub fallback.
echo ============================================================
echo.

sc.exe query sshd >nul 2>&1
if not errorlevel 1 goto configure

if not exist "%LOCAL_MSI%" goto try_feature
echo [1/4] Installing local OpenSSH-Win64.msi ...
call :install_msi "%LOCAL_MSI%"
sc.exe query sshd >nul 2>&1
if not errorlevel 1 goto configure
echo   [WARN] Local MSI did not register sshd; see the log.

:try_feature
echo [2/4] Trying the Windows optional feature ...
echo   This can take a few minutes.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $cap='OpenSSH.Server~~~~0.0.1.0'; $s=Get-WindowsCapability -Online -Name $cap; if($s.State -eq 'Installed'){ Write-Host '  already installed'; exit 0 }; try { Add-WindowsCapability -Online -Name $cap -ErrorAction Stop | Out-Null } catch { Write-Host ('  ERROR: '+$_.Exception.Message); exit 3 }; if((Get-WindowsCapability -Online -Name $cap).State -ne 'Installed'){ exit 4 }; exit 0" >> "%LOG%" 2>&1
if not errorlevel 1 goto configure
echo   Optional feature failed; last log lines:
powershell -NoProfile -Command "Get-Content '%LOG%' -Tail 6"
echo   Trying DISM ...
dism /online /add-capability /capabilityname:OpenSSH.Server~~~~0.0.1.0 /quiet /norestart >> "%LOG%" 2>&1
sc.exe query sshd >nul 2>&1
if not errorlevel 1 goto configure

echo [3/4] Optional feature and DISM did not install sshd.
echo   GitHub fallback is optional and may be slow or blocked.
choice /C YN /T 15 /D N /M "  Download the official MSI from GitHub"
if errorlevel 2 goto failed
echo   Checking GitHub ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $c=New-Object Net.Sockets.TcpClient; $t=$c.ConnectAsync('api.github.com',443); if(-not ($t.Wait(4000) -and $c.Connected)){ Write-Host '  GitHub is not reachable'; exit 5 }; $c.Dispose(); [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $r=Invoke-RestMethod 'https://api.github.com/repos/PowerShell/Win32-OpenSSH/releases/latest' -Headers @{ 'User-Agent'='ssh-bridge-setup' } -TimeoutSec 30; $a=$r.assets | Where-Object { $_.name -match '^OpenSSH-Win64(?:-v.*)?\.msi$' } | Select-Object -First 1; if(-not $a){ Write-Host '  MSI asset not found'; exit 4 }; $msi=Join-Path $env:TEMP 'OpenSSH-Win64.msi'; Write-Host ('  downloading '+$a.name); Invoke-WebRequest $a.browser_download_url -OutFile $msi -TimeoutSec 240 -UseBasicParsing; Unblock-File $msi; exit 0" >> "%LOG%" 2>&1
if errorlevel 1 goto failed
call :install_msi "%TEMP%\OpenSSH-Win64.msi"
sc.exe query sshd >nul 2>&1
if not errorlevel 1 goto configure
goto failed

:install_msi
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $msi='%~1'; Unblock-File $msi; $p=Start-Process msiexec.exe -ArgumentList @('/i',$msi,'/qn','/norestart') -PassThru; if(-not $p.WaitForExit(300000)){ Stop-Process -Id $p.Id -Force; Write-Host '  msiexec timed out'; exit 7 }; Write-Host ('  msiexec exit code: '+$p.ExitCode); exit $p.ExitCode" >> "%LOG%" 2>&1
exit /b

:configure
echo [4/4] Configuring sshd ...
sc.exe config sshd start= auto >> "%LOG%" 2>&1
net start sshd >> "%LOG%" 2>&1
netsh advfirewall firewall show rule name="OpenSSH-Server-In-TCP" >nul 2>&1
if errorlevel 1 netsh advfirewall firewall add rule name="OpenSSH-Server-In-TCP" dir=in action=allow protocol=TCP localport=22 >> "%LOG%" 2>&1
reg add "HKLM\SOFTWARE\OpenSSH" /v DefaultShell /t REG_SZ /d "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" /f >> "%LOG%" 2>&1
reg add "HKLM\SOFTWARE\OpenSSH" /v DefaultShellCommandOption /t REG_SZ /d "-c" /f >> "%LOG%" 2>&1
echo.
echo Service:
sc.exe query sshd | findstr /i "STATE"
echo.
echo Addresses:
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' } | Select-Object InterfaceAlias,IPAddress | Format-Table -AutoSize"
echo.
echo SSH: ssh %USERNAME%@^<VM-IP^>
echo Log: %LOG%
pause
exit /b 0

:failed
echo.
echo [FAILED] OpenSSH Server is not installed.
echo   Offline fix: copy OpenSSH-Win64.msi next to this script and run again.
echo   Or: Settings - System - Optional features - OpenSSH Server.
echo   Last log lines:
powershell -NoProfile -Command "Get-Content '%LOG%' -Tail 8"
echo   Log: %LOG%
pause
exit /b 1
