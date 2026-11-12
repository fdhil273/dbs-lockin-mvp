@echo off
title LockIn
cd /d "%~dp0"

if not exist node_modules (
  echo Menyiapkan dependency, sekali saja...
  call npm install
)

set NODE_OPTIONS=--dns-result-order=ipv4first
echo Menyalakan server di port 3001... (IPv4 lebih dulu)
start "LockIn Server" /min cmd /c "npx next dev --webpack -p 3001"

echo Menunggu server siap...
powershell -NoProfile -Command "for($i=0;$i -lt 40;$i++){try{$r=Invoke-WebRequest -UseBasicParsing http://localhost:3001/login -TimeoutSec 2; if($r.StatusCode -eq 200){exit 0}}catch{};Start-Sleep -Milliseconds 800};exit 1"
if errorlevel 1 echo Server lambat, tetap dilanjutkan.

echo Menyalakan LockIn Island...
call npx electron .
