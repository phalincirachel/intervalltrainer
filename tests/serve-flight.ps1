param(
  [Parameter(Mandatory = $true)][System.Net.IPAddress]$Address,
  [ValidateRange(1, 65535)][int]$Port = 8444,
  [ValidateRange(1, 65535)][int]$CheckPort = 8081
)

$ErrorActionPreference = 'Stop'
if ($Address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
    $Address.Equals([System.Net.IPAddress]::Any) -or $Port -eq $CheckPort) {
  throw 'Use the IPv4 address of the PC and two different ports.'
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

$env:INTERVALLTRAINER_FLIGHT_IP = $Address.IPAddressToString
$env:INTERVALLTRAINER_FLIGHT_PREFIX = $previewNetwork.PrefixLength
$env:INTERVALLTRAINER_FLIGHT_PORT = $Port
$env:INTERVALLTRAINER_FLIGHT_CHECK = $CheckPort
$env:INTERVALLTRAINER_FLIGHT_HTML = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../index.html')).Path

$previewScript = @'
const http = require('node:http');
const https = require('node:https');
const { BlockList } = require('node:net');
const { readFile } = require('node:fs/promises');
const { gzip } = require('node:zlib');
const { promisify } = require('node:util');
const zip = promisify(gzip);
const host = process.env.INTERVALLTRAINER_FLIGHT_IP;
const port = Number(process.env.INTERVALLTRAINER_FLIGHT_PORT);
const checkPort = Number(process.env.INTERVALLTRAINER_FLIGHT_CHECK);
const localNetwork = new BlockList();
localNetwork.addSubnet(host, Number(process.env.INTERVALLTRAINER_FLIGHT_PREFIX), 'ipv4');
const htmlPath = process.env.INTERVALLTRAINER_FLIGHT_HTML;
const pfx = Buffer.from(process.env.INTERVALLTRAINER_FLIGHT_PFX, 'base64');
delete process.env.INTERVALLTRAINER_FLIGHT_PFX;
const trainerUrl = new URL('/?debug=1', 'https://' + host + ':' + port).href;
const checkUrl = new URL('/', 'http://' + host + ':' + checkPort).href;
const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' };

function serve(response, method, body, extraHeaders = {}) {
  response.writeHead(200, { ...headers, ...extraHeaders, 'Content-Length': body.length });
  response.end(method === 'HEAD' ? undefined : body);
}

const check = http.createServer((request, response) => {
  if (!['GET', 'HEAD'].includes(request.method) || request.url !== '/') return response.writeHead(404).end();
  const body = Buffer.from('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>WLAN-Verbindung</title><h1>WLAN-Verbindung steht</h1><p><a href="' + trainerUrl + '">Audio-Diagnose &ouml;ffnen</a></p>');
  serve(response, request.method, body);
  console.log('WLAN-Check ' + request.socket.remoteAddress);
});

const trainer = https.createServer({ pfx, passphrase: '', minVersion: 'TLSv1.2' }, async (request, response) => {
  const path = request.url.split('?')[0];
  if (!['GET', 'HEAD'].includes(request.method) || !['/', '/index.html'].includes(path)) return response.writeHead(404).end();
  try {
    const body = await readFile(htmlPath);
    const canZip = request.headers['accept-encoding']?.split(',').some(value => value.trim().toLowerCase() === 'gzip');
    serve(response, request.method, canZip ? await zip(body) : body,
      canZip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : { Vary: 'Accept-Encoding' });
    console.log('Audio-Diagnose ' + request.socket.remoteAddress);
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
    console.log('TCP ' + socket.remoteAddress + ' -> ' + socket.localPort);
  });
  server.on('error', error => {
    console.error(error.message);
    process.exitCode = 1;
    closePreview();
  });
}
check.listen(checkPort, host, () => console.log('WLAN-Check: ' + checkUrl));
trainer.listen(port, host, () => console.log('Audio-Diagnose: ' + trainerUrl));
setTimeout(closePreview, 2 * 60 * 60 * 1000).unref();
'@

try {
  $previewScript | node
  exit $LASTEXITCODE
} finally {
  foreach ($previewVariable in 'PFX', 'IP', 'PREFIX', 'PORT', 'CHECK', 'HTML') {
    Remove-Item -LiteralPath ('Env:INTERVALLTRAINER_FLIGHT_' + $previewVariable) -ErrorAction SilentlyContinue
  }
}
