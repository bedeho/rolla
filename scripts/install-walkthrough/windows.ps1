# Installs the published Rolla on Windows the way a visitor does: opens the website in Edge, presses
# Download, and presses its way through every window with a real mouse until Rolla shows its first
# page. Each screen that needs something from the person is a step, with a picture that outlines
# what is pressed. Meant for a throwaway computer: it changes security settings and installs Rolla.
#
#   powershell -File scripts/install-walkthrough/windows.ps1 -Out walkthrough
#
# Writes the pictures, walkthrough.json (the steps, for scripts/install-walkthrough/report.mjs) and
# windows.txt (every window and button it could see at each step). It only reports what it saw: the
# report decides whether that is what people should see.
param([string]$Out = 'walkthrough', [string]$Website = 'https://rolla.one/')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class Screen {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct Mode {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; public short SpecVersion, DriverVersion, Size, DriverExtra; public int Fields, X, Y, Orientation, FixedOutput;
    public short Color, Duplex, YResolution, TTOption, Collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form; public short LogPixels; public int BitsPerPel, Width, Height, Flags, Frequency, A, B, C, D, E, F, G, H; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int mode, ref Mode m);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsW(ref Mode m, int flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  public static int FrontProcess() { uint id; GetWindowThreadProcessId(GetForegroundWindow(), out id); return (int)id; }
  public class Window { public int Handle, Process, Width, Height; public string Name, Class; public bool Hung; }
  struct Edges { public int Left, Top, Right, Bottom; }
  delegate bool Each(IntPtr window, IntPtr extra);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr extra);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Edges edges);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder text, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  // The windows on screen, front first. Never waits for a program that has stopped answering.
  public static List<Window> Windows() {
    var all = new List<Window>();
    EnumWindows((window, extra) => {
      Edges edges; int cloaked; uint process;
      if (!IsWindowVisible(window) || IsIconic(window) || !GetWindowRect(window, out edges)) return true;
      if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      if (edges.Right - edges.Left < 40 || edges.Bottom - edges.Top < 20) return true;
      GetWindowThreadProcessId(window, out process);
      var name = new StringBuilder(300); GetWindowTextW(window, name, 300);
      var type = new StringBuilder(200); GetClassNameW(window, type, 200);
      all.Add(new Window { Handle = (int)window, Process = (int)process, Name = name.ToString(), Class = type.ToString(), Width = edges.Right - edges.Left, Height = edges.Bottom - edges.Top, Hung = IsHungAppWindow(window) });
      return true;
    }, IntPtr.Zero);
    return all;
  }
  public static int Resize(int width, int height) { var m = new Mode(); m.Size = (short)Marshal.SizeOf(typeof(Mode)); if (!EnumDisplaySettingsW(null, -1, ref m)) return -99; m.Width = width; m.Height = height; m.Fields = 0x180000; return ChangeDisplaySettingsW(ref m, 0); }
  public static void Hover(int x, int y) { SetCursorPos(x - 6, y - 3); Thread.Sleep(120); SetCursorPos(x, y); mouse_event(1, 1, 0, 0, UIntPtr.Zero); Thread.Sleep(250); }
  public static void Click(int x, int y) { Hover(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(80); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
}
"@
[Screen]::SetProcessDPIAware() | Out-Null
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
$os = Get-CimInstance Win32_OperatingSystem

# ---------- The computer, set up like one at home ----------

# Copies of Rolla launched here must not reach the live server: an address nothing answers on, not
# "off", so Rolla still shows the screens that depend on having a server.
foreach ($pair in @('ROLLA_CREDITS_URL', 'http://127.0.0.1:9'), @('ROLLA_CRASH_REPORTS_OFF', '1'), @('ROLLA_DISABLE_UPDATES', '1')) {
  [Environment]::SetEnvironmentVariable($pair[0], $pair[1], 'User'); Set-Item "env:$($pair[0])" $pair[1]
}
# GitHub's machines have these turned down; at home SmartScreen warns and Defender scans downloads.
$policy = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System'
New-Item $policy -Force | Out-Null
Set-ItemProperty $policy EnableSmartScreen 1 -Type DWord
Set-ItemProperty $policy ShellSmartScreenLevel 'Warn'
Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer' SmartScreenEnabled 'Warn'
Set-MpPreference -DisableRealtimeMonitoring $false -DisableIOAVProtection $false -MAPSReporting Advanced -ErrorAction SilentlyContinue
# A new account's privacy questions cover the whole screen on Windows 11.
$oobe = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'
New-Item $oobe -Force | Out-Null
Set-ItemProperty $oobe DisablePrivacyExperience 1 -Type DWord
Get-Process WWAHost, UserOOBEBroker, WebExperienceHost, SystemPropertiesPerformance, wsl -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep 4
if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer; Start-Sleep 4 }
Write-Host "Screen size change: $([Screen]::Resize(1920, 1080))"
(New-Object -ComObject Shell.Application).MinimizeAll()
Start-Sleep 2

# ---------- Seeing ----------

$automation = [System.Windows.Automation.AutomationElement]
$everything = [System.Windows.Automation.Condition]::TrueCondition
$cache = New-Object System.Windows.Automation.CacheRequest
foreach ($property in $automation::NameProperty, $automation::ControlTypeProperty, $automation::BoundingRectangleProperty, $automation::IsOffscreenProperty) { $cache.Add($property) }

function Get-Windows {
  foreach ($window in [Screen]::Windows()) {
    $process = (Get-Process -Id $window.Process -ErrorAction SilentlyContinue).ProcessName
    [pscustomobject]@{ handle = $window.Handle; name = $window.Name; class = $window.Class; process = $process; hung = $window.Hung }
  }
}
$before = @(Get-Windows | ForEach-Object { $_.handle })

# Every named thing on screen in the windows that opened since the start.
function Get-View {
  # The installer doesn't answer while the speech model downloads, and asking it would wait for that.
  $busy = [bool](Get-Process curl -ErrorAction SilentlyContinue)
  foreach ($window in Get-Windows) {
    if ($before -contains $window.handle) { continue }
    [pscustomobject]@{ window = $window; process = $window.process; type = 'Window'; name = $window.name; rect = $null }
    if ($window.hung -or ($busy -and $window.process -match '^Rolla-') -or $window.class -eq 'ConsoleWindowClass') { continue }
    try {
      $element = $automation::FromHandle([IntPtr]$window.handle)
      $scope = $cache.Activate()
      try { $found = $element.FindAll('Descendants', $everything) } finally { $scope.Dispose() }
      foreach ($element in $found) {
        $is = $element.Cached
        if (-not $is.Name -or $is.IsOffscreen -or $is.BoundingRectangle.IsEmpty) { continue }
        [pscustomobject]@{ window = $window; process = $window.process; type = $is.ControlType.ProgrammaticName -replace '^ControlType\.', ''; name = ($is.Name -replace '\s+', ' ').Trim(); rect = $is.BoundingRectangle }
      }
    } catch { }
  }
}
# The first match, a button before a mention of the button in a sentence.
function Find($view, $process, $name, $type = '.') {
  $view | Where-Object { $_.process -match $process -and $_.name -match $name -and $_.type -match $type -and $_.type -ne 'Window' } | Sort-Object { if ($_.type -eq 'Button') { 0 } else { 1 } } | Select-Object -First 1
}

# Windows opens the Start menu by itself for a new account, over whatever is there.
function Close-StartMenu {
  $front = (Get-Process -Id ([Screen]::FrontProcess()) -ErrorAction SilentlyContinue).ProcessName
  if ($front -match '^(StartMenuExperienceHost|SearchHost|ShellExperienceHost)$') { Write-Host "      closing $front"; [System.Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep -Milliseconds 800 }
}

# ---------- Recording ----------

$steps = New-Object System.Collections.ArrayList
$started = Get-Date
function Add-Step($id, $title, $view, $target, $window) {
  $file = '{0:d2}-{1}.png' -f ($steps.Count + 1), $id
  $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $picture = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $graphics = [System.Drawing.Graphics]::FromImage($picture)
  $graphics.CopyFromScreen($area.Left, $area.Top, 0, 0, $picture.Size)
  if ($target) { $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 4; $r = $target.rect; $graphics.DrawRectangle($pen, [int]$r.X - 5, [int]$r.Y - 5, [int]$r.Width + 10, [int]$r.Height + 10) }
  $picture.Save("$Out\$file", [System.Drawing.Imaging.ImageFormat]::Png); $graphics.Dispose(); $picture.Dispose()
  $step = [ordered]@{ id = $id; title = $title; picture = $file; seconds = [int]((Get-Date) - $started).TotalSeconds; clicked = @(); window = $window }
  $steps.Add($step) | Out-Null
  "`n===== $file $title" | Add-Content "$Out\windows.txt"
  $view | ForEach-Object { if ($_.type -eq 'Window') { "WINDOW [$($_.name)] $($_.process) $($_.window.class)" } else { "  $($_.type) [$($_.name)]" } } | Add-Content "$Out\windows.txt"
  Write-Host "[$($step.seconds)s] $title"
  return $step
}
function Press($step, $target) {
  Write-Host "      pressing `"$($target.name)`""
  [Screen]::Click([int]($target.rect.X + $target.rect.Width / 2), [int]($target.rect.Y + $target.rect.Height / 2))
  $step.clicked += $target.name
}

# ---------- The screens it knows, the later ones first ----------

# press: what to click. Without it the screen only needs waiting for. stays: it doesn't close when pressed.
$screens = @(
  @{ id = 'ready'; title = 'Rolla is open on Get started'; process = '^Rolla$'; see = '^Add an instructional'; last = $true }
  @{ id = 'sharing'; title = 'Rolla asks whether to share usage'; process = '^Rolla$'; see = '^Help improve Rolla'; press = "^Don.t share$" }
  @{ id = 'notice'; title = "Rolla's own notice"; process = '^Rolla$'; see = '^Agree and continue$'; press = '^Agree and continue$' }
  @{ id = 'model'; title = 'The speech model downloads'; process = '.'; seeWindow = 'curl' }
  @{ id = 'licence'; title = "The installer's licence"; process = '^Rolla-.*setup'; see = '^I &?Agree$'; press = '^I &?Agree$' }
  @{ id = 'installing'; title = 'Rolla installs'; process = '^Rolla-.*setup'; seeType = 'ProgressBar' }
  @{ id = 'smartscreen-run'; title = 'SmartScreen, after More info'; process = '.'; see = '^Run anyway$'; press = '^Run anyway$' }
  @{ id = 'smartscreen'; title = 'SmartScreen: Windows protected your PC'; process = '.'; see = 'protected your PC'; press = '^More info' }
  @{ id = 'open-file'; title = 'Edge has downloaded Rolla'; process = '^msedge$'; see = '^Open file'; press = '^Open file'; stays = $true }
  @{ id = 'edge-keep-anyway'; title = 'The menu beside Delete that holds Keep anyway'; process = '^msedge$'; see = '^Keep anyway'; press = '^Keep anyway' }
  @{ id = 'edge-trust'; title = 'Edge asks whether to trust Rolla, and offers to delete it'; process = '^msedge$'; see = '^Make sure you trust .* before you open it$'; press = '^(Open menu|Show more)$' }
  @{ id = 'edge-menu'; title = "The menu that holds Edge's Keep"; process = '^msedge$'; see = '^Keep$'; press = '^Keep$' }
  @{ id = 'edge-blocked'; title = "Edge holds the download back: it isn't commonly downloaded"; process = '^msedge$'; see = 'commonly downloaded'; hover = $true; press = '^More actions' }
  @{ id = 'website'; title = 'The website'; process = '^msedge$'; see = '^Download for Windows$'; press = '^Download for Windows$'; stays = $true }
)
$ours = '^(msedge|smartscreen|curl|explorer|Rolla|Rolla-.*)$'

function Test-Screen($screen, $view) {
  if ($screen.seeWindow) { return [bool]($view | Where-Object { $_.type -eq 'Window' -and "$($_.name) $($_.process)" -match $screen.seeWindow }) }
  if ($screen.seeType) { return [bool]($view | Where-Object { $_.process -match $screen.process -and $_.type -eq $screen.seeType }) }
  return [bool](Find $view $screen.process $screen.see)
}

# ---------- Installing ----------

# The website counts clicks on Download, but not from a browser that calls itself a bot.
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$((Get-Item $edge).VersionInfo.FileMajorPart).0.0.0 Safari/537.36 RollaInstallTestBot"
Start-Process $edge "--no-first-run --start-maximized --force-renderer-accessibility --user-agent=`"$agent`" $Website"

$done = @(); $noticed = @(); $stopped = $null; $lastNews = Get-Date; $looks = 0
while ($true) {
  Start-Sleep -Milliseconds 600
  # GitHub's Windows 11 offers to set up Linux, in a window over everything.
  Get-Process wsl -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  $view = @(Get-View)
  $screen = $screens | Where-Object { $done -notcontains $_.id -and (Test-Screen $_ $view) } | Select-Object -First 1
  # A window from a program that has no part in this: something new between the person and Rolla.
  $stranger = $view | Where-Object { $_.type -eq 'Window' -and $_.process -notmatch $ours -and $_.name -notmatch 'curl' -and $noticed -notcontains $_.window.handle } | Select-Object -First 1
  if ($stranger) {
    $noticed += $stranger.window.handle; $lastNews = Get-Date
    Add-Step 'unknown' 'A window nobody expected' $view $null "$($stranger.name) ($($stranger.process))" | Out-Null
    continue
  }
  if (-not $screen) {
    # The speech model is a long download; nothing else should keep the person waiting this long.
    $patience = if (Get-Process curl -ErrorAction SilentlyContinue) { 480 } else { 90 }
    if (((Get-Date) - $lastNews).TotalSeconds -gt $patience -or ((Get-Date) - $started).TotalSeconds -gt 720) {
      $stopped = "nothing it recognised appeared for $([int]((Get-Date) - $lastNews).TotalSeconds) seconds after `"$(if ($steps.Count) { $steps[$steps.Count - 1].title } else { 'opening the website' })`"."
      Add-Step 'stuck' 'Where it got stuck' $view $null $null | Out-Null
      break
    }
    continue
  }
  # Let it finish drawing, as a person would.
  Start-Sleep -Milliseconds 1300
  if ($screen.id -eq 'website') { Start-Sleep 4; Close-StartMenu }
  $view = @(Get-View); $lastNews = Get-Date
  if ($screen.hover) {
    $row = Find $view $screen.process $screen.see
    if ($row) { [Screen]::Hover([int]($row.rect.X + $row.rect.Width / 2), [int]($row.rect.Y + $row.rect.Height / 2)); Start-Sleep -Milliseconds 700; $view = @(Get-View) }
  }
  $target = if ($screen.press) { Find $view $screen.process $screen.press '^(Button|Hyperlink|MenuItem|Text|ListItem|SplitButton|Pane)$' }
  # Still being drawn, or gone again: look once more.
  if ((-not (Test-Screen $screen $view) -or ($screen.press -and -not $target)) -and $looks -lt 6) { $looks++; continue }
  $looks = 0
  $step = Add-Step $screen.id $screen.title $view $target $null
  $done += $screen.id
  if ($screen.last) { break }
  if (-not $screen.press) { continue }
  if (-not $target) { $stopped = "`"$($screen.title)`" had nothing named like `"$($screen.press.Trim('^', '$'))`" to press."; break }
  Press $step $target
  if ($screen.stays) { continue }
  # Pressed again only if nothing came of it: a menu that opened would close.
  for ($try = 1; $try -le 12; $try++) {
    Start-Sleep -Milliseconds 700
    $after = @(Get-View)
    if (-not (Test-Screen $screen $after)) { break }
    if ($screens | Where-Object { $done -notcontains $_.id -and (Test-Screen $_ $after) }) { break }
    if ($try -eq 6) { $again = Find @(Get-View) $screen.process $screen.press; if ($again) { Press $step $again } }
    if ($try -eq 12) { Write-Host "      it is still there" }
  }
}

$exe = "$env:LOCALAPPDATA\Programs\rolla\Rolla.exe"
$version = $null
if (Test-Path $exe) { $version = (Get-Item $exe).VersionInfo.ProductVersion }
if (-not $version -and -not $stopped) { $stopped = 'Rolla is not installed.' }
[ordered]@{ system = $os.Caption -replace '^Microsoft ', ''; build = $os.Version; version = $version; stopped = $stopped; seen = $steps } | ConvertTo-Json -Depth 6 | Set-Content "$Out\walkthrough.json" -Encoding utf8
Write-Host $(if ($stopped) { "Stopped: $stopped" } else { "Installed Rolla $version in $($steps.Count) screens." })
Get-Process Rolla, msedge -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
exit 0
