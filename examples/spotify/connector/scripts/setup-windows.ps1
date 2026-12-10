$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
if (-not $env:SPOTIFY_KEYCHAIN_SERVICE) { $env:SPOTIFY_KEYCHAIN_SERVICE = "spotify-local-first-connector" }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 18+ is required. Install it from https://nodejs.org/ and reopen PowerShell."
}

function Send-ToNode([string]$Account, [string]$Value) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "node"
  $ScriptPath = Join-Path $Root "scripts\store-credential.mjs"
  $psi.Arguments = '"' + $ScriptPath.Replace('"', '\"') + '" ' + $Account
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $process = [System.Diagnostics.Process]::Start($psi)
  $process.StandardInput.Write($Value)
  $process.StandardInput.Close()
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) { throw $process.StandardError.ReadToEnd() }
  Write-Host $process.StandardOutput.ReadToEnd().Trim()
}

Write-Host "Spotify Local-First Connector — Windows setup"
Write-Host "Credentials will be encrypted with Windows DPAPI for the current Windows user."
$ClientId = Read-Host "Spotify Client ID"
$SecureSecret = Read-Host "Spotify Client Secret" -AsSecureString
$RedirectUri = Read-Host "Redirect URI [http://127.0.0.1:43821/callback]"
if ([string]::IsNullOrWhiteSpace($RedirectUri)) { $RedirectUri = "http://127.0.0.1:43821/callback" }

$Bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureSecret)
try { $ClientSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($Bstr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($Bstr) }

Send-ToNode "client-id" $ClientId
Send-ToNode "client-secret" $ClientSecret
Send-ToNode "redirect-uri" $RedirectUri
$ClientSecret = $null

Write-Host ""
Write-Host "Before continuing, register this exact redirect URI in Spotify Developer Dashboard:"
Write-Host $RedirectUri
Read-Host "Press Enter to open Spotify authorization, or Ctrl-C to stop"
& node (Join-Path $Root "bin\spotify.mjs") auth
& node (Join-Path $Root "bin\spotify.mjs") status
Write-Host "Setup complete."
