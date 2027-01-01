# A place a file can be dragged from, as out of the Explorer: window-drag.ps1 FILE. It is in the upper left corner.
param([Parameter(Mandatory)][string]$File)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$form = New-Object Windows.Forms.Form
$form.FormBorderStyle = "None"
$form.StartPosition = "Manual"
$form.Location = New-Object Drawing.Point 0, 0
$form.Size = New-Object Drawing.Size 120, 60
$form.BackColor = "Gold"
$form.TopMost = $true
$form.Text = "drag from here"
$form.add_MouseDown({
	$files = New-Object Collections.Specialized.StringCollection
	[void]$files.Add($File)
	$data = New-Object Windows.Forms.DataObject
	$data.SetFileDropList($files)
	[void]$form.DoDragDrop($data, "Copy")
	$form.Close()
})
[void]$form.ShowDialog()
