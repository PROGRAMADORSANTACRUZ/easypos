# Genera las imagenes de la edicion generica del POS (sin marca Santacruz) en client\public-generico:
# logos claro/oscuro, logo cuadrado para el icono y fondo del login. Se corre una vez; los PNG se versionan.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$destino = Join-Path $PSScriptRoot '..\client\public-generico'
New-Item -ItemType Directory -Force $destino | Out-Null
$rojo = [System.Drawing.ColorTranslator]::FromHtml('#E13626')
$crema = [System.Drawing.ColorTranslator]::FromHtml('#E2D3B3')
$oscuro = [System.Drawing.ColorTranslator]::FromHtml('#1E1B18')

function Nuevo-Lienzo([int]$ancho, [int]$alto) {
    $bmp = [System.Drawing.Bitmap]::new($ancho, $alto, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)
    return @($bmp, $g)
}

function Rect-Redondeado([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $p.AddArc($x, $y, 2 * $r, 2 * $r, 180, 90)
    $p.AddArc($x + $w - 2 * $r, $y, 2 * $r, 2 * $r, 270, 90)
    $p.AddArc($x + $w - 2 * $r, $y + $h - 2 * $r, 2 * $r, 2 * $r, 0, 90)
    $p.AddArc($x, $y + $h - 2 * $r, 2 * $r, 2 * $r, 90, 90)
    $p.CloseFigure()
    return $p
}

# Icono: tirilla de factura blanca sobre cuadro rojo redondeado.
function Dibujar-Icono($g, [float]$x, [float]$y, [float]$lado) {
    $fondo = Rect-Redondeado $x $y $lado $lado ($lado * 0.22)
    $g.FillPath([System.Drawing.SolidBrush]::new($rojo), $fondo)
    $blanco = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
    $tx = $x + $lado * 0.3; $ty = $y + $lado * 0.2; $tw = $lado * 0.4; $th = $lado * 0.6
    $tirilla = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $dientes = 4; $paso = $tw / $dientes; $alto = $lado * 0.05
    $tirilla.AddLine($tx, $ty, $tx + $tw, $ty)
    $tirilla.AddLine($tx + $tw, $ty, $tx + $tw, $ty + $th)
    for ($i = $dientes; $i -gt 0; $i--) {
        $x1 = $tx + $i * $paso
        $tirilla.AddLine($x1, $ty + $th, $x1 - $paso / 2, $ty + $th - $alto)
        $tirilla.AddLine($x1 - $paso / 2, $ty + $th - $alto, $x1 - $paso, $ty + $th)
    }
    $tirilla.CloseFigure()
    $g.FillPath($blanco, $tirilla)
    $linea = [System.Drawing.SolidBrush]::new($rojo)
    foreach ($k in 0..2) { $g.FillRectangle($linea, $tx + $tw * 0.18, $ty + $th * (0.2 + $k * 0.2), $tw * (0.64 - $k * 0.12), $lado * 0.035) }
}

function Guardar-Logo([System.Drawing.Color]$colorTexto, [string]$archivo) {
    $ancho = 2000; $alto = 970
    $l = Nuevo-Lienzo $ancho $alto; $bmp = $l[0]; $g = $l[1]
    try {
        Dibujar-Icono $g 120 185 600
        $fuente = [System.Drawing.Font]::new('Segoe UI', 430, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $sub = [System.Drawing.Font]::new('Segoe UI', 104, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $pincel = [System.Drawing.SolidBrush]::new($colorTexto)
        $g.DrawString('POS', $fuente, $pincel, 770, 120)
        $g.DrawString('PUNTO DE VENTA', $sub, $pincel, 800, 650)
        $bmp.Save((Join-Path $destino $archivo), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $g.Dispose(); $bmp.Dispose() }
}

Guardar-Logo $crema 'logo-claro.png'
Guardar-Logo $oscuro 'logo-oscuro.png'
Guardar-Logo $oscuro 'logo.png'

$l = Nuevo-Lienzo 512 512; try { Dibujar-Icono $l[1] 0 0 512; $l[0].Save((Join-Path $destino 'logo-icono.png'), [System.Drawing.Imaging.ImageFormat]::Png) } finally { $l[1].Dispose(); $l[0].Dispose() }

# Fondo del login: degradado oscuro con el rojo de la marca (sin fotos).
$bmp = [System.Drawing.Bitmap]::new(683, 1024)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
    $degradado = [System.Drawing.Drawing2D.LinearGradientBrush]::new([System.Drawing.Point]::new(0, 0), [System.Drawing.Point]::new(683, 1024), $oscuro, [System.Drawing.ColorTranslator]::FromHtml('#5A120B'))
    $g.FillRectangle($degradado, 0, 0, 683, 1024)
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $parametros = [System.Drawing.Imaging.EncoderParameters]::new(1)
    $parametros.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]88)
    $bmp.Save((Join-Path $destino 'login-bg.jpg'), $codec, $parametros)
} finally { $g.Dispose(); $bmp.Dispose() }

Write-Output "Imagenes genericas en $destino"
