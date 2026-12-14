Add-Type -AssemblyName System.Drawing
$taskBitmap = New-Object System.Drawing.Bitmap(64,64)
$taskGraphics = [System.Drawing.Graphics]::FromImage($taskBitmap)
$taskGraphics.SmoothingMode = 'AntiAlias'
$taskGraphics.Clear([System.Drawing.Color]::FromArgb(22,31,23))
$taskPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(194,248,118),5)
$taskPoints = [System.Drawing.Point[]]@((New-Object System.Drawing.Point(32,10)),(New-Object System.Drawing.Point(55,51)),(New-Object System.Drawing.Point(9,51)))
$taskGraphics.DrawPolygon($taskPen,$taskPoints)
$taskGraphics.DrawLine($taskPen,27,38,39,38)
$taskGraphics.DrawLine($taskPen,27,45,37,45)
$taskIcon = [System.Drawing.Icon]::FromHandle($taskBitmap.GetHicon())
$taskIconPath = Join-Path (Split-Path $PSScriptRoot) 'app.ico'
$taskStream = [System.IO.File]::Create($taskIconPath)
$taskIcon.Save($taskStream)
$taskStream.Dispose()
$taskIcon.Dispose()
$taskPen.Dispose()
$taskGraphics.Dispose()
$taskBitmap.Dispose()
Write-Output $taskIconPath
