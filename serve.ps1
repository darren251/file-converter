# Local test server. Run .serve.ps1 then open http://localhost:8123/
param([int]$Port = 8123)
if ($env:PORT) { $Port = [int]$env:PORT }
$root = $PSScriptRoot
$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
  '.webmanifest' = 'application/manifest+json'; '.json' = 'application/json'; '.svg' = 'image/svg+xml'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.webp' = 'image/webp'; '.heic' = 'image/heic'
  '.m4a' = 'audio/mp4'; '.mp3' = 'audio/mpeg'
}
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Server running: http://localhost:$Port/  (Ctrl+C to stop)"
try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
      if ($path -eq '') { $path = 'index.html' }
      $file = Join-Path $root $path
      if ((Test-Path $file -PathType Leaf) -and ([IO.Path]::GetFullPath($file).StartsWith($root))) {
        $type = $mime[[IO.Path]::GetExtension($file).ToLower()]
        $res.ContentType = if ($type) { $type } else { 'application/octet-stream' }
        $res.Headers.Add('Cache-Control', 'no-cache')
        $fs = [IO.File]::OpenRead($file)
        try {
          $res.ContentLength64 = $fs.Length
          if ($ctx.Request.HttpMethod -ne 'HEAD') { $fs.CopyTo($res.OutputStream) }
        } finally { $fs.Dispose() }
      } else {
        $res.StatusCode = 404
      }
    } catch { Write-Host "Error: $_" }
    try { $res.Close() } catch {}
  }
} finally { $listener.Stop() }
