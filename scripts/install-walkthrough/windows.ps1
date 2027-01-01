# Installs the published Rolla on Windows the way a visitor does: opens the website in Edge, presses
# Download, and presses its way through every window with a real mouse until Rolla shows its first
# page. Each screen that needs something from the person is a step, with a picture that outlines
# what is pressed. Meant for a throwaway computer: it changes security settings and installs Rolla.
#
#   powershell -File scripts/install-walkthrough/windows.ps1 -Out walkthrough
#   powershell -File scripts/install-walkthrough/windows.ps1 -Out walkthrough -Installer dist\Rolla-setup.exe
#
# The second way tests an installer that isn't public yet: marked as downloaded, as a browser would,
# and opened from the Downloads folder.
#
#   powershell -File scripts/install-walkthrough/windows.ps1 -Out walkthrough -Store
#
# The third way takes the website's main button on Windows, to the Microsoft Store, instead of the
# installer from its list of downloads. Only Windows 11 has the Store: Windows Server doesn't.
#
# Writes the pictures, walkthrough.json (the steps, for scripts/install-walkthrough/report.mjs) and
# windows.txt (every window and button it could see at each step). It only reports what it saw: the
# report decides whether that is what people should see.
param([string]$Out = 'walkthrough', [string]$Website = 'https://rolla.one/', [string]$Installer = '', [switch]$Store)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Windows.Forms, System.Drawing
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
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr extra);
  // Whether a window holds a control of this kind, without asking the window's program.
  public static bool Holds(int parent, string kind) {
    var found = false;
    EnumChildWindows((IntPtr)parent, (child, extra) => {
      var type = new StringBuilder(200); GetClassNameW(child, type, 200);
      if (IsWindowVisible(child) && type.ToString() == kind) found = true;
      return !found;
    }, IntPtr.Zero);
    return found;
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
# GitHub keeps its machines from Windows Update, which Microsoft's small Store installer needs: without it
# that says "Something went wrong" and sends people to the Store app.
$updates = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate'
Remove-ItemProperty $updates DoNotConnectToWindowsUpdateInternetLocations -ErrorAction SilentlyContinue
# A new account's privacy questions cover the whole screen on Windows 11.
$oobe = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE'
New-Item $oobe -Force | Out-Null
Set-ItemProperty $oobe DisablePrivacyExperience 1 -Type DWord
# GitHub's Windows 11 keeps opening a window to set up Linux, which takes the keyboard and closes
# Edge's menus. Started now, it runs a program that does nothing.
$linux = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\wsl.exe'
New-Item $linux -Force | Out-Null
Set-ItemProperty $linux Debugger "$env:SystemRoot\System32\systray.exe"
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
  $downloading = [bool](Get-Process curl -ErrorAction SilentlyContinue)
  foreach ($window in [Screen]::Windows()) {
    $process = (Get-Process -Id $window.Process -ErrorAction SilentlyContinue).ProcessName
    # Windows Terminal shows curl's window, and is called "Terminal" until it has read curl's name.
    if ($downloading -and $process -eq 'WindowsTerminal') { $window.Name = 'curl.exe' }
    [pscustomobject]@{ handle = $window.Handle; name = $window.Name; class = $window.Class; process = $process; hung = $window.Hung }
  }
}
$before = @(Get-Windows | ForEach-Object { $_.handle })
$started = Get-Date; $done = @()

# Every named thing on screen in the windows that opened since the start. windows.txt also gets a
# line each time those windows change, whether or not it is a step.
$script:lastWindows = ''
# How long Windows said, in all, that one of Rolla's windows had stopped answering.
$script:frozen = 0; $script:frozenSince = $null
function Get-View {
  # Once the licence is agreed to, only Rolla itself is asked what it shows: the installer doesn't
  # answer while the speech model downloads, and asking it would wait for that.
  $installing = $done -contains 'licence'
  $windows = @(Get-Windows | Where-Object { $before -notcontains $_.handle })
  $names = ($windows | ForEach-Object { "$($_.name) ($($_.process))" }) -join ' | '
  if ($names -ne $script:lastWindows) { $script:lastWindows = $names; "[$([int]((Get-Date) - $started).TotalSeconds)s] $names" | Add-Content "$Out\windows.txt" }
  $frozenNow = [bool]($windows | Where-Object { $_.process -eq 'dwm' -and $_.name -match '^Rolla' })
  if ($frozenNow -and -not $script:frozenSince) { $script:frozenSince = Get-Date }
  if (-not $frozenNow -and $script:frozenSince) { $script:frozen += ((Get-Date) - $script:frozenSince).TotalSeconds; $script:frozenSince = $null }
  foreach ($window in $windows) {
    [pscustomobject]@{ window = $window; process = $window.process; type = 'Window'; name = $window.name; rect = $null }
    if ($window.process -match '^Rolla-' -and [Screen]::Holds($window.handle, 'msctls_progress32')) { [pscustomobject]@{ window = $window; process = $window.process; type = 'ProgressBar'; name = 'progress'; rect = $null } }
    if ($window.hung -or ($installing -and $window.process -ne 'Rolla') -or $window.class -eq 'ConsoleWindowClass') { continue }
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
function Add-Step($id, $title, $view, $target, $window) {
  $file = '{0:d2}-{1}.jpg' -f ($steps.Count + 1), $id
  $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $picture = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  $graphics = [System.Drawing.Graphics]::FromImage($picture)
  $graphics.CopyFromScreen($area.Left, $area.Top, 0, 0, $picture.Size)
  if ($target) { $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 4; $r = $target.rect; $graphics.DrawRectangle($pen, [int]$r.X - 5, [int]$r.Y - 5, [int]$r.Width + 10, [int]$r.Height + 10) }
  $picture.Save("$Out\$file", [System.Drawing.Imaging.ImageFormat]::Jpeg); $graphics.Dispose(); $picture.Dispose()
  $step = [ordered]@{ id = $id; title = $title; picture = $file; seconds = [int]((Get-Date) - $started).TotalSeconds; clicked = @(); window = $window }
  $steps.Add($step) | Out-Null
  "`n===== $file $title" | Add-Content "$Out\windows.txt"
  $view | ForEach-Object { if ($_.type -eq 'Window') { "WINDOW [$($_.name)] $($_.process) $($_.window.class)" } else { "  $($_.type) [$($_.name)]" } } | Add-Content "$Out\windows.txt"
  Write-Host "[$($step.seconds)s] $title"
  return $step
}
function Press($step, $target) {
  Write-Host "      pressing `"$($target.name)`""
  # Only part of it may be in the window, as with a card at the foot of a page: press that part.
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $seen = [System.Windows.Rect]::Intersect($target.rect, (New-Object System.Windows.Rect $area.X, $area.Y, $area.Width, $area.Height))
  if ($seen.IsEmpty) { $seen = $target.rect }
  [Screen]::Click([int]($seen.X + $seen.Width / 2), [int]($seen.Y + $seen.Height / 2))
  if ($step.clicked -notcontains $target.name) { $step.clicked += $target.name }
}

# ---------- The screens it knows, the later ones first ----------

$storeApp = '^(ApplicationFrameHost|WinStore\.App)$'
# press: what to click. Without it the screen only needs waiting for. stays: it doesn't close when
# pressed. brief: it may be gone in a second or two, so its picture is taken at once.
$screens = @(
  @{ id = 'ready'; title = 'Rolla is open on Get started'; process = '^Rolla$'; see = '^Add an instructional'; last = $true }
  @{ id = 'sharing'; title = 'Rolla asks whether to share usage'; process = '^Rolla$'; see = '^Help improve Rolla'; press = "^Don.t share$" }
  @{ id = 'notice'; title = "Rolla's own notice"; process = '^Rolla$'; see = '^Agree and continue$'; press = '^Agree and continue$' }
  @{ id = 'model'; title = 'A black window downloads the speech model'; process = '.'; seeWindow = 'curl'; brief = $true }
  @{ id = 'licence'; title = "The installer's licence"; process = '^Rolla-.*setup'; see = '^I &?Agree$'; press = '^I &?Agree$' }
  # Windows puts a pale copy of its own ("dwm") over a window that has stopped answering.
  @{ id = 'frozen'; title = 'The installer stops answering'; process = '.'; seeWindow = '^Rolla Setup\s+dwm$'; brief = $true }
  @{ id = 'installing'; title = 'Rolla installs'; process = '^Rolla-.*setup'; seeType = 'ProgressBar'; brief = $true }
  @{ id = 'smartscreen-run'; title = 'SmartScreen, after More info'; process = '.'; see = '^Run anyway$'; press = '^Run anyway$' }
  @{ id = 'smartscreen'; title = 'SmartScreen: Windows protected your PC'; process = '.'; see = 'protected your PC'; press = '^More info' }
  @{ id = 'open-file'; title = 'Edge has downloaded Rolla'; process = '^msedge$'; see = '^Open file'; press = '^Open file'; stays = $true }
  @{ id = 'edge-keep-anyway'; title = 'The menu beside Delete that holds Keep anyway'; process = '^msedge$'; see = '^Keep anyway'; press = '^Keep anyway' }
  @{ id = 'edge-trust'; title = 'Edge asks whether to trust Rolla, and offers to delete it'; process = '^msedge$'; see = '^Make sure you trust .* before you open it$'; press = '^(Open menu|Show more)$' }
  @{ id = 'edge-menu'; title = "The menu that holds Edge's Keep"; process = '^msedge$'; see = '^Keep$'; press = '^Keep$' }
  @{ id = 'edge-blocked'; title = "Edge holds the download back: it isn't commonly downloaded"; process = '^msedge$'; see = 'commonly downloaded'; hover = $true; press = '^More actions' }
)
$screens += if ($Store) {
  @{ id = 'store-open'; title = 'The Store has installed Rolla'; process = $storeApp; see = '^Open\.?$'; press = '^Open\.?$'; stays = $true }
  @{ id = 'store-get'; title = 'Rolla in the Store app'; process = $storeApp; see = '^Get\.?$'; press = '^Get\.?$' }
  # Microsoft's small installer installs Rolla. When it can't, it hands over to the Store app, which
  # expected.json doesn't list: it takes more presses.
  @{ id = 'store-installer'; title = "Microsoft's installer installs Rolla and opens it"; process = '^Rolla Installer$'; seeWindow = 'Rolla Installer$'; brief = $true }
  @{ id = 'store-page'; title = "Rolla's page in the Microsoft Store"; process = '^msedge$'; see = '^Install Rolla$'; press = '^Install Rolla$'; stays = $true }
  @{ id = 'website'; title = 'The website'; process = '^msedge$'; see = '^Get it from Microsoft Store$'; press = '^Get it from Microsoft Store$'; stays = $true }
} else {
  @{ id = 'downloads'; title = "The website's list of downloads"; process = '^msedge$'; see = '^Windows ?Installer'; press = '^Windows ?Installer'; stays = $true }
  @{ id = 'website'; title = 'The website'; process = '^msedge$'; see = '^Get it from Microsoft Store$'; press = '^Download$'; stays = $true }
}
$pressable = '^(Button|Hyperlink|MenuItem|Text|ListItem|SplitButton|Pane)$'
$ours = '^(msedge|smartscreen|curl|explorer|Rolla|Rolla-.*)$'
if ($Store) { $ours = '^(msedge|smartscreen|explorer|Rolla|Rolla Installer|ApplicationFrameHost|WinStore\.App)$' }

# A window from a program that has no part in this: something new between the person and Rolla.
function Find-Stranger($view) {
  $view | Where-Object { $_.type -eq 'Window' -and $_.process -notmatch $ours -and "$($_.name) $($_.process)" -notmatch 'curl|^Rolla Setup\s+dwm$' -and $noticed -notcontains $_.window.handle } | Select-Object -First 1
}
function Test-Screen($screen, $view) {
  if ($screen.seeWindow) { return [bool]($view | Where-Object { $_.type -eq 'Window' -and "$($_.name) $($_.process)" -match $screen.seeWindow }) }
  if ($screen.seeType) { return [bool]($view | Where-Object { $_.process -match $screen.process -and $_.type -eq $screen.seeType }) }
  return [bool](Find $view $screen.process $screen.see)
}

# Some buttons only show while the mouse is over their row.
function Show-Buttons($screen, $view) {
  if (-not $screen.hover) { return $view }
  $row = Find $view $screen.process $screen.see
  if (-not $row) { return $view }
  [Screen]::Hover([int]($row.rect.X + $row.rect.Width / 2), [int]($row.rect.Y + $row.rect.Height / 2)); Start-Sleep -Milliseconds 700
  return @(Get-View)
}

# ---------- Installing ----------

if ($Installer) {
  $file = Join-Path "$env:USERPROFILE\Downloads" (Split-Path $Installer -Leaf)
  Copy-Item $Installer $file
  Set-Content -LiteralPath $file -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3"
  Start-Process explorer.exe "`"$file`""
} else {
  # The website counts clicks on Download, but not from a browser that calls itself a bot.
  $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
  $agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$((Get-Item $edge).VersionInfo.FileMajorPart).0.0.0 Safari/537.36 RollaInstallTestBot"
  Start-Process $edge "--no-first-run --start-maximized --force-renderer-accessibility --user-agent=`"$agent`" $Website"
}

$noticed = @(); $stopped = $null; $lastNews = Get-Date; $looks = 0; $pressed = $null
while ($true) {
  Start-Sleep -Milliseconds $(if ($done -contains 'licence') { 200 } else { 600 })
  $view = @(Get-View)
  $screen = $screens | Where-Object { $done -notcontains $_.id -and (Test-Screen $_ $view) } | Select-Object -First 1
  if (Find-Stranger $view) {
    # Gone again half a second later, it stopped nobody (windows.txt has it).
    Start-Sleep -Milliseconds 500
    $view = @(Get-View)
    $stranger = Find-Stranger $view
    if (-not $stranger) { continue }
    $noticed += $stranger.window.handle; $lastNews = Get-Date
    Add-Step 'unknown' 'A window nobody expected' $view $null "$($stranger.name) ($($stranger.process))" | Out-Null
    continue
  }
  if (-not $screen) {
    # Something took the keyboard and closed what the last press opened: press again, as a person would.
    if ($pressed -and ((Get-Date) - $pressed.at).TotalSeconds -gt 8 -and $pressed.times -lt 4 -and (Test-Screen $pressed.screen $view)) {
      $again = Find (Show-Buttons $pressed.screen $view) $pressed.screen.process $pressed.screen.press $pressable
      if ($again) { Press $pressed.step $again }
      $pressed.at = Get-Date; $pressed.times++
      continue
    }
    # The speech model is a long download, and unpacking Rolla is slow on an Arm computer; nothing
    # else should keep the person waiting this long.
    if (Get-Process curl -ErrorAction SilentlyContinue) { $lastNews = Get-Date }
    # The Store has shown its progress since Get, on a download as large as the installer.
    $patience = if ($done -match '^store-(get|installer)$') { 1200 } elseif ($done -contains 'licence') { 180 } else { 90 }
    if (((Get-Date) - $lastNews).TotalSeconds -gt $patience -or ((Get-Date) - $started).TotalSeconds -gt $(if ($Store) { 1500 } else { 720 })) {
      $stopped = "nothing it recognised appeared for $([int]((Get-Date) - $lastNews).TotalSeconds) seconds after `"$(if ($steps.Count) { $steps[$steps.Count - 1].title } else { if ($Installer) { 'opening the installer' } else { 'opening the website' } })`"."
      Add-Step 'stuck' 'Where it got stuck' $view $null $null | Out-Null
      break
    }
    continue
  }
  if ($screen.brief) {
    Start-Sleep -Milliseconds 400
    Add-Step $screen.id $screen.title $view $null $null | Out-Null
    $done += $screen.id; $lastNews = Get-Date
    continue
  }
  # Let it finish drawing, as a person would.
  Start-Sleep -Milliseconds 1300
  if ($screen.id -match '^(website|store-get)$') { Start-Sleep 4; Close-StartMenu }
  $view = @(Show-Buttons $screen @(Get-View)); $lastNews = Get-Date
  $target = if ($screen.press) { Find $view $screen.process $screen.press $pressable }
  # Still being drawn, or gone again: look once more.
  if ((-not (Test-Screen $screen $view) -or ($screen.press -and -not $target)) -and $looks -lt 6) { $looks++; continue }
  $looks = 0
  $step = Add-Step $screen.id $screen.title $view $target $null
  $done += $screen.id
  if ($screen.last) { break }
  if (-not $screen.press) { continue }
  if (-not $target) { $stopped = "`"$($screen.title)`" had nothing named like `"$($screen.press.Trim('^', '$'))`" to press."; break }
  Press $step $target
  $pressed = if ($screen.stays) { $null } else { @{ screen = $screen; step = $step; at = Get-Date; times = 1 } }
}

$exe = "$env:LOCALAPPDATA\Programs\rolla\Rolla.exe"
$version = $null
if ($Store) { $version = (Get-AppxPackage -Name 'Arevo.Rolla').Version } elseif (Test-Path $exe) { $version = (Get-Item $exe).VersionInfo.ProductVersion }
if (-not $version -and -not $stopped) { $stopped = 'Rolla is not installed.' }
[ordered]@{ system = $os.Caption -replace '^Microsoft ', ''; build = $os.Version; from = $(if ($Store) { 'store' } elseif ($Installer) { 'installer' } else { 'website' }); version = $version; frozenSeconds = [int]$script:frozen; stopped = $stopped; seen = $steps } | ConvertTo-Json -Depth 6 | Set-Content "$Out\walkthrough.json" -Encoding utf8
Write-Host $(if ($stopped) { "Stopped: $stopped" } else { "Installed Rolla $version in $($steps.Count) screens." })
Get-Process Rolla, msedge -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
exit 0
