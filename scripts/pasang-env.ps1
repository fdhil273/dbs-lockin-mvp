# Pasang kredensial LockIn ke profil pengguna Windows ini.
# Jalankan di PowerShell:  .\scripts\pasang-env.ps1 -Sumber "E:\WAICY_LockIn\.env"
# Hasil: %APPDATA%\lockin-mvp\.env  (dibaca LockIn saat start; tanpa ini
# halaman hanya menampilkan "server error" karena database tidak diketahui).
param(
  [string]$Sumber = "$PSScriptRoot\..\.env"
)

$tujuan = Join-Path $env:APPDATA "lockin-mvp\.env"
$dir = Split-Path $tujuan -Parent

if (-not (Test-Path $Sumber)) {
  Write-Error "Berkas sumber tidak ada: $Sumber"
  exit 1
}

New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item -Path $Sumber -Destination $tujuan -Force

$kunci = Get-Content $tujuan |
  Where-Object { $_ -match '^\s*[A-Z_]+\s*=' } |
  ForEach-Object { ($_ -split '=')[0].Trim() }

Write-Host "Tersalin ke: $tujuan"
Write-Host ("Kunci: " + ($kunci -join ", "))
Write-Host "Tutup lalu buka ulang LockIn."
