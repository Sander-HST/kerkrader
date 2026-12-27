param(
  [Parameter(Mandatory = $true)]
  [string] $OsmPbfPath,

  [Parameter(Mandatory = $true)]
  [string] $OsmDate,

  [Parameter(Mandatory = $true)]
  [string] $WaterPolygonsPath,

  [Parameter(Mandatory = $true)]
  [string] $WaterPolygonsDate,

  [string] $OsmSourceUrl,

  [string] $OutputPath,

  [ValidatePattern('^\d+[kKmMgG]$')]
  [string] $DockerMemoryLimit = '12g',

  [ValidatePattern('^\d+[kKmMgG]$')]
  [string] $JavaHeap = '8g'
)

$ErrorActionPreference = 'Stop'
$PlanetilerVersion = '0.12.0'
$PlanetilerImage = 'ghcr.io/onthegomap/planetiler@sha256:299c15ae274958c668d5b8fce4c162582becf7c944e7639865dc44006c996e2c'
$ContractPath = Join-Path $PSScriptRoot 'contract.json'
$CartographyDirectory = (Resolve-Path $PSScriptRoot).Path
$RepositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$DataDirectory = Join-Path $RepositoryRoot 'data/cartography'
$TempDirectory = Join-Path $DataDirectory 'tmp'

function Invoke-Docker {
  param([string[]] $Arguments)
  & docker @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Docker command failed with exit code $LASTEXITCODE"
  }
}

function Get-ContainerPath {
  param([string] $ContainerDirectory, [string] $FileName)
  return "$ContainerDirectory/$FileName"
}

try {
  $parsedOsmDate = [DateTime]::MinValue
  $parsedWaterDate = [DateTime]::MinValue
  if (-not [DateTime]::TryParseExact(
      $OsmDate,
      'yyyy-MM-dd',
      [Globalization.CultureInfo]::InvariantCulture,
      [Globalization.DateTimeStyles]::None,
      [ref] $parsedOsmDate
    )) {
    throw 'OsmDate must be a valid ISO date (yyyy-MM-dd).'
  }
  if (-not [DateTime]::TryParseExact(
      $WaterPolygonsDate,
      'yyyy-MM-dd',
      [Globalization.CultureInfo]::InvariantCulture,
      [Globalization.DateTimeStyles]::None,
      [ref] $parsedWaterDate
    )) {
    throw 'WaterPolygonsDate must be a valid ISO date (yyyy-MM-dd).'
  }

  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Docker Desktop CLI was not found. Install/start Docker Desktop and retry.'
  }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js is required for archive validation and manifest generation.'
  }

  $osmFile = Get-Item -LiteralPath $OsmPbfPath
  $waterFile = Get-Item -LiteralPath $WaterPolygonsPath
  if ($osmFile.PSIsContainer -or $waterFile.PSIsContainer) {
    throw 'OsmPbfPath and WaterPolygonsPath must refer to files.'
  }
  if ($osmFile.Extension -ne '.pbf') {
    throw 'OsmPbfPath must name a .pbf file.'
  }

  $OsmPbfPath = $osmFile.FullName
  $WaterPolygonsPath = $waterFile.FullName
  $OsmDirectory = $osmFile.DirectoryName
  $WaterDirectory = $waterFile.DirectoryName
  $OsmHash = (Get-FileHash -LiteralPath $OsmPbfPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $WaterHash = (Get-FileHash -LiteralPath $WaterPolygonsPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $ProfilePath = Join-Path $CartographyDirectory 'profile.yml'
  $ProfileHash = (Get-FileHash -LiteralPath $ProfilePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $OutputPath = if ($OutputPath) {
    [IO.Path]::GetFullPath($OutputPath)
  } else {
    Join-Path $DataDirectory 'netherlands.pmtiles'
  }
  $OutputDirectory = Split-Path -Parent $OutputPath
  $OutputName = Split-Path -Leaf $OutputPath
  if (-not $OutputName.EndsWith('.pmtiles', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'OutputPath must end in .pmtiles.'
  }
  $repositoryPrefix = $RepositoryRoot.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) +
    [IO.Path]::DirectorySeparatorChar
  $cartographyDataPrefix = $DataDirectory.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) +
    [IO.Path]::DirectorySeparatorChar
  if ($OutputPath.StartsWith($repositoryPrefix, [StringComparison]::OrdinalIgnoreCase) -and
      -not $OutputPath.StartsWith($cartographyDataPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'OutputPath inside the repository must remain under data/cartography/, which is Git-ignored.'
  }
  $ManifestPath = Join-Path $OutputDirectory ($OutputName.Substring(0, $OutputName.Length - 8) + '.manifest.json')
  $TempDirectory = Join-Path $OutputDirectory 'tmp'
  New-Item -ItemType Directory -Force -Path $OutputDirectory, $TempDirectory | Out-Null

  $containerOsmPath = Get-ContainerPath '/inputs/osm' $osmFile.Name
  $containerWaterPath = Get-ContainerPath '/inputs/water' $waterFile.Name
  $dockerMounts = @(
    '--mount', "type=bind,source=$CartographyDirectory,target=/cartography,readonly",
    '--mount', "type=bind,source=$OsmDirectory,target=/inputs/osm,readonly",
    '--mount', "type=bind,source=$WaterDirectory,target=/inputs/water,readonly",
    '--mount', "type=bind,source=$OutputDirectory,target=/data",
    '--memory', $DockerMemoryLimit,
    '--env', "JAVA_TOOL_OPTIONS=-Xmx$JavaHeap"
  )

  Write-Host "Pulling pinned Planetiler image $PlanetilerVersion..."
  Invoke-Docker (@('pull', $PlanetilerImage))

  Write-Host 'Verifying profile examples in the pinned container...'
  Invoke-Docker (@(
      'run', '--rm'
    ) + $dockerMounts + @(
      $PlanetilerImage,
      'verify',
      '/cartography/profile.yml'
    ))

  $contract = Get-Content -LiteralPath $ContractPath -Raw | ConvertFrom-Json
  $startedAt = [DateTime]::UtcNow
  $stopwatch = [Diagnostics.Stopwatch]::StartNew()
  Write-Host "Generating the full Netherlands extent with Docker memory limit $DockerMemoryLimit and Java heap $JavaHeap..."
  Invoke-Docker (@(
      'run', '--rm'
    ) + $dockerMounts + @(
      $PlanetilerImage,
      'generate-custom',
      '--schema=/cartography/profile.yml',
      "--output=/data/$OutputName",
      "--osm_path=$containerOsmPath",
      "--water_polygons_path=$containerWaterPath",
      "--bounds=$(($contract.bounds | ForEach-Object {
        $_.ToString([System.Globalization.CultureInfo]::InvariantCulture)
      }) -join ',')",
      '--minzoom=0',
      "--maxzoom=$($contract.maxzoom)",
      '--tile_warning_size_mb=0.5',
      '--tmpdir=/data/tmp',
      '--offline',
      '--force'
    ))
  $stopwatch.Stop()
  $finishedAt = [DateTime]::UtcNow

  $outputFile = Get-Item -LiteralPath $OutputPath
  $archiveHash = (Get-FileHash -LiteralPath $OutputPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $waterSourceUrl = 'https://osmdata.openstreetmap.de/data/water-polygons.html'
  $manifest = [ordered]@{
    schema_version = $contract.schema_version
    created_at = $finishedAt.ToString('o')
    profile_sha256 = $ProfileHash
    planetiler = [ordered]@{
      version = $PlanetilerVersion
      container_image = $PlanetilerImage
    }
    osm = [ordered]@{
      source = 'Manually supplied Netherlands OSM PBF'
      source_url = if ($OsmSourceUrl) { $OsmSourceUrl } else { $null }
      source_date = $OsmDate
      file = $osmFile.Name
      size_bytes = $osmFile.Length
      sha256 = $OsmHash
    }
    water_polygons = [ordered]@{
      source = 'OSM Data water polygons, EPSG:3857'
      source_url = $waterSourceUrl
      source_date = $WaterPolygonsDate
      file = $waterFile.Name
      size_bytes = $waterFile.Length
      sha256 = $WaterHash
    }
    bounds = $contract.bounds
    minzoom = $contract.minzoom
    maxzoom = $contract.maxzoom
    runtime_seconds = [Math]::Round($stopwatch.Elapsed.TotalSeconds, 3)
    peak_rss_kib = $null
    peak_temp_disk_bytes = $null
    resource_measurement_note = 'Docker memory is capped by docker_memory_limit; container peak RSS and temp-disk high-water marks are not measured by this PowerShell runner.'
    docker_memory_limit = $DockerMemoryLimit
    java_heap = $JavaHeap
    started_at = $startedAt.ToString('o')
    artifact = [ordered]@{
      file = $outputFile.Name
      path = $outputFile.Name
      size_bytes = $outputFile.Length
      sha256 = $archiveHash
    }
  }
  $manifestJson = $manifest | ConvertTo-Json -Depth 8
  $utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText($ManifestPath, $manifestJson, $utf8WithoutBom)

  Write-Host 'Validating PMTiles structure, layer metadata, bounds, zooms, sample tiles, and tile sizes...'
  & node (Join-Path $CartographyDirectory 'verify-archive.mjs') `
    --archive $OutputPath `
    --manifest $ManifestPath `
    --contract $ContractPath
  if ($LASTEXITCODE -ne 0) {
    throw "PMTiles archive verification failed with exit code $LASTEXITCODE"
  }

  Write-Host "Archive:  $OutputPath"
  Write-Host "Manifest: $ManifestPath"
  Write-Warning 'This command does not make national acceptance verified until a full Netherlands archive and actual-archive range smoke test are reviewed.'
} catch {
  Write-Error $_
  exit 1
}
