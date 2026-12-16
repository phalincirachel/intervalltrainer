param(
  [Parameter(Mandatory = $false)][System.Net.IPAddress]$Address,
  [ValidateRange(1, 65535)][int]$Port = 8444,
  [ValidateRange(1, 65535)][int]$CheckPort = 8081
)

$ErrorActionPreference = 'Stop'
if ($Port -eq $CheckPort) {
  throw 'Use two different ports for HTTPS and HTTP check.'
}

function Find-LanCandidate {
  $candidates = @()
  foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($nic.OperationalStatus -ne 'Up') { continue }
    if ($nic.NetworkInterfaceType -eq 'Loopback' -or $nic.NetworkInterfaceType -eq 'Tunnel') { continue }
    if ($nic.Name -match 'vEthernet|WSL|Docker|VirtualBox|VMware') { continue }
    $props = $nic.GetIPProperties()
    $hasGw = ($props.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' }).Count -gt 0
    foreach ($uni in $props.UnicastAddresses) {
      if ($uni.Address.AddressFamily -ne 'InterNetwork') { continue }
      $ipStr = $uni.Address.IPAddressToString
      if ($ipStr -like '169.254.*' -or $ipStr -eq '127.0.0.1') { continue }
      $priority = 0
      if ($hasGw) { $priority += 10 }
      if ($nic.NetworkInterfaceType -eq 'Wireless80211') { $priority += 4 }
      elseif ($nic.NetworkInterfaceType -eq 'Ethernet') { $priority += 3 }
      $candidates += [PSCustomObject]@{
        Address      = $uni.Address
        PrefixLength = $uni.PrefixLength
        Name         = $nic.Name
        Priority     = $priority
      }
    }
  }
  return ($candidates | Sort-Object -Property Priority -Descending | Select-Object -First 1)
}

if (-not $Address) {
  $auto = Find-LanCandidate
  if (-not $auto) {
    throw 'Keine aktive WLAN/LAN-IPv4-Adresse gefunden. Bitte -Address explizit angeben.'
  }
  $Address = $auto.Address
  Write-Host "Automatisch erkannte PC-IP: $($Address.IPAddressToString) ($($auto.Name))"
}

if ($Address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
    $Address.Equals([System.Net.IPAddress]::Any)) {
  throw 'Use an IPv4 address of this PC.'
}

$previewNetwork = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
  ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
  Where-Object { $_.Address.Equals($Address) } |
  Select-Object -First 1
if (-not $previewNetwork) {
  throw 'Use an IPv4 address assigned to this PC.'
}

$previewKey = [System.Security.Cryptography.RSA]::Create(2048)
try {
  $previewRequest = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
    'CN=Intervalltrainer WLAN-Diagnose', $previewKey,
    [System.Security.Cryptography.HashAlgorithmName]::SHA256,
    [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
  )
  $previewNames = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $previewNames.AddIpAddress($Address)
  $previewRequest.CertificateExtensions.Add($previewNames.Build())
  $previewNow = [DateTimeOffset]::UtcNow
  $previewCertificate = $previewRequest.CreateSelfSigned($previewNow.AddMinutes(-2), $previewNow.AddDays(1))
  try {
    $env:INTERVALLTRAINER_FLIGHT_PFX = [Convert]::ToBase64String(
      $previewCertificate.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, '')
    )
  } finally {
    $previewCertificate.Dispose()
  }
} finally {
  $previewKey.Dispose()
}

$rootDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$corpusDir = Join-Path $PSScriptRoot 'corpus'
if (-not (Test-Path -LiteralPath $corpusDir)) {
  New-Item -ItemType Directory -Path $corpusDir | Out-Null
}

$env:INTERVALLTRAINER_FLIGHT_IP = $Address.IPAddressToString
$env:INTERVALLTRAINER_FLIGHT_PREFIX = $previewNetwork.PrefixLength
$env:INTERVALLTRAINER_FLIGHT_PORT = $Port
$env:INTERVALLTRAINER_FLIGHT_CHECK = $CheckPort
$env:INTERVALLTRAINER_FLIGHT_ROOT = $rootDir
$env:INTERVALLTRAINER_CORPUS_DIR = $corpusDir

$previewScript = @'
const http = require('node:http');
const https = require('node:https');
const { BlockList } = require('node:net');
const { readFile, writeFile, readdir, mkdir } = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { gzip } = require('node:zlib');
const { promisify } = require('node:util');
const zip = promisify(gzip);

const host = process.env.INTERVALLTRAINER_FLIGHT_IP;
const port = Number(process.env.INTERVALLTRAINER_FLIGHT_PORT);
const checkPort = Number(process.env.INTERVALLTRAINER_FLIGHT_CHECK);
const localNetwork = new BlockList();
localNetwork.addSubnet(host, Number(process.env.INTERVALLTRAINER_FLIGHT_PREFIX), 'ipv4');
const rootDir = process.env.INTERVALLTRAINER_FLIGHT_ROOT;
const corpusDir = process.env.INTERVALLTRAINER_CORPUS_DIR;
const pfx = Buffer.from(process.env.INTERVALLTRAINER_FLIGHT_PFX, 'base64');
delete process.env.INTERVALLTRAINER_FLIGHT_PFX;

const corpusUrl = new URL('/corpus.html', 'https://' + host + ':' + port).href;
const trainerUrl = new URL('/?debug=1', 'https://' + host + ':' + port).href;
const checkUrl = new URL('/', 'http://' + host + ':' + checkPort).href;
const htmlHeaders = { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' };
const jsonHeaders = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' };

const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;
const ALLOWED_HTML = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/corpus': 'corpus.html',
  '/corpus.html': 'corpus.html',
  '/debug.html': 'debug.html',
};

function sendHtml(response, method, body, extraHeaders = {}) {
  response.writeHead(200, { ...htmlHeaders, ...extraHeaders, 'Content-Length': body.length });
  response.end(method === 'HEAD' ? undefined : body);
}

function sendJson(response, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  response.writeHead(status, { ...jsonHeaders, 'Content-Length': body.length });
  response.end(body);
}

function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Datei zu gross (Limit ' + Math.round(maxBytes / 1024 / 1024) + ' MB)'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks, total)));
    request.on('error', reject);
  });
}

async function uniqueFilename(dir, name) {
  if (!existsSync(join(dir, name))) return name;
  const stem = name.replace(/\.wav$/i, '');
  for (let i = 2; i < 1000; i++) {
    const cand = `${stem}_${i}.wav`;
    if (!existsSync(join(dir, cand))) return cand;
  }
  return `${stem}_${Date.now()}.wav`;
}

const check = http.createServer((request, response) => {
  if (!['GET', 'HEAD'].includes(request.method) || request.url !== '/') return response.writeHead(404).end();
  const body = Buffer.from(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>WLAN-Verbindung</title>' +
    '<style>body{font-family:system-ui,sans-serif;background:#101319;color:#eef2f8;padding:24px;max-width:520px;margin:0 auto;display:grid;gap:14px}' +
    'a.btn{display:block;text-align:center;padding:16px;border-radius:12px;text-decoration:none;font-weight:700;font-size:1.05rem;color:#fff;background:#1e7445}' +
    'a.btn.sec{background:#1f5fb8}p{color:#9aa6bb;margin:0}</style>' +
    '<h1>WLAN-Verbindung steht</h1>' +
    '<p>Tippe auf den gruenen Knopf und akzeptiere einmalig die lokale Zertifikatswarnung ("Erweitert" &rarr; "Weiter zu ' + host + '").</p>' +
    '<a class="btn" href="' + corpusUrl + '">Audio-Korpus-Aufnahme oeffnen</a>' +
    '<a class="btn sec" href="' + trainerUrl + '">Intervalltrainer (Debug) oeffnen</a>'
  );
  sendHtml(response, request.method, body);
  console.log('WLAN-Check ' + request.socket.remoteAddress);
});

const trainer = https.createServer({ pfx, passphrase: '', minVersion: 'TLSv1.2' }, async (request, response) => {
  const url = new URL(request.url, 'https://' + host);
  const path = url.pathname;

  if (request.method === 'GET' && path === '/corpus-status') {
    try {
      await mkdir(corpusDir, { recursive: true });
      const files = (await readdir(corpusDir)).filter((f) => /\.wav$/i.test(f));
      return sendJson(response, 200, { ok: true, upload: true, existingFiles: files.length });
    } catch (err) {
      return sendJson(response, 500, { ok: false, error: err.message });
    }
  }

  if (request.method === 'POST' && path === '/upload-corpus') {
    try {
      const rawName = (url.searchParams.get('name') || '').trim();
      if (!/^corpus_[a-z0-9._-]{3,140}\.wav$/i.test(rawName)) {
        return sendJson(response, 400, { error: 'Ungueltiger Dateiname' });
      }
      const data = await readBody(request, MAX_UPLOAD_BYTES);
      if (data.length < 44 || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE') {
        return sendJson(response, 400, { error: 'Keine gueltige WAV-Datei' });
      }
      await mkdir(corpusDir, { recursive: true });
      const finalName = await uniqueFilename(corpusDir, rawName);
      await writeFile(join(corpusDir, finalName), data);
      const mb = (data.length / 1024 / 1024).toFixed(2);
      console.log(`GESPEICHERT [${request.socket.remoteAddress}]: tests/corpus/${finalName} (${mb} MB)`);
      return sendJson(response, 200, { ok: true, filename: finalName, bytes: data.length });
    } catch (err) {
      console.error('Upload-Fehler:', err.message);
      return sendJson(response, 500, { error: err.message });
    }
  }

  const targetFile = ALLOWED_HTML[path];
  if (!['GET', 'HEAD'].includes(request.method) || !targetFile) return response.writeHead(404).end();
  try {
    const body = await readFile(join(rootDir, targetFile));
    const canZip = request.headers['accept-encoding']?.split(',').some(value => value.trim().toLowerCase() === 'gzip');
    sendHtml(response, request.method, canZip ? await zip(body) : body,
      canZip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : { Vary: 'Accept-Encoding' });
    console.log(`${targetFile} -> ${request.socket.remoteAddress}`);
  } catch (error) {
    console.error(error.message);
    response.writeHead(500).end();
  }
});

trainer.on('tlsClientError', (error, socket) => console.log('TLS ' + socket.remoteAddress + ' ' + error.code));
check.on('clientError', (error, socket) => {
  console.log('HTTP ' + socket.remoteAddress + ' ' + error.code);
  socket.destroy();
});

const servers = [check, trainer];
function closePreview() {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
}
for (const server of servers) {
  server.prependListener('connection', socket => {
    if (!socket.remoteAddress || !localNetwork.check(socket.remoteAddress, 'ipv4')) {
      socket.destroy();
      return;
    }
  });
  server.on('error', error => {
    console.error(error.message);
    process.exitCode = 1;
    closePreview();
  });
}

check.listen(checkPort, host, () => {
  console.log('');
  console.log('=== Intervalltrainer WLAN-Server laeuft ===');
  console.log('1) Im Handy/Chromebook oeffnen:  ' + checkUrl);
  console.log('   (oder direkt HTTPS):          ' + corpusUrl);
  console.log('2) Aufnahmen landen automatisch: ' + corpusDir);
  console.log('   Zum Beenden: Strg+C');
  console.log('');
});
trainer.listen(port, host);
setTimeout(closePreview, 2 * 60 * 60 * 1000).unref();
'@

try {
  $previewScript | node
  exit $LASTEXITCODE
} finally {
  foreach ($previewVariable in 'PFX', 'IP', 'PREFIX', 'PORT', 'CHECK', 'ROOT') {
    Remove-Item -LiteralPath ('Env:INTERVALLTRAINER_FLIGHT_' + $previewVariable) -ErrorAction SilentlyContinue
  }
  Remove-Item -LiteralPath 'Env:INTERVALLTRAINER_CORPUS_DIR' -ErrorAction SilentlyContinue
}
