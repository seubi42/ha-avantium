<#
.SYNOPSIS
  Déploie custom_components\avantium sur le Home Assistant de test.

.DESCRIPTION
  Copie le code vers le partage Samba (connexion Windows déjà mémorisée), puis
  vérifie la configuration et redémarre HA si un jeton d'accès est fourni.
  Un changement de code Python demande toujours un redémarrage de HA.

.PARAMETER Target
  Dossier config de HA. Par défaut \\homeassistant.local\config.

.PARAMETER HaUrl
  URL de HA, pour le redémarrage. Par défaut http://homeassistant.local:8123.

.PARAMETER NoRestart
  Copie seulement, sans redémarrer.

.NOTES
  Pour le redémarrage automatique, le script lit un jeton longue durée HA
  (Profil > Sécurité) dans la variable d'environnement HA_TOKEN, sinon dans le
  fichier tools\.ha-token. Ce fichier est ignoré par git : le jeton n'est
  jamais versionné.

.EXAMPLE
  .\tools\deploy.ps1
#>
param(
    [string]$Target = $(if ($env:AVANTIUM_DEPLOY_TARGET) { $env:AVANTIUM_DEPLOY_TARGET } else { '\\homeassistant.local\config' }),
    [string]$HaUrl = $(if ($env:HA_URL) { $env:HA_URL } else { 'http://homeassistant.local:8123' }),
    [switch]$NoRestart
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$source = Join-Path $repo 'custom_components\avantium'
$destination = Join-Path $Target 'custom_components\avantium'

if (-not (Test-Path $Target)) {
    throw "Partage introuvable : $Target. Ouvre-le une fois dans l'explorateur pour mémoriser la connexion."
}

Write-Host "Copie $source -> $destination" -ForegroundColor Cyan
# /MIR : miroir exact (supprime aussi les fichiers retirés du dépôt).
robocopy $source $destination /MIR /XD __pycache__ /XF *.pyc /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Échec de la copie (robocopy code $LASTEXITCODE)" }
Write-Host "Copie terminée." -ForegroundColor Green

if ($NoRestart) { return }

$token = $env:HA_TOKEN
$tokenFile = Join-Path $PSScriptRoot '.ha-token'
if (-not $token -and (Test-Path $tokenFile)) {
    $token = (Get-Content $tokenFile -Raw).Trim()
}
if (-not $token) {
    Write-Host "Pas de jeton (HA_TOKEN ou tools\.ha-token) : redémarre HA à la main (Paramètres > Système > Redémarrer)." -ForegroundColor Yellow
    return
}

$headers = @{ Authorization = "Bearer $token"; 'Content-Type' = 'application/json' }
Write-Host "Vérification de la configuration..." -ForegroundColor Cyan
$check = Invoke-RestMethod -Method Post -Uri "$HaUrl/api/config/core/check_config" -Headers $headers
if ($check.result -ne 'valid') {
    throw "Configuration invalide, pas de redémarrage : $($check.errors)"
}
Write-Host "Redémarrage de Home Assistant..." -ForegroundColor Cyan
Invoke-RestMethod -Method Post -Uri "$HaUrl/api/services/homeassistant/restart" -Headers $headers | Out-Null
Write-Host "Redémarrage demandé. HA revient en général en moins d'une minute." -ForegroundColor Green
