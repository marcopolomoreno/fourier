# Monta o pacote MSIX do Fourier para a Microsoft Store (passo a passo em docs/loja-microsoft.md).
#   powershell -ExecutionPolicy Bypass -File scripts\msix.ps1              compila e empacota
#   powershell -ExecutionPolicy Bypass -File scripts\msix.ps1 -Sign        e assina uma cópia para testar
#   -SkipBuild empacota o .exe já compilado
# Sai em src-tauri\target\msix\. O pacote da loja não é assinado: quem assina é a loja. A cópia
# *_teste.appx é assinada com o certificado local, para instalar com dois cliques neste computador,
# por cima do teste anterior. É um app à parte, “Fourier (teste)”, que não interfere no da loja.
param([switch]$SkipBuild, [switch]$Sign)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

function Invoke-Tool([string]$Tool, [string[]]$Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Tool falhou (código $LASTEXITCODE)" }
}

function Find-SdkTool([string]$Name) {
    $found = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\$Name" -ErrorAction SilentlyContinue |
        Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
    if (-not $found) { throw "Não achei $Name. Instale o Windows SDK (Visual Studio Installer)." }
    $found.FullName
}

# Certificado de assinatura de código do seu usuário, com o mesmo nome do publisher. A senha do
# .pfx é digitada uma vez, na importação: aqui não há senha nem arquivo de chave.
function Find-SigningCertificate([string]$Subject) {
    $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object {
        $_.Subject -eq $Subject -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) -and
        $_.EnhancedKeyUsageList.ObjectId -contains '1.3.6.1.5.5.7.3.3'
    } | Sort-Object NotAfter | Select-Object -Last 1
    if (-not $cert) {
        throw "Falta importar o certificado de $Subject para o seu usuário (docs/loja-microsoft.md, Testar antes de enviar)."
    }
    $cert.Thumbprint
}

$config = Get-Content src-tauri\tauri.conf.json -Raw -Encoding UTF8 | ConvertFrom-Json
if ($config.version -notmatch '^[1-9]\d*\.\d+\.\d+$') {
    throw "A loja exige versão x.y.z com x maior que 0 (está $($config.version))."
}
$version = "$($config.version).0"   # o 4º número é da loja: fica 0

$identity = Get-Content src-tauri\msix\identidade.json -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $identity.publisher) { $identity.publisher = 'CN=Teste' }
if (-not $identity.publisherDisplayName) { $identity.publisherDisplayName = 'Teste' }
$test = -not $identity.name   # o nome é de cada app: sai do Partner Center ao reservá-lo
if ($test) { $identity.name = 'Fourier.Teste' }

$makeappx = Find-SdkTool 'makeappx.exe'
$makepri = Find-SdkTool 'makepri.exe'

if (-not $SkipBuild) { Invoke-Tool npx.cmd @('tauri', 'build', '--no-bundle') }
$exe = 'src-tauri\target\release\fourier.exe'
if (-not (Test-Path $exe)) { throw "Não achei $exe. Rode sem -SkipBuild." }

$work = Join-Path $root 'src-tauri\target\msix'
$layout = Join-Path $work 'layout'
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $layout 'Assets') | Out-Null

Copy-Item $exe (Join-Path $layout 'Fourier.exe')
Copy-Item LICENSE (Join-Path $layout 'LICENSE')

# ícones, todos tirados do mesmo desenho (icon.svg)
$tiles = Join-Path $work 'icones'
$sizes = Join-Path $work 'tamanhos'
Invoke-Tool npx.cmd @('tauri', 'icon', 'src-tauri\icons\icon.svg', '-o', $tiles)
Invoke-Tool npx.cmd @('tauri', 'icon', 'src-tauri\icons\icon.svg', '-o', $sizes, '-p', '16,24,32,48,256')
foreach ($name in 'StoreLogo', 'Square44x44Logo', 'Square150x150Logo') {
    Copy-Item "$tiles\$name.png" "$layout\Assets\$name.png"
}
foreach ($s in 16, 24, 32, 48, 256) {   # barra de tarefas e Explorador, sem a moldura do sistema
    Copy-Item "$sizes\${s}x${s}.png" "$layout\Assets\Square44x44Logo.targetsize-$s.png"
    Copy-Item "$sizes\${s}x${s}.png" "$layout\Assets\Square44x44Logo.targetsize-${s}_altform-unplated.png"
    Copy-Item "$sizes\${s}x${s}.png" "$layout\Assets\Square44x44Logo.targetsize-${s}_altform-lightunplated.png"
}

$manifest = Get-Content src-tauri\msix\AppxManifest.xml -Raw -Encoding UTF8
foreach ($pair in @{ name = $identity.name; publisher = $identity.publisher
        publisherDisplayName = $identity.publisherDisplayName; version = $version }.GetEnumerator()) {
    $manifest = $manifest.Replace("{{$($pair.Key)}}", [Security.SecurityElement]::Escape($pair.Value))
}
[IO.File]::WriteAllText((Join-Path $layout 'AppxManifest.xml'), $manifest, (New-Object Text.UTF8Encoding $false))

# índice de recursos: é o que faz o Windows escolher o ícone do tamanho certo
$priConfig = Join-Path $work 'priconfig.xml'
Invoke-Tool $makepri @('createconfig', '/cf', $priConfig, '/dq', 'en-US', '/o')
function New-ResourceIndex {
    if (Test-Path "$layout\resources.pri") { Remove-Item "$layout\resources.pri" }
    Invoke-Tool $makepri @('new', '/pr', $layout, '/cf', $priConfig, '/mn', "$layout\AppxManifest.xml", '/of', "$layout\resources.pri", '/o')
}
New-ResourceIndex

$package = Join-Path $work "Fourier_${version}_x64.appx"
Invoke-Tool $makeappx @('pack', '/d', $layout, '/p', $package, '/o')

Write-Host "`nPacote para a loja: $package"
if ($Sign) {
    $thumbprint = Find-SigningCertificate $identity.publisher
    # o Windows não instala por cima um pacote diferente com a mesma versão: cada teste sobe o
    # 4º número (o contador fica fora da pasta que o script apaga)
    $counter = Join-Path $root 'src-tauri\target\msix-teste.txt'
    $revision = 1
    if (Test-Path $counter) { $revision = [int](Get-Content $counter -TotalCount 1) + 1 }
    Set-Content $counter $revision
    $testVersion = "$($config.version).$revision"
    $manifestPath = Join-Path $layout 'AppxManifest.xml'
    $text = [IO.File]::ReadAllText($manifestPath).Replace("Version=`"$version`"", "Version=`"$testVersion`"")
    # identidade própria: o teste convive com o app baixado da loja, sem disputar a versão
    $text = $text -replace '<Identity Name="[^"]*"', '<Identity Name="Fourier.Teste"'
    $text = $text.Replace('>Fourier</DisplayName>', '>Fourier (teste)</DisplayName>').Replace('DisplayName="Fourier"', 'DisplayName="Fourier (teste)"')
    [IO.File]::WriteAllText($manifestPath, $text, (New-Object Text.UTF8Encoding $false))
    New-ResourceIndex

    $signed = Join-Path $work "Fourier_${testVersion}_x64_teste.appx"
    Invoke-Tool $makeappx @('pack', '/d', $layout, '/p', $signed, '/o')
    try { Invoke-Tool (Find-SdkTool 'signtool.exe') @('sign', '/fd', 'SHA256', '/sha1', $thumbprint, $signed) }
    catch { Remove-Item $signed; throw }   # não deixar um "teste" sem assinatura
    Write-Host "Pacote para testar (assinado): $signed"
}
if ($test) {
    Write-Warning 'Falta o nome do pacote em src-tauri\msix\identidade.json: este pacote NÃO serve para enviar à loja.'
}
