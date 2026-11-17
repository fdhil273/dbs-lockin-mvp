param()
# Baca lagu yang sedang diputar di Windows (Spotify/browser/Media Player).
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, $t) {
  $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  $task.Result
}

try {
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  $s = $mgr.GetCurrentSession()
  if (-not $s) { '{"ada":false}'; exit }
  $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $tl = $s.GetTimelineProperties()
  $st = $s.GetPlaybackInfo().PlaybackStatus
  $o = [ordered]@{
    ada    = $true
    judul  = [string]$p.Title
    artis  = [string]$p.Artist
    album  = [string]$p.AlbumTitle
    posisi = [math]::Round($tl.Position.TotalSeconds, 1)
    durasi = [math]::Round($tl.EndTime.TotalSeconds, 1)
    status = [string]$st
  }
  $o | ConvertTo-Json -Compress
} catch {
  '{"ada":false,"err":"' + ($_.Exception.Message -replace '"', "'") + '"}'
}
