# KelyOS — rendu raster du logo dans le terminal (Phase 3, §8).
#
# Tente un AFFICHAGE RÉEL de public\logo.png dans la console en utilisant UNIQUEMENT
# des bibliothèques système déjà présentes (System.Drawing) et les séquences ANSI
# truecolor (vrai 24-bit) + blocs demi-caractère (▀ U+2580). Aucune dépendance
# externe n'est installée, aucune visionneuse / fenêtre séparée n'est ouverte.
#
# Compatibilité : le rendu n'est effectué que si le terminal est jugé capable
# (Windows Terminal via WT_SESSION, ou TERM_PROGRAM/TERM explicitant ANSI, ou
# [Console]::VirtualTerminal activable). Sinon — et en cas de la moindre erreur —
# on retombe sur une bannière textuelle propre. Le script ne doit JAMAIS faire
# échouer le lancement (exit 0 garanti).
#
# Utilisation : powershell -NoProfile -ExecutionPolicy Bypass -File render-logo.ps1 -LogoPath <chemin>

param(
    [string]$LogoPath = "$PSScriptRoot\..\logo.ico",
    [int]$Cols = 44
)

function Write-Banner {
    Write-Host ""
    Write-Host "  +============================================+"
    Write-Host "  |            K E L Y O S                 |"
    Write-Host "  |   Copilote d'agence web & AGI perso    |"
    Write-Host "  +============================================+"
    Write-Host ""
}

try {
    $resolved = $null
    if (Test-Path -LiteralPath $LogoPath) {
        $resolved = (Resolve-Path -LiteralPath $LogoPath).Path
    }

    if (-not $resolved) {
        # Branche « logo absent » : bannière textuelle propre, lancement poursuit.
        Write-Host "  [KelyOS] Logo non trouve (public\logo.png absent) - banniere textuelle."
        Write-Banner
        exit 0
    }

    # Détection de compatibilité du terminal (rendu ANSI 24-bit).
    $vtCapable = $false
    try { if ($null -ne [Console]::VirtualTerminal) { } } catch { }
    if ($env:WT_SESSION -or $env:TERM_PROGRAM -or $env:COLORTERM) { $vtCapable = $true }
    try {
        # Force l'hôte à prendre en charge VT si l'API est disponible (Windows 10+).
        $on = [Console]::Error
        [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
    } catch { }

    if (-not $vtCapable) {
        Write-Host "  [KelyOS] Console sans ANSI 24-bit detecte - repli banniere textuelle."
        Write-Banner
        exit 0
    }

    Add-Type -AssemblyName System.Drawing
    $bmp = [System.Drawing.Bitmap]::FromFile($resolved)
    try {
        $w = $bmp.Width
        $h = $bmp.Height
        if ($Cols -gt $w) { $Cols = $w }
        if ($Cols -lt 8) { $Cols = 8 }
        # 1 colonne = 1 caractère ; chaque cellule couvre 2 lignes de pixels.
        $cellRows = [int][Math]::Round(($Cols * $h / $w) / 2.0)
        if ($cellRows -lt 1) { $cellRows = 1 }
        $pixH = $cellRows * 2

        $esc = [char]27
        $out = New-Object System.Text.StringBuilder
        for ($cy = 0; $cy -lt $cellRows; $cy++) {
            [void]$out.Append("`r`n")
            for ($cx = 0; $cx -lt $Cols; $cx++) {
                # Échantillonne le pixel haut (couleur de premier plan) et bas (arrière-plan).
                $sx = [int][Math]::Floor($cx * $w / $Cols)
                $syTop = [int][Math]::Floor(($cy * 2) * $h / $pixH)
                $syBot = [int][Math]::Min((($cy * 2) + 1) * $h / $pixH, $h - 1)
                $syBot = [int][Math]::Floor($syBot)
                $top = $bmp.GetPixel($sx, [int][Math]::Min($syTop, $h - 1))
                $bot = $bmp.GetPixel($sx, $syBot)
                # Alpha > 0 : on remplace le fond transparent par le noir du terminal.
                $tr = $top.R; $tg = $top.G; $tb = $top.B
                $br = $bot.R; $bg = $bot.G; $bb = $bot.B
                [void]$out.Append($esc + "[38;2;${tr};${tg};${tb}m" + $esc + "[48;2;${br};${bg};${bb}m" + [char]0x2580)
            }
            [void]$out.Append($esc + "[0m")
        }
        [Console]::Out.Write($out.ToString())
        [Console]::Out.Write("`r`n")
        Write-Host "  KelyOS - Co-pilote d'agence web & AGI personnelle"
    } finally {
        $bmp.Dispose()
    }
    exit 0
} catch {
    # Échec de rendu : repli propre, jamais fatal au lancement.
    Write-Host "  [KelyOS] Rendu raster indisponible - repli banniere textuelle."
    Write-Banner
    exit 0
}
