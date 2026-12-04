# Read-only, local-only Windows diagnostics for DANI workstation reliability (#733).
# Windows PowerShell 5.1+; run in an ordinary PowerShell session.
# Does NOT install software, repair files, restart services, change configuration, or upload data.
# Output is written only if -OutputPath is explicitly provided.
[CmdletBinding()]
param(
  [string]$OutputPath,
  [int]$EventLookbackDays = 7
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($EventLookbackDays -lt 1 -or $EventLookbackDays -gt 30) { throw 'EventLookbackDays must be 1-30.' }
$warnings = New-Object System.Collections.Generic.List[string]
function TryRead([string]$name, [scriptblock]$action) {
  try { return (& $action) }
  catch { $warnings.Add(('{0}: {1}' -f $name, $_.Exception.Message)); return $null }
}
function ToGiB($bytes) {
  if ($null -eq $bytes) { return $null }
  return [math]::Round(([double]$bytes / 1GB), 2)
}
$os = TryRead 'OS' { Get-CimInstance Win32_OperatingSystem }
$cpu = TryRead 'CPU' { Get-CimInstance Win32_Processor | Select-Object -First 1 }
$memory = if ($os) {
  [ordered]@{
    total_gib = ToGiB ($os.TotalVisibleMemorySize * 1KB)
    free_gib = ToGiB ($os.FreePhysicalMemory * 1KB)
    used_pct = if ($os.TotalVisibleMemorySize -gt 0) {
      [math]::Round(100 * (1 - $os.FreePhysicalMemory / $os.TotalVisibleMemorySize), 1)
    } else { $null }
  }
} else { $null }
$disks = TryRead 'LogicalDisks' {
  @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' |
    ForEach-Object {
      [pscustomobject]@{
        drive = $_.DeviceID
        capacity_gib = ToGiB $_.Size
        free_gib = ToGiB $_.FreeSpace
        free_pct = if ($_.Size -gt 0) { [math]::Round(100 * $_.FreeSpace / $_.Size, 1) } else { $null }
      }
    })
}
# HealthStatus is vendor/provider supplied and NOT a full SMART assessment.
$physicalDisks = TryRead 'PhysicalDisks' {
  @(Get-PhysicalDisk -ErrorAction Stop |
    Select-Object FriendlyName, MediaType, HealthStatus, OperationalStatus, Size |
    ForEach-Object {
      [pscustomobject]@{
        media_type = [string]$_.MediaType
        health_status = [string]$_.HealthStatus
        operational_status = [string]$_.OperationalStatus
        size_gib = ToGiB $_.Size
      }
    })
}
$processes = TryRead 'Processes' {
  @(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 12 |
    ForEach-Object {
      [pscustomobject]@{
        process_name = $_.ProcessName
        working_set_mb = [math]::Round($_.WorkingSet64 / 1MB, 1)
        cumulative_cpu_seconds = $_.CPU
      }
    })
}
# These are point-in-time counters; a single sample cannot prove sustained load.
$counters = TryRead 'PerformanceCounters' {
  $sample = Get-Counter -Counter @(
    '\Processor(_Total)\% Processor Time',
    '\PhysicalDisk(_Total)\Avg. Disk sec/Transfer',
    '\PhysicalDisk(_Total)\% Disk Time'
  ) -SampleInterval 1 -MaxSamples 2 -ErrorAction Stop
  @($sample.CounterSamples | Group-Object Path | ForEach-Object {
    $last = $_.Group | Select-Object -Last 1
    [pscustomobject]@{
      counter = ($_.Name -replace '^.*?\\','')
      value = [math]::Round([double]$last.CookedValue, 3)
    }
  })
}
# Only small, redacted summary fields; no event-message contents or personal paths.
$events = TryRead 'SystemEvents' {
  @(Get-WinEvent -FilterHashtable @{
    LogName='System'; StartTime=(Get-Date).AddDays(-$EventLookbackDays); Level=@(1,2)
  } -MaxEvents 100 -ErrorAction Stop |
    ForEach-Object {
      [pscustomobject]@{
        observed_at = $_.TimeCreated.ToString('o')
        provider = $_.ProviderName
        event_id = $_.Id
        level = $_.LevelDisplayName
      }
    })
}
$report = [ordered]@{
  schema_version = '1.0'
  captured_at = (Get-Date).ToUniversalTime().ToString('o')
  collection_scope = 'read_only_local'
  diagnosis = 'NOT_DETERMINED'
  os_caption = if ($os) { $os.Caption } else { $null }
  os_version = if ($os) { $os.Version } else { $null }
  last_boot_utc = if ($os -and $os.LastBootUpTime) { $os.LastBootUpTime.ToUniversalTime().ToString('o') } else { $null }
  cpu_name = if ($cpu) { $cpu.Name } else { $null }
  logical_processors = if ($cpu) { $cpu.NumberOfLogicalProcessors } else { $null }
  memory = $memory
  volumes = $disks
  storage_health_indicators = $physicalDisks
  process_memory_top = $processes
  point_in_time_counters = $counters
  recent_critical_error_event_metadata = $events
  collection_warnings = @($warnings.ToArray())
  notes = @(
    'Storage health Healthy does not rule out failing SSD/HDD.',
    'Single performance sample does not establish a sustained trend.',
    'Do not attempt repair or stress testing until data-loss risk is assessed.'
  )
}
$json = ConvertTo-Json -InputObject $report -Depth 8
if ($OutputPath) {
  $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
  $directory = Split-Path -Parent $resolved
  if (-not (Test-Path -LiteralPath $directory -PathType Container)) {
    throw 'Output parent directory does not exist; create it separately if authorized.'
  }
  if (Test-Path -LiteralPath $resolved) { throw 'Output file exists; refusing overwrite.' }
  [System.IO.File]::WriteAllText($resolved, $json, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output ('Saved local diagnostic snapshot to: {0}' -f $resolved)
} else {
  Write-Output $json
}
