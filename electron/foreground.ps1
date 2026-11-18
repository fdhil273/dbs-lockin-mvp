param()
# Jendela mana yang sedang di depan + apakah fullscreen. Dipakai untuk "sembunyi saat fullscreen".
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Depan {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$h = [Depan]::GetForegroundWindow()
$r = New-Object Depan+RECT
[void][Depan]::GetWindowRect($h, [ref]$r)
$prosesId = 0
[void][Depan]::GetWindowThreadProcessId($h, [ref]$prosesId)
$w = $r.Right - $r.Left
$hh = $r.Bottom - $r.Top
"{`"w`":$w,`"h`":$hh,`"pid`":$pid}"
