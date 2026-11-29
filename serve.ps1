# Tiny static file server for the game (no Node or Python needed).
# Easiest: double-click start.bat. Or: powershell -ExecutionPolicy Bypass -File serve.ps1
# Tries port 8000, then the next free one; opens the browser unless -NoBrowser.
param([int]$Port = 8000, [switch]$NoBrowser)

$root = $PSScriptRoot
$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json'
  '.png'  = 'image/png'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
}

# Find a free port: if 8000 is taken by something else, try 8001, 8002, ...
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  $l = [System.Net.HttpListener]::new()
  $l.Prefixes.Add("http://localhost:$p/")
  try {
    $l.Start()
    $listener = $l
    $Port = $p
    break
  } catch {
    $l.Close()
  }
}
if (-not $listener) {
  Write-Host "Could not start the server: ports $Port-$($Port + 19) are all in use." -ForegroundColor Red
  exit 1
}

$url = "http://localhost:$Port/"
Write-Host ""
Write-Host "  Nightfall Island is running at $url" -ForegroundColor Green
Write-Host "  Keep this window open while you play. Close it (or press Ctrl+C) to stop."
Write-Host ""
if (-not $NoBrowser) { Start-Process $url }

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    try {
      $rel = ([System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath) -replace '^/+', '') -replace '/', '\'
      if ($rel -eq '') { $rel = 'index.html' }
      $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
      $ok = $full.StartsWith($root) -and (Test-Path $full -PathType Leaf)
      $ctx.Response.Headers.Add('Cache-Control', 'no-cache')
      if ($ok) {
        [byte[]]$bytes = [System.IO.File]::ReadAllBytes($full)
        $ext = [System.IO.Path]::GetExtension($full).ToLower()
        $ctx.Response.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
        $ctx.Response.StatusCode = 200
        if ($ctx.Request.HttpMethod -ne 'HEAD') {
          $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
        }
      } else {
        $ctx.Response.StatusCode = 404
        [byte[]]$msg = [System.Text.Encoding]::UTF8.GetBytes('404')
        $ctx.Response.OutputStream.Write($msg, 0, $msg.Length)
      }
    } catch {
      Write-Host "Request failed: $($_.Exception.Message)"
    } finally {
      $ctx.Response.Close()
    }
  }
} finally {
  $listener.Stop()
}
