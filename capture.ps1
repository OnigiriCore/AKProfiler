# SPDX-License-Identifier: Apache-2.0
param(
    [Parameter(Mandatory)][string]$Port,
    [Parameter(Mandatory)][string]$OutputPath,
    [ValidateRange(1,3600)][int]$Seconds = 30
)
$ErrorActionPreference = 'Stop'
$OutputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
$serial = [System.IO.Ports.SerialPort]::new($Port,115200)
$serial.ReadTimeout = 200
$serial.DtrEnable = $true
$stream = [IO.File]::Open($OutputPath,[IO.FileMode]::CreateNew)
try {
    $serial.Open()
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $buffer = [byte[]]::new(4096)
    while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
        try { $count = $serial.Read($buffer,0,$buffer.Length) }
        catch [TimeoutException] { continue }
        if ($stream.Length + $count -gt 8388608) { throw 'Capture exceeds 8 MiB' }
        $stream.Write($buffer,0,$count)
    }
} finally {
    $stream.Dispose()
    $serial.Dispose()
}
& node (Join-Path $PSScriptRoot 'ak.js') analyze $OutputPath
exit $LASTEXITCODE
