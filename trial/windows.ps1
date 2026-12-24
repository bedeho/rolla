# Trial: what a visitor's first install looks like on a GitHub Windows machine.
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Mouse {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(200); mouse_event(2,0,0,0,UIntPtr.Zero); System.Threading.Thread.Sleep(80); mouse_event(4,0,0,0,UIntPtr.Zero); }
}
"@
[Mouse]::SetProcessDPIAware() | Out-Null
$out = "$PWD\pictures"; New-Item -ItemType Directory -Force $out | Out-Null
$script:n = 0
function Shot($name) {
  $script:n++
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $p = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($p); $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $p.Size)
  $f = '{0}\{1:d2}-{2}.png' -f $out, $script:n, $name; $p.Save($f, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $p.Dispose()
  Write-Host "--- picture $f"; Tree
}
$root = [System.Windows.Automation.AutomationElement]::RootElement
$true_ = [System.Windows.Automation.Condition]::TrueCondition
function Tree {
  foreach ($w in $root.FindAll('Children', $true_)) {
    try {
      $c = $w.Current; $proc = (Get-Process -Id $c.ProcessId -ErrorAction SilentlyContinue).ProcessName
      Write-Host "WINDOW [$($c.Name)] class=$($c.ClassName) process=$proc rect=$($c.BoundingRectangle)"
      if ($proc -in 'explorer') { continue }
      $i = 0
      foreach ($e in $w.FindAll('Descendants', $true_)) {
        $d = $e.Current; if (-not $d.Name -or $d.IsOffscreen) { continue }
        $t = $d.ControlType.ProgrammaticName -replace 'ControlType\.', ''
        if ($t -in 'Text', 'Button', 'Hyperlink', 'CheckBox', 'MenuItem', 'ListItem', 'Document', 'Window', 'Pane') { Write-Host "    $t [$($d.Name.Substring(0, [Math]::Min(120, $d.Name.Length)))] id=$($d.AutomationId)"; $i++ }
        if ($i -ge 90) { break }
      }
    } catch { Write-Host "    (window went away: $_)" }
  }
}
function Find($pattern, $types, $seconds, $process) {
  for ($end = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $end; Start-Sleep -Milliseconds 700) {
    foreach ($w in $root.FindAll('Children', $true_)) {
      try {
        $proc = (Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue).ProcessName
        if ($process -and $proc -notmatch $process) { continue }
        foreach ($e in $w.FindAll('Descendants', $true_)) {
          $d = $e.Current
          if ($d.Name -match $pattern -and ($d.ControlType.ProgrammaticName -replace 'ControlType\.', '') -in $types -and -not $d.IsOffscreen -and $d.BoundingRectangle.Width -gt 0) { return $e }
        }
      } catch {}
    }
  }
  Write-Host "NOT FOUND: $pattern"; return $null
}
function Click($e) { if ($e) { $r = $e.Current.BoundingRectangle; Write-Host "CLICK [$($e.Current.Name)] at $r"; [Mouse]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) } }

Write-Host "session: $((Get-Process -Id $PID).SessionId) user: $env:USERNAME os: $((Get-CimInstance Win32_OperatingSystem).Caption) $((Get-CimInstance Win32_OperatingSystem).Version)"
Get-Process explorer, smartscreen, msedge -ErrorAction SilentlyContinue | Format-Table Name, Id, SessionId | Out-String | Write-Host
foreach ($k in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer', 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System', 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy', 'HKLM:\SOFTWARE\Policies\Microsoft\Edge', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Attachments', 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Attachments') { Write-Host "== $k"; Get-ItemProperty $k -ErrorAction SilentlyContinue | Select-Object * -ExcludeProperty PS* | Format-List | Out-String | Write-Host }
Get-MpComputerStatus -ErrorAction SilentlyContinue | Select-Object AMRunningMode, AntivirusEnabled, RealTimeProtectionEnabled, SmartAppControlState | Format-List | Out-String | Write-Host
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { Write-Host "resolution: $_" }

# Test launches of Rolla stay off the live server.
foreach ($pair in @('ROLLA_CREDITS_URL', 'off'), @('ROLLA_CRASH_REPORTS_OFF', '1'), @('ROLLA_DISABLE_UPDATES', '1')) { [Environment]::SetEnvironmentVariable($pair[0], $pair[1], 'User'); Set-Item "env:$($pair[0])" $pair[1] }
# As on a home computer: SmartScreen warns, and Defender watches.
New-Item 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' -Force | Out-Null
Set-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' EnableSmartScreen 1 -Type DWord
Set-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' ShellSmartScreenLevel 'Warn'
Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer' SmartScreenEnabled 'Warn'
Set-MpPreference -DisableRealtimeMonitoring $false -DisableIOAVProtection $false -ErrorAction SilentlyContinue
if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer; Start-Sleep 5 }
Shot 'desktop'

$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
Start-Process $edge '--no-first-run --start-maximized --force-renderer-accessibility https://rolla.one/'
Start-Sleep 12; Shot 'website'
Click (Find '^Download for Windows' @('Hyperlink', 'Button', 'Text') 20 'msedge')
Start-Sleep 5; Shot 'edge-download-started'
for ($i = 0; $i -lt 40 -and -not (Get-ChildItem "$env:USERPROFILE\Downloads\Rolla-*.exe" -ErrorAction SilentlyContinue); $i++) { Start-Sleep 3 }
Get-ChildItem "$env:USERPROFILE\Downloads" | Out-String | Write-Host
Shot 'edge-download-finished'
$exe = Get-ChildItem "$env:USERPROFILE\Downloads\Rolla-*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($exe) { Get-Content "$($exe.FullName):Zone.Identifier" -ErrorAction SilentlyContinue | Write-Host }
Click (Find '^Open file' @('Hyperlink', 'Button', 'Text') 8 'msedge')
Start-Sleep 12; Shot 'after-open-file'
if ($exe -and -not (Get-Process | Where-Object { $_.ProcessName -match 'Rolla|smartscreen' })) {
  Write-Host 'Nothing opened from Edge: opening it as Explorer does.'
  (New-Object -ComObject Shell.Application).ShellExecute($exe.FullName); Start-Sleep 12; Shot 'after-shell-open'
}
$more = Find '^More info' @('Hyperlink', 'Button', 'Text') 8 $null
if ($more) { Click $more; Start-Sleep 3; Shot 'smartscreen-more-info'; Click (Find '^Run anyway' @('Button') 8 $null); Start-Sleep 8; Shot 'after-run-anyway' }
Click (Find '^I (&)?Agree' @('Button') 30 'Rolla')
Start-Sleep 6; Shot 'model-download'
for ($i = 0; $i -lt 100 -and -not (Get-Process Rolla -ErrorAction SilentlyContinue); $i++) { Start-Sleep 3 }
Shot 'installing-or-installed'; Start-Sleep 25; Shot 'rolla-open'
Click (Find '^Agree and continue' @('Button') 10 'Rolla'); Start-Sleep 6; Shot 'rolla-get-started'
Get-Content "$env:APPDATA\Rolla\logs\main.log" -Tail 40 -ErrorAction SilentlyContinue | Write-Host
exit 0
