param([string]$ReportPath)

$ErrorActionPreference = 'Stop'
if ($ReportPath -and (Test-Path -LiteralPath $ReportPath)) {
    throw 'The report path already exists. Choose a new path before running the canary.'
}

$info = [System.Diagnostics.ProcessStartInfo]::new()
$info.FileName = (Get-Command node.exe -ErrorAction Stop).Source
$info.UseShellExecute = $false
$info.ArgumentList.Add((Join-Path $PSScriptRoot 'r2-canary.mjs'))
if ($ReportPath) { $info.ArgumentList.Add($ReportPath) }

try {
    if (-not ($env:R2_ENDPOINT -and $env:R2_ACCESS_KEY_ID -and $env:R2_SECRET_ACCESS_KEY)) {
        Write-Host 'Use temporary Object Read & Write credentials scoped to gold-pawn-documents.'
        $endpoint = Read-Host 'Cloudflare S3 endpoint (HTTPS)'
        if ($endpoint -notmatch '^https://[0-9a-f]{32}(\.(eu|fedramp|us))?\.r2\.cloudflarestorage\.com/?$') {
            throw 'Enter the Cloudflare HTTPS S3 endpoint without a bucket path.'
        }
        $access = Read-Host 'Temporary Access Key ID' -AsSecureString
        $secret = Read-Host 'Temporary Secret Access Key' -AsSecureString
        $info.Environment['R2_ENDPOINT'] = $endpoint
        $info.Environment['R2_ACCESS_KEY_ID'] = [System.Net.NetworkCredential]::new('', $access).Password
        $info.Environment['R2_SECRET_ACCESS_KEY'] = [System.Net.NetworkCredential]::new('', $secret).Password
        $info.Environment['R2_BUCKET_NAME'] = 'gold-pawn-documents'
    }

    $process = [System.Diagnostics.Process]::Start($info)
    $process.WaitForExit()
    exit $process.ExitCode
} finally {
    foreach ($name in 'R2_ENDPOINT','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','R2_BUCKET_NAME') {
        [void]$info.Environment.Remove($name)
    }
    if ($access) { $access.Dispose() }
    if ($secret) { $secret.Dispose() }
    if ($process) { $process.Dispose() }
}
