# Persistent background worker untuk LockIn Dynamic Island.
# Dimuat SEKALI saja saat aplikasi mulai -> 0 cold-start PowerShell, 0 lag pointer!
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "SilentlyContinue"

# 1. Compile CoreAudio C# wrapper sekali di memori (Volume 0-100% akurat + Mute asli + WM_SETTINGCHANGE)
$cs = @"
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int RegisterControlChangeNotify(IntPtr pNotify);
  int UnregisterControlChangeNotify(IntPtr pNotify);
  int GetChannelCount(out uint pnChannelCount);
  int SetMasterVolumeLevel(float fLevelDB, IntPtr pguidEventContext);
  int SetMasterVolumeLevelScalar(float fLevel, IntPtr pguidEventContext);
  int GetMasterVolumeLevel(out float pfLevelDB);
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int SetChannelVolumeLevel(uint nChannel, float fLevelDB, IntPtr pguidEventContext);
  int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, IntPtr pguidEventContext);
  int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
  int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, IntPtr pguidEventContext);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume aev);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }

public static class LockInNative {
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
  static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);

  static IAudioEndpointVolume GetVolObj() {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    IMMDevice dev;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 0, out dev));
    Guid epvId = typeof(IAudioEndpointVolume).GUID;
    IAudioEndpointVolume epv;
    Marshal.ThrowExceptionForHR(dev.Activate(ref epvId, 23, IntPtr.Zero, out epv));
    return epv;
  }
  public static int GetVolume() {
    try { float v; Marshal.ThrowExceptionForHR(GetVolObj().GetMasterVolumeLevelScalar(out v)); return (int)Math.Round(v * 100f); } catch { return 24; }
  }
  public static bool SetVolume(int pct) {
    try {
      float v = Math.Max(0f, Math.Min(1f, pct / 100f));
      Marshal.ThrowExceptionForHR(GetVolObj().SetMasterVolumeLevelScalar(v, IntPtr.Zero));
      return true;
    } catch { return false; }
  }
  public static bool GetMute() {
    try { bool m; Marshal.ThrowExceptionForHR(GetVolObj().GetMute(out m)); return m; } catch { return false; }
  }
  public static bool SetMute(bool mute) {
    try { Marshal.ThrowExceptionForHR(GetVolObj().SetMute(mute, IntPtr.Zero)); return true; } catch { return false; }
  }
  public static void BroadcastThemeChange() {
    try { UIntPtr res; SendMessageTimeout((IntPtr)0xffff, 0x001A, UIntPtr.Zero, "ImmersiveColorSet", 2, 1000, out res); } catch { }
  }
}
"@
Add-Type -TypeDefinition $cs -ErrorAction SilentlyContinue

# 2. Siapkan jembatan WinRT untuk Media (SMTC) & Radio (Wi-Fi / Bluetooth)
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Radios.Radio, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$asReadMethod = ([System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
})[0]

function Await($op, $t, $ms = 3000) {
  if (-not $op) { return $null }
  $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op))
  $task.Wait($ms) | Out-Null
  return $task.Result
}

$script:smtcMgr = $null
function Get-SmtcSession {
  try {
    if (-not $script:smtcMgr) {
      $script:smtcMgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
    }
    if (-not $script:smtcMgr) { return $null }
    $semua = $script:smtcMgr.GetSessions()
    if ($semua -and $semua.Count -gt 0) {
      # 1. Utamakan sesi yang sedang Playing (selain suara notifikasi singkat Hermes)
      foreach ($ses in $semua) {
        $appId = [string]$ses.SourceAppUserModelId
        if ($appId -match 'hermes') { continue }
        if ([string]$ses.GetPlaybackInfo().PlaybackStatus -eq 'Playing') { return $ses }
      }
      # 2. Kalau tidak ada yang Playing, ambil pemutar musik/browser yang sedang Paused
      foreach ($ses in $semua) {
        $appId = [string]$ses.SourceAppUserModelId
        if ($appId -match 'hermes') { continue }
        if ([string]$ses.GetPlaybackInfo().PlaybackStatus -eq 'Paused') { return $ses }
      }
    }
    $cur = $script:smtcMgr.GetCurrentSession()
    if ($cur -and ([string]$cur.SourceAppUserModelId -notmatch 'hermes')) {
      $st = [string]$cur.GetPlaybackInfo().PlaybackStatus
      if ($st -eq 'Playing' -or $st -eq 'Paused') { return $cur }
    }
    return $null
  } catch { return $null }
}

# Cache sampul album agar hanya diekstrak saat lagu berganti (hemat CPU & memori!)
$script:lastTrackKey = ""
$script:cachedSampul = ""

function Read-MediaNow {
  $s = Get-SmtcSession
  if (-not $s) { return @{ ada = $false } }
  try {
    $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 1500
    $tl = $s.GetTimelineProperties()
    $pb = $s.GetPlaybackInfo()
    $st = [string]$pb.PlaybackStatus

    $judul = [string]$p.Title
    $artis = [string]$p.Artist
    $album = [string]$p.AlbumTitle

    $rawApp = [string]$s.SourceAppUserModelId
    $sumber = switch -Regex ($rawApp) {
      'chrome'  { 'Chrome'; break }
      'spotify' { 'Spotify'; break }
      'msedge'  { 'Edge'; break }
      'firefox' { 'Firefox'; break }
      'brave'   { 'Brave'; break }
      'music'   { 'Music'; break }
      default   { ($rawApp -replace '\.exe$','' -split '[.!\\]')[-1] }
    }

    # Hitung posisi waktu nyata: SMTC tidak meng-update Position tiap detik, melainkan lewat LastUpdatedTime!
    $pos = [double]$tl.Position.TotalSeconds
    $dur = [double]$tl.EndTime.TotalSeconds
    if ($st -eq 'Playing' -and $tl.LastUpdatedTime.Year -gt 2000) {
      $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
      if ($elapsed -gt 0 -and $elapsed -lt 3600) {
        $pos = $pos + $elapsed
      }
    }
    if ($dur -gt 0 -and $pos -gt $dur) { $pos = $dur }
    if ($pos -lt 0) { $pos = 0 }

    $trackKey = "$artis|$judul|$album"
    $kirimSampul = $false
    if ($trackKey -ne $script:lastTrackKey) {
      $script:lastTrackKey = $trackKey
      $script:cachedSampul = ""
      $kirimSampul = $true
      if ($p.Thumbnail) {
        try {
          $stream = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]) 2000
          if ($stream) {
            $netStream = $asReadMethod.Invoke($null, @($stream))
            $ms = New-Object System.IO.MemoryStream
            $netStream.CopyTo($ms)
            $bytes = $ms.ToArray()
            if ($bytes.Length -gt 0 -and $bytes.Length -lt 2000000) {
              $mime = if ($bytes.Length -gt 3 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8) { "image/jpeg" } else { "image/png" }
              $script:cachedSampul = "data:$mime;base64," + [Convert]::ToBase64String($bytes)
            }
            $ms.Dispose()
            $netStream.Dispose()
          }
        } catch {}
      }
    }

    $shuffle = [bool]$pb.IsShuffleActive
    $repeat  = [string]$pb.AutoRepeatMode # None | Track | List

    return [ordered]@{
      ada      = $true
      judul    = $judul
      artis    = $artis
      album    = $album
      sumber   = $sumber
      trackKey = $trackKey
      sampul   = if ($kirimSampul) { $script:cachedSampul } else { "" }
      posisi   = [math]::Round($pos, 2)
      durasi   = [math]::Round($dur, 2)
      status   = $st
      shuffle  = $shuffle
      repeat   = $repeat
    }
  } catch {
    return @{ ada = $false }
  }
}

function Invoke-MediaControl($aksi, $nilai) {
  $s = Get-SmtcSession
  try {
    switch ($aksi) {
      "play" {
        if ($s) { [void](Await ($s.TryTogglePlayPauseAsync()) ([bool]) 1500); return @{ ok = $true } }
      }
      "next" {
        if ($s) { [void](Await ($s.TrySkipNextAsync()) ([bool]) 1500); return @{ ok = $true } }
      }
      "prev" {
        if ($s) { [void](Await ($s.TrySkipPreviousAsync()) ([bool]) 1500); return @{ ok = $true } }
      }
      "seek" {
        if ($s) {
          $detik = [double]$nilai
          $ticks = [int64]($detik * 10000000)
          [void](Await ($s.TryChangePlaybackPositionAsync($ticks)) ([bool]) 1500)
          return @{ ok = $true }
        }
      }
      "shuffle" {
        if ($s) {
          $pb = $s.GetPlaybackInfo()
          $next = -not [bool]$pb.IsShuffleActive
          $ok = Await ($s.TryChangeShuffleActiveAsync($next)) ([bool]) 1500
          return @{ ok = [bool]$ok; shuffle = $next }
        }
      }
      "repeat" {
        if ($s) {
          $pb = $s.GetPlaybackInfo()
          $cur = [string]$pb.AutoRepeatMode
          $nextMode = switch ($cur) {
            "None"  { [Windows.Media.MediaPlaybackAutoRepeatMode]::List; break }
            "List"  { [Windows.Media.MediaPlaybackAutoRepeatMode]::Track; break }
            default { [Windows.Media.MediaPlaybackAutoRepeatMode]::None }
          }
          $ok = Await ($s.TryChangeAutoRepeatModeAsync($nextMode)) ([bool]) 1500
          return @{ ok = [bool]$ok; repeat = [string]$nextMode }
        }
      }
    }
  } catch {}
  return @{ ok = $false }
}

function Get-NightLightOn {
  try {
    $k = "HKCU:\Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default`$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate"
    $d = (Get-ItemProperty -Path $k -Name Data -ErrorAction Stop).Data
    return ($d.Length -gt 18 -and $d[18] -eq 0x15)
  } catch { return $false }
}

function Toggle-NightLight {
  try {
    $k = "HKCU:\Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default`$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate"
    $data = (Get-ItemProperty -Path $k -Name Data -ErrorAction Stop).Data
    if (-not $data -or $data.Length -lt 24) { return @{ ok = $false } }
    $currentlyOn = ($data[18] -eq 0x15)
    if ($currentlyOn) {
      # Matikan Night Light: hapus 2 byte [23..24] dan ubah marker 0x15 -> 0x13
      $newData = New-Object byte[] ($data.Length - 2)
      [Array]::Copy($data, 0, $newData, 0, 22)
      if ($data.Length -gt 24) { [Array]::Copy($data, 25, $newData, 23, $data.Length - 25) }
      $newData[18] = 0x13
    } else {
      # Nyalakan Night Light: sisipkan 0x10, 0x00 di indeks 23..24 dan ubah marker 0x13 -> 0x15
      $newData = New-Object byte[] ($data.Length + 2)
      [Array]::Copy($data, 0, $newData, 0, 22)
      $newData[23] = 0x10
      $newData[24] = 0x00
      if ($data.Length -gt 22) { [Array]::Copy($data, 23, $newData, 25, $data.Length - 23) }
      $newData[18] = 0x15
    }
    for ($i = 10; $i -lt 15; $i++) {
      if ($newData[$i] -ne 0xff) { $newData[$i]++; break }
    }
    Set-ItemProperty -Path $k -Name Data -Value $newData -Type Binary -ErrorAction Stop
    return @{ ok = $true; on = (-not $currentlyOn) }
  } catch {
    return @{ ok = $false }
  }
}

function Get-BatterySaverOn {
  try {
    $st = Get-CimInstance -Namespace root/cimv2/power -ClassName Win32_PowerPlan -ErrorAction SilentlyContinue
    $out = powercfg /query SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 2>$null
    foreach ($l in $out) {
      if ($l -match 'Current DC Power Setting Index:\s*0x([0-9a-fA-F]+)') {
        $val = [Convert]::ToInt32($Matches[1], 16)
        return ($val -ge 95)
      }
    }
  } catch {}
  return $false
}

function Read-SysInfo {
  # Wi-Fi cepat lewat netsh (tanpa Get-PnpDevice yang berat!)
  $ssid = ""
  $wifiOn = $false
  try {
    $wlan = netsh wlan show interfaces 2>$null
    foreach ($line in $wlan) {
      if ($line -match '^\s*Radio status\s*:\s*Hardware On\s+Software On') { $wifiOn = $true }
      if ($line -match '^\s*State\s*:\s*(.+)$' -and $Matches[1].Trim() -match 'connected') { $wifiOn = $true }
      if ($line -match '^\s*SSID\s*:\s*(.+)$' -and $line -notmatch 'BSSID') { $ssid = $Matches[1].Trim() }
    }
  } catch {}

  # Bluetooth cepat lewat Radio API WinRT (in-memory, < 5ms!)
  $btOn = $false
  try {
    $radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]) 1200
    if ($radios) {
      $btRadio = $radios | Where-Object { $_.Kind -eq 2 } | Select-Object -First 1
      if ($btRadio) { $btOn = ([string]$btRadio.State -eq 'On') }
    }
  } catch {}

  # Kecerahan WMI ringan
  $terang = -1
  try {
    $b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $b.CurrentBrightness) { $terang = [int]$b.CurrentBrightness }
  } catch {}

  # Mode gelap Registry
  $gelap = $true
  try {
    $v = Get-ItemPropertyValue -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -Name 'AppsUseLightTheme' -ErrorAction Stop
    $gelap = ($v -eq 0)
  } catch {}

  return [ordered]@{
    wifiOn = $wifiOn
    ssid   = $ssid
    btOn   = $btOn
    terang = $terang
    volume = [LockInNative]::GetVolume()
    senyap = [LockInNative]::GetMute()
    gelap  = $gelap
    night  = (Get-NightLightOn)
    hemat  = (Get-BatterySaverOn)
  }
}

function Set-RadioState($kind, $turnOn) {
  try {
    $akses = Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]) 2000
    if ([string]$akses -ne 'Allowed') { return @{ ok = $false; reason = [string]$akses } }
    $radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]) 2000
    $r = $radios | Where-Object { $_.Kind -eq $kind } | Select-Object -First 1
    if (-not $r) { return @{ ok = $false; reason = 'NO_RADIO' } }
    $target = if ($turnOn) { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
    $st = Await ($r.SetStateAsync($target)) ([Windows.Devices.Radios.RadioAccessStatus]) 3000
    return @{ ok = ([string]$st -eq 'Allowed'); state = [string]$r.State }
  } catch {
    return @{ ok = $false; reason = $_.Exception.Message }
  }
}

# Beri tahu Electron bahwa daemon siap
Write-Output '{"ready":true}'
[Console]::Out.Flush()

# Loop pembaca perintah JSON per baris dari stdin
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $line = $line.Trim()
  if (-not $line) { continue }
  $reqId = 0
  try {
    $cmd = $line | ConvertFrom-Json
    $reqId = $cmd.id
    $op = [string]$cmd.op
    $res = @{ ok = $false }

    switch ($op) {
      "media" {
        if ($cmd.forceCover) { $script:lastTrackKey = "" }
        $res = Read-MediaNow
      }
      "mediaCtl" {
        $res = Invoke-MediaControl ([string]$cmd.aksi) $cmd.nilai
      }
      "sysinfo" {
        $res = Read-SysInfo
      }
      "volume" {
        $okVol = [LockInNative]::SetVolume([int]$cmd.nilai)
        [void][LockInNative]::SetMute($false)
        $res = @{ ok = $okVol; volume = [LockInNative]::GetVolume(); senyap = [LockInNative]::GetMute() }
      }
      "senyap" {
        $target = if ($null -ne $cmd.nilai) { [bool]$cmd.nilai } else { -not [LockInNative]::GetMute() }
        $okMute = [LockInNative]::SetMute($target)
        $res = @{ ok = $okMute; senyap = [LockInNative]::GetMute() }
      }
      "terang" {
        $pct = [byte][Math]::Max(0, [Math]::Min(100, [int]$cmd.nilai))
        $inst = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1
        Invoke-CimMethod -InputObject $inst -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = $pct } -ErrorAction Stop | Out-Null
        $res = @{ ok = $true; terang = [int]$pct }
      }
      "gelap" {
        $pPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
        $cur = Get-ItemPropertyValue -Path $pPath -Name 'AppsUseLightTheme' -ErrorAction SilentlyContinue
        $nextDark = ($cur -ne 0)
        $val = if ($nextDark) { 0 } else { 1 }
        Set-ItemProperty -Path $pPath -Name 'AppsUseLightTheme' -Value $val -Type DWord
        Set-ItemProperty -Path $pPath -Name 'SystemUsesLightTheme' -Value $val -Type DWord
        [LockInNative]::BroadcastThemeChange()
        $res = @{ ok = $true; gelap = $nextDark }
      }
      "night" {
        $res = Toggle-NightLight
      }
      "hemat" {
        $curOn = Get-BatterySaverOn
        $nextVal = if ($curOn) { 20 } else { 100 }
        powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD $nextVal 2>$null | Out-Null
        powercfg /setactive SCHEME_CURRENT 2>$null | Out-Null
        $afterOn = Get-BatterySaverOn
        $res = @{ ok = ($afterOn -ne $curOn); on = $afterOn }
      }
      "wifi" {
        $res = Set-RadioState 1 ([string]$cmd.nilai -eq "1")
      }
      "bt" {
        $res = Set-RadioState 2 ([string]$cmd.nilai -eq "1")
      }
      "kunci" {
        Start-Process "rundll32.exe" -ArgumentList "user32.dll,LockWorkStation"
        $res = @{ ok = $true }
      }
    }
    $out = @{ id = $reqId; data = $res } | ConvertTo-Json -Compress -Depth 5
    Write-Output $out
    [Console]::Out.Flush()
  } catch {
    $errOut = @{ id = $reqId; data = @{ ok = $false; err = $_.Exception.Message } } | ConvertTo-Json -Compress
    Write-Output $errOut
    [Console]::Out.Flush()
  }
}
