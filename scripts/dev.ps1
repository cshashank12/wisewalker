<#
.SYNOPSIS
Runs the WalkWise API (FastAPI on :8000) and the web app (Vite on :5173) together on Windows.

.DESCRIPTION
Settings come from backend\.env when it exists (see backend\.env.example).
If JWT_SECRET is not set in the environment or in backend\.env, a temporary one is generated
for this run only so nothing secret lives in the repo.
Press Ctrl+C to stop both servers.
#>

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$Frontend = Join-Path $Root "frontend"
$Python = Join-Path $Backend ".venv\Scripts\python.exe"
$ApiPort = 8000
$WebPort = 5173

if (-not (Test-Path $Python)) {
    Write-Error "The backend environment is missing. Create it with:`n  py -m venv backend\.venv`n  & backend\.venv\Scripts\python.exe -m pip install -e backend[dev,postgres]"
    exit 1
}

if (-not (Test-Path (Join-Path $Frontend "node_modules"))) {
    Write-Error "The frontend packages are missing. Install them with:`n  npm.cmd --prefix frontend ci"
    exit 1
}

$EnvFile = Join-Path $Backend ".env"
$HasSecretInFile = (Test-Path $EnvFile) -and (Select-String -Path $EnvFile -Pattern '^\s*JWT_SECRET\s*=\s*[^\s#]' -Quiet)

if (-not $env:JWT_SECRET -and -not $HasSecretInFile) {
    $env:JWT_SECRET = & $Python -c "import secrets; print(secrets.token_urlsafe(48))"
    Write-Host "No JWT_SECRET found: using a temporary one for this run (earlier sign-ins stop working next time)." -ForegroundColor Yellow
}

$Npm = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { "npm.cmd" } else { "npm" }

Write-Host "API -> http://127.0.0.1:$ApiPort/api/v1/health" -ForegroundColor Cyan
Write-Host "Web -> http://localhost:$WebPort" -ForegroundColor Cyan
Write-Host "Press Ctrl+C to stop both servers.`n" -ForegroundColor Gray

$apiProc = $null
$webProc = $null

try {
    $apiProc = Start-Process -FilePath $Python `
        -ArgumentList @("-m", "uvicorn", "app.main:app", "--reload", "--port", "$ApiPort") `
        -WorkingDirectory $Backend -NoNewWindow -PassThru

    $webProc = Start-Process -FilePath $Npm `
        -ArgumentList @("run", "dev", "--", "--port", "$WebPort") `
        -WorkingDirectory $Frontend -NoNewWindow -PassThru

    while (-not $apiProc.HasExited -and -not $webProc.HasExited) {
        Start-Sleep -Milliseconds 500
    }
    Write-Warning "One of the servers stopped, so the other is being stopped too."
}
finally {
    Write-Host "`nStopping WalkWise..." -ForegroundColor Yellow
    foreach ($proc in @($webProc, $apiProc)) {
        if ($null -ne $proc -and -not $proc.HasExited) {
            taskkill /T /F /PID $proc.Id 2>$null | Out-Null
        }
    }
}
