param()
# Jendela mana yang sedang di depan + apakah fullscreen. Dipakai untuk "sembunyi saat fullscreen".
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Depan {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int nIndex);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$h = [Depan]::GetForegroundWindow()
$r = New-Object Depan+RECT
[void][Depan]::GetWindowRect($h, [ref]$r)
$prosesId = 0
[void][Depan]::GetWindowThreadProcessId($h, [ref]$prosesId)
$clsSb = New-Object System.Text.StringBuilder 256
[void][Depan]::GetClassName($h, $clsSb, $clsSb.Capacity)
$clsJson = $clsSb.ToString() | ConvertTo-Json -Compress
$style = [uint32]([Depan]::GetWindowLong($h, -16))
$w = [Math]::Max(0, $r.Right - $r.Left)
$hh = [Math]::Max(0, $r.Bottom - $r.Top)
"{`"w`":$w,`"h`":$hh,`"pid`":$prosesId,`"cls`":$clsJson,`"style`":$style}"
