param(
    [ValidateSet('Setup', 'Status', 'Remove', 'Read')]
    [string] $Action = 'Setup',
    [ValidateSet('local', 'production')]
    [string] $Mode = '',
    [string] $Origin = ''
)

$ErrorActionPreference = 'Stop'
$failure = 'Credential storage is unavailable. Use Windows with a valid LOCALAPPDATA directory.'

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or
        [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA) -or
        -not [IO.Path]::IsPathRooted($env:LOCALAPPDATA)) {
        throw 'Credential storage is unavailable.'
    }

    Add-Type -AssemblyName System.Security
    $directory = Join-Path $env:LOCALAPPDATA 'Kerkrader'
    $path = Join-Path $directory 'mcp-credential.dat'

    if ($Action -eq 'Remove') {
        if ([IO.File]::Exists($path)) { [IO.File]::Delete($path) }
        Write-Output 'Credential removed.'
        exit 0
    }

    if ($Action -eq 'Setup') {
        $failure = 'Invalid target or origin. Choose local loopback HTTP or an explicit production HTTPS origin.'
        if (-not $Mode) {
            $Mode = Read-Host 'Target (local/production) [local]'
            if (-not $Mode) { $Mode = 'local' }
            if ($Mode -cnotin @('local', 'production')) { throw 'Invalid target.' }
        }
        if (-not $Origin) {
            if ($Mode -eq 'local') {
                $Origin = Read-Host 'Local HTTP origin [http://127.0.0.1:3000]'
                if (-not $Origin) { $Origin = 'http://127.0.0.1:3000' }
            } else {
                $Origin = Read-Host 'Production HTTPS origin'
            }
        }
        $uri = $null
        if ($Origin -notmatch '^https?://[^/?#\\]+/?$' -or
            -not [Uri]::TryCreate($Origin, [UriKind]::Absolute, [ref] $uri) -or
            $uri.UserInfo -or $uri.AbsolutePath -ne '/' -or $uri.Query -or $uri.Fragment) {
            throw 'Invalid research origin.'
        }
        $hostName = $uri.IdnHost.ToLowerInvariant().Trim('[', ']')
        if (($Mode -eq 'local' -and ($uri.Scheme -ne 'http' -or $hostName -notin @('localhost', '127.0.0.1', '::1'))) -or
            ($Mode -eq 'production' -and $uri.Scheme -ne 'https')) {
            throw 'Invalid research origin.'
        }
        if ($hostName.Contains(':')) { $hostName = "[$hostName]" }
        $canonical = "$($uri.Scheme)://$hostName"
        if (-not $uri.IsDefaultPort) { $canonical += ":$($uri.Port)" }

        $failure = 'Invalid research token. Issue a new service token and retry setup.'
        $secureToken = Read-Host 'Research token' -AsSecureString
        $credential = [Net.NetworkCredential]::new('', $secureToken)
        $token = $credential.Password
        if ($token.Length -gt 1024 -or $token -cnotmatch '^kri_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') {
            throw 'Invalid research token.'
        }
        $failure = 'Could not verify the selected API. Confirm the app is running at the selected origin and the token has churches:read; the previous credential was not changed.'
        Add-Type -AssemblyName System.Net.Http
        $handler = [Net.Http.HttpClientHandler]::new()
        $handler.AllowAutoRedirect = $false
        $handler.UseProxy = $false
        $client = [Net.Http.HttpClient]::new($handler)
        $cancel = [Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds(8))
        try {
            $client.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $token)
            try {
                $response = $client.GetAsync("$canonical/api/integrations/research/churches?limit=1", [Net.Http.HttpCompletionOption]::ResponseHeadersRead, $cancel.Token).GetAwaiter().GetResult()
            } catch [Threading.Tasks.TaskCanceledException] {
                $failure = 'The API connection check timed out. Confirm the app is running at the selected origin; the previous credential was not changed.'
                throw 'Verification failed.'
            } catch [Net.Http.HttpRequestException] {
                $failure = 'Could not reach the selected API origin. Confirm the app is running and the host and port are correct; the previous credential was not changed.'
                throw 'Verification failed.'
            }
            try {
                if ([int] $response.StatusCode -ge 300 -and [int] $response.StatusCode -lt 400) {
                    $failure = 'The selected API origin redirected the credential check. Confirm the exact local origin; redirects are not followed and credentials are never forwarded. The previous credential was not changed.'
                    throw 'Verification failed.'
                }
                if ([int] $response.StatusCode -eq 401) {
                    $failure = 'The service token was rejected. Issue a replacement token, then run setup again; the previous credential was not changed.'
                    throw 'Verification failed.'
                }
                if ([int] $response.StatusCode -eq 403) {
                    $failure = 'The service token lacks churches:read. Issue a token with that scope, then run setup again; the previous credential was not changed.'
                    throw 'Verification failed.'
                }
                if ([int] $response.StatusCode -eq 404) {
                    $failure = 'The selected origin does not expose the research API. Confirm the app origin and version; the previous credential was not changed.'
                    throw 'Verification failed.'
                }
                if ([int] $response.StatusCode -eq 429) {
                    $failure = 'The research API rate limit is reached. Wait before running setup again; the previous credential was not changed.'
                    throw 'Verification failed.'
                }
                if ([int] $response.StatusCode -ge 500) {
                    $failure = "The research API is unavailable (HTTP $([int] $response.StatusCode)). Check the service and retry setup; the previous credential was not changed."
                    throw 'Verification failed.'
                }
                if (-not $response.IsSuccessStatusCode) {
                    $failure = "The research API returned HTTP $([int] $response.StatusCode). Check that the selected origin serves the research API; the previous credential was not changed."
                    throw 'Verification failed.'
                }
                if ($response.Content.Headers.ContentLength -gt 262144) {
                    $failure = 'The research API health response exceeded the size limit. Check the selected API origin; the previous credential was not changed.'
                    throw 'Verification failed.'
                }
                $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
                try {
                    $buffer = [byte[]]::new(8192)
                    $content = [IO.MemoryStream]::new()
                    try {
                        while (($count = $stream.ReadAsync($buffer, 0, $buffer.Length, $cancel.Token).GetAwaiter().GetResult()) -gt 0) {
                            if ($content.Length + $count -gt 262144) {
                                $failure = 'The research API health response exceeded the size limit. Check the selected API origin; the previous credential was not changed.'
                                throw 'Verification failed.'
                            }
                            $content.Write($buffer, 0, $count)
                        }
                        try {
                            $result = [Text.Encoding]::UTF8.GetString($content.ToArray()) | ConvertFrom-Json
                        } catch {
                            $failure = 'The selected origin responded, but its research API health response was invalid. Check that the local app is up to date; the previous credential was not changed.'
                            throw 'Verification failed.'
                        }
                        if ($null -eq $result.items -or $null -eq $result.PSObject.Properties['nextCursor']) {
                            $failure = 'The selected origin responded, but its research API health response was invalid. Check that the local app is up to date; the previous credential was not changed.'
                            throw 'Verification failed.'
                        }
                    } finally { $content.Dispose() }
                } finally { $stream.Dispose() }
            } finally { $response.Dispose() }
        } finally {
            $cancel.Dispose()
            $client.Dispose()
            $handler.Dispose()
        }
        $failure = 'Credential could not be saved securely. Check Windows permissions; the previous credential was not changed.'
        $payload = ConvertTo-Json -Compress @{ mode = $Mode; origin = $canonical; token = $token }
        $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
        try {
            $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
        } finally {
            [Array]::Clear($bytes, 0, $bytes.Length)
        }
        [IO.Directory]::CreateDirectory($directory) | Out-Null
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $directoryAcl = [Security.AccessControl.DirectorySecurity]::new()
        $directoryAcl.SetAccessRuleProtection($true, $false)
        $directoryAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
        Set-Acl -LiteralPath $directory -AclObject $directoryAcl
        $temporary = Join-Path $directory ([Guid]::NewGuid().ToString() + '.dat')
        try {
            [IO.File]::WriteAllText($temporary, [Convert]::ToBase64String($protected), [Text.Encoding]::ASCII)
            Move-Item -LiteralPath $temporary -Destination $path -Force
        } finally {
            if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
        }
        Write-Output "Credential verified and stored. Target: $Mode; origin: $canonical."
        exit 0
    }

    if (-not [IO.File]::Exists($path)) {
        if ($Action -eq 'Status') { Write-Output 'Credential is not configured in the local store.'; exit 0 }
        throw 'Credential unavailable.'
    }
    $failure = 'Credential could not be read or its target configuration is invalid. Use the same Windows account or run setup to reconfigure it.'
    if ((Get-Item -LiteralPath $path).Length -gt 16384) { throw 'Credential unavailable.' }
    $encrypted = [Convert]::FromBase64String([IO.File]::ReadAllText($path))
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect($encrypted, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    try {
        $payload = [Text.Encoding]::UTF8.GetString($bytes)
        $saved = $payload | ConvertFrom-Json
        if ($saved.mode -notin @('local', 'production') -or
            $saved.origin -isnot [string] -or $saved.token -isnot [string] -or
            $saved.token.Length -gt 1024 -or $saved.token -cnotmatch '^kri_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$') {
            throw 'Credential unavailable.'
        }
        $savedUri = $null
        if ($saved.origin -notmatch '^https?://[^/?#\\]+/?$' -or
            -not [Uri]::TryCreate($saved.origin, [UriKind]::Absolute, [ref] $savedUri) -or
            $savedUri.UserInfo -or $savedUri.AbsolutePath -ne '/' -or $savedUri.Query -or $savedUri.Fragment) {
            throw 'Credential unavailable.'
        }
        $savedHost = $savedUri.IdnHost.ToLowerInvariant().Trim('[', ']')
        if (($saved.mode -eq 'local' -and ($savedUri.Scheme -ne 'http' -or $savedHost -notin @('localhost', '127.0.0.1', '::1'))) -or
            ($saved.mode -eq 'production' -and $savedUri.Scheme -ne 'https')) {
            throw 'Credential unavailable.'
        }
        if ($savedHost.Contains(':')) { $savedHost = "[$savedHost]" }
        $savedCanonical = "$($savedUri.Scheme)://$savedHost"
        if (-not $savedUri.IsDefaultPort) { $savedCanonical += ":$($savedUri.Port)" }
        if ($saved.origin -cne $savedCanonical) { throw 'Credential unavailable.' }
        if ($Action -eq 'Status') { Write-Output "Credential is configured in the local store. Target: $($saved.mode); origin: $savedCanonical. API health was not checked." }
        else { Write-Output $payload }
    } finally {
        [Array]::Clear($bytes, 0, $bytes.Length)
    }
} catch {
    if ($Action -eq 'Setup' -and $canonical) {
        $failure += " Target: $Mode; origin: $canonical."
    }
    [Console]::Error.WriteLine($failure)
    exit 1
}
