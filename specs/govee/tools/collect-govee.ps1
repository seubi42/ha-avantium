<#
.SYNOPSIS
  Collecte les capacités et scènes Govee des appareils de Seb dans specs/govee/data/.

.DESCRIPTION
  1. API officielle (clé requise) : /user/devices, puis pour chaque lampe /device/scenes et /device/diy-scenes.
  2. Option -WithAppLibrary : bibliothèque NON OFFICIELLE de l'app Govee (icônes, catégories) par SKU.
  3. Option -DownloadIcons (avec -WithAppLibrary) : télécharge les icônes dans data/icons/<SKU>/.

  La clé n'est jamais écrite sur disque. Elle est lue dans -ApiKey, sinon $env:GOVEE_API_KEY, sinon demandée.

.EXAMPLE
  .\specs\govee\tools\collect-govee.ps1
  # Catalogue d'une lampe qu'on n'a pas encore (sans clé, bibliothèque NON OFFICIELLE) :
  .\specs\govee\tools\collect-govee.ps1 -Skus H1250,H60A6
  .\specs\govee\tools\collect-govee.ps1 -WithAppLibrary -DownloadIcons
#>
param(
  [string]$ApiKey,
  [string[]]$Skus,
  [switch]$WithAppLibrary,
  [switch]$DownloadIcons,
  [string]$AppVersion = "6.5.02"
)
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root = Split-Path -Parent $PSScriptRoot          # specs\govee
$Data = Join-Path $Root "data"
New-Item -ItemType Directory -Force -Path $Data | Out-Null

function Get-AppLibrary($sku) {
  $lib = Invoke-RestMethod -Uri "https://app2.govee.com/appsku/v1/light-effect-libraries?sku=$sku" `
         -Headers @{ AppVersion = $AppVersion }
  $n = 0; foreach ($c in $lib.data.categories) { $n += @($c.scenes).Count }
  Write-Host "  $sku : $n scènes"
  $lib | ConvertTo-Json -Depth 30 | Set-Content -Path (Join-Path $Data "app-library_$sku.json") -Encoding UTF8
}

if ($Skus) {
  Write-Host "Bibliothèque de l'app Govee (NON OFFICIELLE) pour : $($Skus -join ', ')"
  foreach ($sku in $Skus) { try { Get-AppLibrary $sku } catch { Write-Warning "$sku : $_" }; Start-Sleep -Milliseconds 800 }
  Write-Host "Terminé. Résultats dans $Data"
  return
}

if (-not $ApiKey) { $ApiKey = $env:GOVEE_API_KEY }
if (-not $ApiKey) {
  $sec = Read-Host "Clé API Govee" -AsSecureString
  $ApiKey = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}

$Base = "https://openapi.api.govee.com/router/api/v1"
$Headers = @{ "Govee-API-Key" = $ApiKey; "Content-Type" = "application/json" }

function Save-Json($obj, $name) {
  $path = Join-Path $Data $name
  $obj | ConvertTo-Json -Depth 30 | Set-Content -Path $path -Encoding UTF8
  Write-Host "  -> $name"
}
function Post-Govee($path, $sku, $device) {
  $body = @{ requestId = [guid]::NewGuid().ToString(); payload = @{ sku = $sku; device = $device } } |
          ConvertTo-Json -Depth 5
  Invoke-RestMethod -Method Post -Uri "$Base/$path" -Headers $Headers -Body $body
}

Write-Host "1/3 Appareils du compte (API officielle)"
$devices = Invoke-RestMethod -Method Get -Uri "$Base/user/devices" -Headers $Headers
Save-Json $devices "devices.json"

$lights = @($devices.data | Where-Object { $_.type -like "*light*" -or $_.capabilities })
$summary = @()
foreach ($d in $lights) {
  $sku = $d.sku; $id = $d.device; $safe = ($id -replace "[^A-Za-z0-9]", "")
  Write-Host "2/3 $($d.deviceName) [$sku]"
  try { Save-Json (Post-Govee "device/scenes" $sku $id) "scenes_${sku}_$safe.json" } catch { Write-Warning "scenes: $_" }
  Start-Sleep -Milliseconds 2500
  try { Save-Json (Post-Govee "device/diy-scenes" $sku $id) "diy_${sku}_$safe.json" } catch { Write-Warning "diy: $_" }
  Start-Sleep -Milliseconds 2500
  try { Save-Json (Post-Govee "device/state" $sku $id) "state_${sku}_$safe.json" } catch { Write-Warning "state: $_" }
  $summary += [pscustomobject]@{ name = $d.deviceName; sku = $sku; device = $id;
    capabilities = ($d.capabilities | ForEach-Object { "$($_.type -replace 'devices.capabilities.','')/$($_.instance)" }) -join ", " }
  Start-Sleep -Milliseconds 2500
}
Save-Json $summary "summary.json"

if ($WithAppLibrary) {
  Write-Host "3/3 Bibliothèque de l'app Govee (NON OFFICIELLE)"
  foreach ($sku in ($lights.sku | Sort-Object -Unique)) {
    try {
      $lib = Invoke-RestMethod -Uri "https://app2.govee.com/appsku/v1/light-effect-libraries?sku=$sku" `
             -Headers @{ AppVersion = $AppVersion }
      Save-Json $lib "app-library_$sku.json"
      if ($DownloadIcons) {
        $dir = Join-Path $Data "icons\$sku"; New-Item -ItemType Directory -Force -Path $dir | Out-Null
        foreach ($c in $lib.data.categories) { foreach ($s in $c.scenes) {
          $i = 0
          foreach ($u in $s.iconUrls) {
            $suffix = @("", "_press", "_dark")[[Math]::Min($i, 2)]
            $file = Join-Path $dir ("{0}{1}.png" -f $s.sceneId, $suffix)
            if (-not (Test-Path $file)) { try { Invoke-WebRequest -Uri $u -OutFile $file -UseBasicParsing } catch {} }
            $i++
          }
        } }
      }
    } catch { Write-Warning "library $sku : $_" }
  }
} else {
  Write-Host "3/3 Bibliothèque de l'app ignorée (ajouter -WithAppLibrary pour les icônes)"
}
Write-Host "Terminé. Résultats dans $Data"
