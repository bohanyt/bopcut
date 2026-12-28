' Opens the editor in the browser. Nothing is installed. It stops from its icon near the clock.
Dim shell, files, here
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
here = files.GetParentFolderName(WScript.ScriptFullName)
If Not files.FileExists(here & "\app\node.exe") Then
	MsgBox "Take the whole folder out of the zip file first, then open this file there.", 48, "The editor did not start"
	WScript.Quit 1
End If
' 0: no window. False: this file does not wait.
shell.Run """" & here & "\app\node.exe"" """ & here & "\app\blood\app\app.js"" --icon", 0, False
