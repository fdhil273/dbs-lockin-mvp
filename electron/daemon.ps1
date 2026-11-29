# Persistent background worker untuk LockIn Dynamic Island.
# Dimuat SEKALI saja saat aplikasi mulai -> 0 cold-start PowerShell, 0 lag pointer!
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "SilentlyContinue"

# 1. Compile CoreAudio + OSD + Foreground C# wrapper sekali di memori
$cs = @"
using System;
using System.Text;
using System.Threading;
using System.Management;
using System.Runtime.InteropServices;

[Guid("657804FA-D6AD-4496-8A60-352752AF4F89"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAudioEndpointVolumeCallback {
  [PreserveSig]
  int OnNotify(IntPtr pNotifyData);
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  [PreserveSig] int RegisterControlChangeNotify(IAudioEndpointVolumeCallback pNotify);
  [PreserveSig] int UnregisterControlChangeNotify(IAudioEndpointVolumeCallback pNotify);
  [PreserveSig] int GetChannelCount(out uint pnChannelCount);
  [PreserveSig] int SetMasterVolumeLevel(float fLevelDB, IntPtr pguidEventContext);
  [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, IntPtr pguidEventContext);
  [PreserveSig] int GetMasterVolumeLevel(out float pfLevelDB);
  [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
  [PreserveSig] int SetChannelVolumeLevel(uint nChannel, float fLevelDB, IntPtr pguidEventContext);
  [PreserveSig] int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, IntPtr pguidEventContext);
  [PreserveSig] int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
  [PreserveSig] int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
  [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, IntPtr pguidEventContext);
  [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  [PreserveSig] int Activate(ref Guid id, int clsCtx, IntPtr activationParams, out IAudioEndpointVolume aev);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }

[StructLayout(LayoutKind.Sequential)]
struct AUDIO_VOLUME_NOTIFICATION_DATA {
  public Guid guidEventContext;
  public int bMuted;
  public float fMasterVolume;
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public class LockInVolumeCallback : IAudioEndpointVolumeCallback {
  public int OnNotify(IntPtr pNotifyData) {
    try {
      if (pNotifyData != IntPtr.Zero) {
        var data = (AUDIO_VOLUME_NOTIFICATION_DATA)Marshal.PtrToStructure(pNotifyData, typeof(AUDIO_VOLUME_NOTIFICATION_DATA));
        int pct = Math.Max(0, Math.Min(100, (int)Math.Round(data.fMasterVolume * 100f)));
        bool muted = data.bMuted != 0;
        LockInNative.EmitVolumeIfChanged(pct, muted);
      } else {
        LockInNative.EmitVolumeIfChanged(LockInNative.GetVolume(), LockInNative.GetMute());
      }
    } catch { }
    return 0;
  }
}

public static class LockInNative {
  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
  static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);

  [DllImport("user32.dll")]
  static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

  [DllImport("user32.dll")]
  static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll")]
  static extern int GetWindowLong(IntPtr hWnd, int nIndex);

  [DllImport("user32.dll")]
  static extern short GetAsyncKeyState(int vKey);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  private static readonly object _outLock = new object();
  private static readonly object _volLock = new object();
  private static readonly object _briLock = new object();
  private static IAudioEndpointVolume _epvKeepAlive = null;
  private static LockInVolumeCallback _volCbKeepAlive = null;
  private static ManagementEventWatcher _briWatcherKeepAlive = null;
  private static int _lastVol = -1;
  private static bool _lastMute = false;
  private static int _lastBri = -1;
  private static volatile bool _osdStarted = false;
  private static volatile bool _briWatcherStopped = false;

  public static void WriteLine(string json) {
    if (string.IsNullOrEmpty(json)) return;
    lock (_outLock) {
      Console.WriteLine(json);
      Console.Out.Flush();
    }
  }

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

  public static void EmitVolumeIfChanged(int pct, bool muted) {
    bool changed = false;
    lock (_volLock) {
      if (pct != _lastVol || muted != _lastMute) {
        _lastVol = pct;
        _lastMute = muted;
        changed = true;
      }
    }
    if (changed) {
      WriteLine("{\"event\":\"osd\",\"kind\":\"volume\",\"value\":" + pct + ",\"muted\":" + (muted ? "true" : "false") + "}");
    }
  }

  public static void EmitBrightnessIfChanged(int pct) {
    if (pct < 0 || pct > 100) return;
    bool changed = false;
    lock (_briLock) {
      if (pct != _lastBri) {
        _lastBri = pct;
        changed = true;
      }
    }
    if (changed) {
      WriteLine("{\"event\":\"osd\",\"kind\":\"brightness\",\"value\":" + pct + "}");
    }
  }

  static int ReadBrightnessWmi() {
    try {
      using (var searcher = new ManagementObjectSearcher("root\\WMI", "SELECT CurrentBrightness FROM WmiMonitorBrightness"))
      using (var col = searcher.Get()) {
        foreach (ManagementObject obj in col) {
          using (obj) {
            object val = obj["CurrentBrightness"];
            if (val != null) return Convert.ToInt32(val);
          }
        }
      }
    } catch { }
    return -1;
  }

  public static void InitOsdWatchers() {
    if (_osdStarted) return;
    _osdStarted = true;

    try {
      var epv = GetVolObj();
      float v;
      bool m;
      Marshal.ThrowExceptionForHR(epv.GetMasterVolumeLevelScalar(out v));
      Marshal.ThrowExceptionForHR(epv.GetMute(out m));
      lock (_volLock) {
        _lastVol = Math.Max(0, Math.Min(100, (int)Math.Round(v * 100f)));
        _lastMute = m;
      }
      var cb = new LockInVolumeCallback();
      int hr = epv.RegisterControlChangeNotify(cb);
      if (hr == 0) {
        _epvKeepAlive = epv;
        _volCbKeepAlive = cb;
      }
    } catch { }

    var tClick = new Thread(() => {
      try {
        bool wasDown = false;
        while (_osdStarted) {
          Thread.Sleep(55);
          bool down = ((GetAsyncKeyState(0x01) & 0x8000) != 0) || ((GetAsyncKeyState(0x02) & 0x8000) != 0);
          if (down && !wasDown) {
            WriteLine("{\"event\":\"pointerdown\"}");
          }
          wasDown = down;
        }
      } catch { }
    });
    tClick.IsBackground = true;
    tClick.Start();

    var t = new Thread(() => {
      try {
        int initBri = ReadBrightnessWmi();
        if (initBri >= 0) {
          lock (_briLock) { _lastBri = initBri; }
        }
        bool watcherActive = false;
        _briWatcherStopped = false;
        if (initBri >= 0) {
          try {
            var w = new ManagementEventWatcher(
              new ManagementScope("root\\WMI"),
              new WqlEventQuery("SELECT * FROM WmiMonitorBrightnessEvent")
            );
            w.EventArrived += (sender, args) => {
              try {
                object bObj = args.NewEvent != null ? args.NewEvent["Brightness"] : null;
                if (bObj != null) EmitBrightnessIfChanged(Convert.ToInt32(bObj));
              } catch { }
            };
            w.Stopped += (sender, args) => { _briWatcherStopped = true; };
            w.Start();
            _briWatcherKeepAlive = w;
            watcherActive = true;
          } catch {
            watcherActive = false;
          }
        }
        while (_osdStarted) {
          if (watcherActive && !_briWatcherStopped) {
            Thread.Sleep(1000);
            continue;
          }
          Thread.Sleep(400);
          int b = ReadBrightnessWmi();
          if (b >= 0) {
            bool emit = false;
            lock (_briLock) {
              if (_lastBri < 0) _lastBri = b;
              else if (b != _lastBri) { _lastBri = b; emit = true; }
            }
            if (emit) WriteLine("{\"event\":\"osd\",\"kind\":\"brightness\",\"value\":" + b + "}");
          } else {
            // No WMI brightness support on this display; back off lightly
            Thread.Sleep(1600);
          }
        }
      } catch { }
    });
    t.IsBackground = true;
    t.Start();
  }

  public static void CleanupOsdWatchers() {
    _osdStarted = false;
    try {
      if (_epvKeepAlive != null && _volCbKeepAlive != null) {
        _epvKeepAlive.UnregisterControlChangeNotify(_volCbKeepAlive);
      }
    } catch { }
    try {
      if (_briWatcherKeepAlive != null) {
        _briWatcherKeepAlive.Stop();
        _briWatcherKeepAlive.Dispose();
      }
    } catch { }
    _epvKeepAlive = null;
    _volCbKeepAlive = null;
    _briWatcherKeepAlive = null;
  }

  private static string EscapeJson(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    var sb = new StringBuilder(s.Length + 8);
    foreach (char c in s) {
      if (c == '\\') sb.Append("\\\\");
      else if (c == '"') sb.Append("\\\"");
      else if (c == '\b') sb.Append("\\b");
      else if (c == '\f') sb.Append("\\f");
      else if (c == '\n') sb.Append("\\n");
      else if (c == '\r') sb.Append("\\r");
      else if (c == '\t') sb.Append("\\t");
      else if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
      else sb.Append(c);
    }
    return sb.ToString();
  }

  public static string GetForegroundInfoJson() {
    try {
      IntPtr h = GetForegroundWindow();
      if (h == IntPtr.Zero) return "{\"w\":0,\"h\":0,\"pid\":0,\"cls\":\"\",\"style\":0}";
      RECT r;
      GetWindowRect(h, out r);
      int w = Math.Max(0, r.Right - r.Left);
      int hh = Math.Max(0, r.Bottom - r.Top);
      uint pid = 0;
      GetWindowThreadProcessId(h, out pid);
      var clsSb = new StringBuilder(256);
      GetClassName(h, clsSb, clsSb.Capacity);
      uint style = unchecked((uint)GetWindowLong(h, -16));
      return "{\"w\":" + w + ",\"h\":" + hh + ",\"pid\":" + pid + ",\"cls\":\"" + EscapeJson(clsSb.ToString()) + "\",\"style\":" + style + "}";
    } catch {
      return "{\"w\":0,\"h\":0,\"pid\":0,\"cls\":\"\",\"style\":0}";
    }
  }

  public static void BroadcastThemeChange() {
    try { UIntPtr res; SendMessageTimeout((IntPtr)0xffff, 0x001A, UIntPtr.Zero, "ImmersiveColorSet", 2, 1000, out res); } catch { }
  }
}
"@
Add-Type -TypeDefinition $cs -ReferencedAssemblies "System.Management" -ErrorAction SilentlyContinue

# 2. Siapkan jembatan WinRT untuk Media (SMTC) & Radio (Wi-Fi / Bluetooth)
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Radios.Radio, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
[Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.UI.Notifications.NotificationKinds, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.UI.Notifications.KnownNotificationBindings, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null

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
    if (-not $data -or $data.Length -lt 25) { return @{ ok = $false } }
    $currentlyOn = ($data[18] -eq 0x15)
    if ($currentlyOn) {
      # Matikan Night Light: hapus 2 byte [23..24] dan ubah marker 0x15 -> 0x13
      $newData = New-Object byte[] ($data.Length - 2)
      [Array]::Copy($data, 0, $newData, 0, 23)
      if ($data.Length -gt 25) { [Array]::Copy($data, 25, $newData, 23, $data.Length - 25) }
      $newData[18] = 0x13
    } else {
      # Nyalakan Night Light: sisipkan 0x10, 0x00 di indeks 23..24 dan ubah marker 0x13 -> 0x15
      $newData = New-Object byte[] ($data.Length + 2)
      [Array]::Copy($data, 0, $newData, 0, 23)
      $newData[23] = 0x10
      $newData[24] = 0x00
      if ($data.Length -gt 23) { [Array]::Copy($data, 23, $newData, 25, $data.Length - 23) }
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

function Read-SystemNotifications {
  try {
    $listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
    if (-not $listener) { return @{ ok = $false; access = "Unavailable"; items = @() } }
    $access = [string]$listener.GetAccessStatus()
    if ($access -ne "Allowed") {
      return @{ ok = $true; access = $access; items = @() }
    }
    $opN = $listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)
    $tType = [System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]]
    $task = $asTaskGeneric.MakeGenericMethod($tType).Invoke($null, @($opN))
    $task.Wait(2000) | Out-Null
    $raw = @($task.Result)
    $out = @()
    $start = [Math]::Max(0, $raw.Length - 15)
    for ($i = $start; $i -lt $raw.Length; $i++) {
      $n = $raw[$i]
      if (-not $n) { continue }
      $appName = try { [string]$n.AppInfo.DisplayInfo.DisplayName } catch { "Windows" }
      if (-not $appName) { $appName = "Windows" }
      $title = ""
      $body = ""
      try {
        $binding = $n.Notification.Visual.GetBinding([Windows.UI.Notifications.KnownNotificationBindings]::ToastGeneric)
        if ($binding) {
          $texts = @($binding.GetTextElements() | ForEach-Object { [string]$_.Text })
          if ($texts.Length -gt 0) { $title = $texts[0] }
          if ($texts.Length -gt 1) { $body = ($texts[1..($texts.Length - 1)] -join " ").Trim() }
        }
      } catch { }
      $ts = try { [int64]$n.CreationTime.ToUnixTimeMilliseconds() } catch { 0 }
      $out += @{
        id = [uint32]$n.Id
        app = $appName
        title = $title
        body = $body
        ts = $ts
      }
    }
    return @{ ok = $true; access = "Allowed"; items = $out }
  } catch {
    return @{ ok = $false; access = "Error"; items = @(); err = $_.Exception.Message }
  }
}

# Aktifkan pemantau volume & kecerahan OSD (background thread + CoreAudio COM callback)
[LockInNative]::InitOsdWatchers()

# Beri tahu Electron bahwa daemon siap (via synchronized writer)
[LockInNative]::WriteLine('{"ready":true}')

# Loop pembaca perintah JSON per baris dari stdin
try {
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    $line = $line.Trim()
    if (-not $line) { continue }
    $reqId = 0
    try {
      $cmd = $line | ConvertFrom-Json
      $reqId = $cmd.id
      $op = [string]$cmd.op

      if ($op -eq "foreground") {
        $fgJson = [LockInNative]::GetForegroundInfoJson()
        $idJson = if ($reqId -is [string]) { $reqId | ConvertTo-Json -Compress } else { "$reqId" }
        [LockInNative]::WriteLine("{`"id`":$idJson,`"data`":$fgJson}")
        continue
      }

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
          Start-Process "rundll32.exe" -ArgumentList "user32.dll,LockWorkStation" | Out-Null
          $res = @{ ok = $true }
        }
        "notifs" {
          $res = Read-SystemNotifications
        }
      }
      $out = @{ id = $reqId; data = $res } | ConvertTo-Json -Compress -Depth 5
      [LockInNative]::WriteLine($out)
    } catch {
      $errOut = @{ id = $reqId; data = @{ ok = $false; err = $_.Exception.Message } } | ConvertTo-Json -Compress
      [LockInNative]::WriteLine($errOut)
    }
  }
} finally {
  [LockInNative]::CleanupOsdWatchers()
}
