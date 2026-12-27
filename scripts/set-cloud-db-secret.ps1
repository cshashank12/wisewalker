<#
.SYNOPSIS
Securely saves your Neon PostgreSQL DATABASE_URL into Google Secret Manager (walkwise-database-url)
for the walkwise-health-app project, without echoing the URL or password to the terminal.
#>

param(
    [switch]$UseClipboard
)

$ErrorActionPreference = "Stop"

$ProjectId = "walkwise-health-app"
$SecretName = "walkwise-database-url"
$Gcloud = "C:\Users\cshas\AppData\Local\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd"
$Root = Split-Path -Parent $PSScriptRoot
$Python = Join-Path $Root "backend\.venv\Scripts\python.exe"

if (-not (Test-Path $Gcloud)) {
    throw "gcloud not found at $Gcloud"
}

$raw = ""
if ($UseClipboard) {
    $raw = Get-Clipboard -Raw
} else {
    $sec = Read-Host "Paste your Neon connection string (hidden) or press Enter to use clipboard" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    $raw = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    if ([string]::IsNullOrWhiteSpace($raw)) {
        $raw = Get-Clipboard -Raw
    }
}

if ([string]::IsNullOrWhiteSpace($raw)) {
    throw "No connection string provided (prompt and clipboard were both empty)."
}

# Extract the postgres:// or postgresql:// URL even if wrapped in `psql '...'` or `DATABASE_URL="..."`.
$match = [regex]::Match($raw, "postgres(?:ql)?://[^\s'""``]+")
if (-not $match.Success) {
    throw "Could not find a postgresql:// URL in what you pasted. Make sure you clicked 'Copy snippet' on the Neon Connect dialog."
}
$dbUrl = $match.Value

# Quick connectivity check (never prints the URL or password).
if (Test-Path $Python) {
    Write-Host "Testing Neon database connection..." -ForegroundColor Cyan
    $env:WW_TEST_DB_URL = $dbUrl
    try {
        & $Python -c "import os, psycopg; conn = psycopg.connect(os.environ['WW_TEST_DB_URL'], connect_timeout=15); cur = conn.execute('SELECT 1'); assert cur.fetchone()[0] == 1; conn.close(); print('Connection OK!')"
        if ($LASTEXITCODE -ne 0) {
            throw "Could not connect to Neon with that URL. Double-check that you copied the full URL including the password."
        }
    } finally {
        Remove-Item Env:WW_TEST_DB_URL -ErrorAction SilentlyContinue
    }
}

$tmp = [System.IO.Path]::GetTempFileName()
try {
    [System.IO.File]::WriteAllText($tmp, $dbUrl, [System.Text.Encoding]::ASCII)

    $existing = & $Gcloud secrets list --project=$ProjectId --filter="name~/$SecretName$" --format="value(name)"
    if (-not [string]::IsNullOrWhiteSpace($existing)) {
        Write-Host "Secret $SecretName already exists — adding a new version..." -ForegroundColor Cyan
        & $Gcloud secrets versions add $SecretName --data-file=$tmp --project=$ProjectId
    } else {
        Write-Host "Creating secret $SecretName..." -ForegroundColor Cyan
        & $Gcloud secrets create $SecretName --replication-policy="automatic" --data-file=$tmp --project=$ProjectId
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to save secret $SecretName."
    }

    $projNum = & $Gcloud projects describe $ProjectId --format="value(projectNumber)"
    & $Gcloud secrets add-iam-policy-binding $SecretName `
        --member="serviceAccount:$projNum-compute@developer.gserviceaccount.com" `
        --role="roles/secretmanager.secretAccessor" `
        --project=$ProjectId | Out-Null

    Write-Host "`nDONE! Secret '$SecretName' is saved and granted to Cloud Run." -ForegroundColor Green
} finally {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Remove-Variable dbUrl, raw, sec -ErrorAction SilentlyContinue
}
