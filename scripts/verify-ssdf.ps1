# Recheck the final NIST table against the curated 1.1 migration. Do not parse changed bytes.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$uri = 'https://csrc.nist.gov/files/pubs/sp/800/218/final/docs/nist.sp.800-218.ssdf-table.xlsx'
$stream = (Invoke-WebRequest -UseBasicParsing -Uri $uri -TimeoutSec 30).RawContentStream
$hash = (Get-FileHash -InputStream $stream).Hash.ToLowerInvariant()
if ($hash -ne 'f5729c4c6c792cbf6cfbea74eee7cc84c579b2109006fe3cbfa8934eb460bd55') {throw 'Unexpected or revised source'}
$stream.Position = 0
$zip = [IO.Compression.ZipArchive]::new($stream)
try {
  $reader = [IO.StreamReader]::new($zip.GetEntry('xl/sharedStrings.xml').Open())
  $table = [xml]$reader.ReadToEnd()
  $reader.Dispose()
  $migration = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../db/005-assessments.sql')
  if (!$migration.Contains($hash) -or !$migration.Contains($uri)) {throw 'Provenance mismatch'}
  foreach ($id in 'PW.4.4','PW.9.2') {
    $rows = @($table.sst.si | Where-Object { $_.InnerText.StartsWith($id + ': ') })
    if ($rows.Count -ne 1 -or !$migration.Contains("'$id'")) {throw "Missing or duplicate task $id"}
    [PSCustomObject]@{Source=$uri;Digest=$hash;Version='1.1';Task=$id;CheckedAt=[DateTime]::UtcNow}
  }
} finally {
  $zip.Dispose()
  $stream.Dispose()
}
