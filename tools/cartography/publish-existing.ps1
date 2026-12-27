param(
  [Parameter(Mandatory = $true)]
  [string]$ArchivePath,

  [Parameter(Mandatory = $true)]
  [string]$BuildManifestPath,

  [Parameter(Mandatory = $true)]
  [ValidatePattern('^nl-\d{8}(-[a-z0-9][a-z0-9-]{0,15})?$')]
  [string]$Version,

  [string]$BucketName,
  [string]$CloudFrontBaseUrl,
  [string]$Region = 'eu-west-1',
  [string]$Profile,
  [switch]$Publish
)

$ErrorActionPreference = 'Stop'

function Invoke-CheckedProcess {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Executable,
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments
  )

  $output = & $Executable @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "$Executable failed with exit code $LASTEXITCODE`n$($output -join [Environment]::NewLine)"
  }
  return ($output -join [Environment]::NewLine)
}

function Invoke-AwsJson {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  $fullArguments = @('--profile', $Profile, '--region', $Region) + $Arguments + @('--output', 'json')
  $output = Invoke-CheckedProcess -Executable 'aws' -Arguments $fullArguments
  if (-not $output) {
    return $null
  }
  return $output | ConvertFrom-Json
}

function Assert-ObjectDoesNotExist {
  param([Parameter(Mandatory = $true)][string]$Key)

  $arguments = @(
    '--profile', $Profile, '--region', $Region,
    's3api', 'head-object', '--bucket', $BucketName, '--key', $Key, '--output', 'json'
  )
  $output = & aws @arguments 2>&1
  if ($LASTEXITCODE -eq 0) {
    throw "Refusing to overwrite existing immutable object s3://$BucketName/$Key"
  }
  $errorText = $output -join [Environment]::NewLine
  if ($errorText -notmatch '(?i)(404|Not Found|NoSuchKey)') {
    throw "Unable to check immutable object s3://$BucketName/$Key`n$errorText"
  }
}

function Get-ChecksumSha256Base64 {
  param([Parameter(Mandatory = $true)][string]$FilePath)

  $hash = (Get-FileHash -LiteralPath $FilePath -Algorithm SHA256).Hash
  return [Convert]::ToBase64String([Convert]::FromHexString($hash))
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$archive = (Resolve-Path -LiteralPath $ArchivePath).Path
$buildManifest = (Resolve-Path -LiteralPath $BuildManifestPath).Path
$archiveInfo = Get-Item -LiteralPath $archive
if ($archiveInfo.PSIsContainer) {
  throw "Archive is not a file: $archive"
}

$workDirectory = Join-Path ([IO.Path]::GetTempPath()) "kerkrader-map-$Version-$([guid]::NewGuid().ToString('N'))"
$prepareScript = Join-Path $PSScriptRoot 'prepare-release.mjs'
$verifyScript = Join-Path $PSScriptRoot 'verify-archive.mjs'
$rangeScript = Join-Path $PSScriptRoot 'verify-range.mjs'
$archiveName = "$Version.pmtiles"
$manifestName = "$Version.json"
$archiveKey = "maps/tiles/$archiveName"
$manifestKey = "maps/manifests/$manifestName"

try {
  New-Item -ItemType Directory -Path $workDirectory | Out-Null
  $releaseDirectory = Join-Path $workDirectory 'release'

  Write-Host "Validating archive and build manifest..."
  Invoke-CheckedProcess -Executable 'node' -Arguments @(
    $verifyScript,
    '--archive', $archive,
    '--manifest', $buildManifest,
    '--contract', (Join-Path $repoRoot 'tools/cartography/contract.json')
  ) | Write-Host

  Invoke-CheckedProcess -Executable 'node' -Arguments @(
    $prepareScript,
    '--archive', $archive,
    '--build-manifest', $buildManifest,
    '--version', $Version,
    '--output-dir', $releaseDirectory
  ) | Write-Host

  if (-not $Publish) {
    Write-Host "Validation-only complete. No AWS commands were run. Prepared manifests: $releaseDirectory"
    return
  }

  if ([string]::IsNullOrWhiteSpace($Profile) -or
      [string]::IsNullOrWhiteSpace($BucketName) -or
      [string]::IsNullOrWhiteSpace($CloudFrontBaseUrl)) {
    throw 'Publishing requires -Profile, -BucketName, and -CloudFrontBaseUrl.'
  }
  if ($CloudFrontBaseUrl -notmatch '^https://[^/]+/?$') {
    throw '-CloudFrontBaseUrl must be an HTTPS origin without a path.'
  }
  if ($archiveInfo.Length -ge 5GB) {
    throw 'Archive exceeds the 5 GB single-PUT checksum limit.'
  }

  $identity = Invoke-AwsJson -Arguments @('sts', 'get-caller-identity')
  Write-Host "AWS account: $($identity.Account)"
  Write-Host "AWS identity: $($identity.Arn)"
  $confirmation = Read-Host "Type PUBLISH $Version to upload this immutable version"
  if ($confirmation -cne "PUBLISH $Version") {
    throw 'Publication was not confirmed; no S3 objects were written.'
  }

  Assert-ObjectDoesNotExist -Key $archiveKey
  Assert-ObjectDoesNotExist -Key $manifestKey

  $archiveChecksum = Get-ChecksumSha256Base64 -FilePath $archive
  $archiveUpload = Invoke-AwsJson -Arguments @(
    's3api', 'put-object',
    '--bucket', $BucketName,
    '--key', $archiveKey,
    '--body', $archive,
    '--content-type', 'application/vnd.pmtiles',
    '--cache-control', 'public, max-age=31536000, immutable',
    '--if-none-match', '*',
    '--checksum-algorithm', 'SHA256',
    '--checksum-sha256', $archiveChecksum
  )
  if ($archiveUpload.ChecksumSHA256 -ne $archiveChecksum) {
    throw 'S3 archive upload checksum does not match the local archive.'
  }
  $remoteArchive = Invoke-AwsJson -Arguments @(
    's3api', 'head-object',
    '--bucket', $BucketName,
    '--key', $archiveKey,
    '--checksum-mode', 'ENABLED'
  )
  if ($remoteArchive.ContentLength -ne $archiveInfo.Length -or
      $remoteArchive.ChecksumSHA256 -ne $archiveChecksum -or
      $remoteArchive.ContentType -ne 'application/vnd.pmtiles' -or
      $remoteArchive.ContentEncoding) {
    throw 'Uploaded archive size, checksum, content type, or encoding is invalid.'
  }

  $releaseManifest = Join-Path $releaseDirectory $manifestName
  $manifestChecksum = Get-ChecksumSha256Base64 -FilePath $releaseManifest
  $manifestUpload = Invoke-AwsJson -Arguments @(
    's3api', 'put-object',
    '--bucket', $BucketName,
    '--key', $manifestKey,
    '--body', $releaseManifest,
    '--content-type', 'application/json',
    '--cache-control', 'public, max-age=31536000, immutable',
    '--if-none-match', '*',
    '--checksum-algorithm', 'SHA256',
    '--checksum-sha256', $manifestChecksum
  )
  if ($manifestUpload.ChecksumSHA256 -ne $manifestChecksum) {
    throw 'S3 manifest upload checksum does not match the local manifest.'
  }
  $remoteManifest = Invoke-AwsJson -Arguments @(
    's3api', 'head-object',
    '--bucket', $BucketName,
    '--key', $manifestKey,
    '--checksum-mode', 'ENABLED'
  )
  if ($remoteManifest.ChecksumSHA256 -ne $manifestChecksum -or
      $remoteManifest.ContentType -ne 'application/json') {
    throw 'Uploaded manifest checksum or content type is invalid.'
  }

  $archiveUrl = "$($CloudFrontBaseUrl.TrimEnd('/'))/maps/tiles/$archiveName"
  Invoke-CheckedProcess -Executable 'node' -Arguments @(
    $rangeScript,
    '--url', $archiveUrl,
    '--archive', $archive
  ) | Write-Host

  $activation = Read-Host "Type ACTIVATE $Version to switch maps/active.json"
  if ($activation -cne "ACTIVATE $Version") {
    throw "Version uploaded and range-checked but not activated. Active pointer is unchanged; uploaded keys are s3://$BucketName/$archiveKey and s3://$BucketName/$manifestKey."
  }

  $activePointer = Join-Path $releaseDirectory 'active.json'
  $pointerChecksum = Get-ChecksumSha256Base64 -FilePath $activePointer
  $currentPointer = $null
  $headArguments = @(
    '--profile', $Profile, '--region', $Region,
    's3api', 'head-object', '--bucket', $BucketName, '--key', 'maps/active.json', '--output', 'json'
  )
  $headOutput = & aws @headArguments 2>&1
  if ($LASTEXITCODE -eq 0) {
    $currentPointer = ($headOutput -join [Environment]::NewLine) | ConvertFrom-Json
  } elseif (($headOutput -join [Environment]::NewLine) -notmatch '(?i)(404|Not Found|NoSuchKey)') {
    throw "Unable to read the current active pointer ETag`n$($headOutput -join [Environment]::NewLine)"
  }

  $pointerArguments = @(
    's3api', 'put-object',
    '--bucket', $BucketName,
    '--key', 'maps/active.json',
    '--body', $activePointer,
    '--content-type', 'application/json',
    '--cache-control', 'public, max-age=60, must-revalidate',
    '--checksum-algorithm', 'SHA256',
    '--checksum-sha256', $pointerChecksum
  )
  if ($currentPointer) {
    $pointerArguments += @('--if-match', $currentPointer.ETag)
  } else {
    $pointerArguments += @('--if-none-match', '*')
  }
  $pointerResult = Invoke-AwsJson -Arguments $pointerArguments
  if ($pointerResult.ChecksumSHA256 -ne $pointerChecksum) {
    throw 'Active pointer checksum does not match.'
  }
  Write-Host "Activated $Version. S3 pointer version: $($pointerResult.VersionId)"
}
finally {
  Remove-Item -LiteralPath $workDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
