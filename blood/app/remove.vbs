' Removes the editor: this folder, and what the editor put beside the projects. It asks about the projects first.
' /keep and /everything answer the questions, for a check.
Option Explicit
Dim shell, files, system, here, data, projects, answer, quiet, everything, count, one, tries
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
here = files.GetParentFolderName(WScript.ScriptFullName)
data = shell.Environment("PROCESS")("BOPCUT_NEXT_DATA")
If data = "" Then data = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\bopcut-next"
data = files.GetAbsolutePathName(data)
projects = data & "\projects"
quiet = WScript.Arguments.Count > 0
everything = False
If quiet Then everything = (WScript.Arguments(0) = "/everything")

If Not files.FileExists(here & "\app\blood\app\app.js") Then
	If Not quiet Then MsgBox "The editor is not in this folder.", 48, "Nothing was removed"
	WScript.Quit 1
End If

If Not quiet Then
	If MsgBox("Remove the editor from this computer?" & vbCrLf & vbCrLf & here, 4 + 32, "Remove the editor") <> 6 Then WScript.Quit 0
	count = 0
	If files.FolderExists(projects) Then
		For Each one In files.GetFolder(projects).SubFolders
			If Left(one.Name, 1) <> "." Then count = count + 1
		Next
	End If
	If count > 0 Then
		' 256: the second button, No, is the one that Enter presses.
		answer = MsgBox("Delete your projects too? There are " & count & ", in" & vbCrLf & projects & vbCrLf & vbCrLf & "Yes: they are gone for good, with the files in them." & vbCrLf & "No: they stay there.", 3 + 48 + 256, "Your projects")
		If answer = 2 Then WScript.Quit 0
		everything = (answer = 6)
	End If
End If

' What runs from here ends first. Every step of a project is on the disk since it was made.
Set system = GetObject("winmgmts:\\.\root\cimv2")
For tries = 1 To 40
	count = 0
	For Each one In system.ExecQuery("SELECT * FROM Win32_Process WHERE Name='node.exe' OR Name='ffmpeg.exe' OR Name='ffprobe.exe' OR Name='yt-dlp.exe'")
		If IsOurs(one.ExecutablePath) Then
			count = count + 1
			one.Terminate
		End If
	Next
	If count = 0 And tries > 1 Then Exit For
	WScript.Sleep 250
Next

' Only what the editor made: another file somebody put here stays, and so does its folder.
RemoveFolder data & "\tools"
RemoveFile data & "\log.txt"
RemoveFile data & "\log.txt.old"
RemoveFile data & "\port"
If everything Then
	RemoveFolder projects
Else
	For Each one In Array(".models", ".fetch")
		RemoveFolder projects & "\" & one
	Next
End If
RemoveEmpty projects
RemoveEmpty data
RemoveFolder here & "\app"
RemoveFile here & "\README.txt"
RemoveFile here & "\Open the editor.vbs"

If files.FolderExists(here & "\app") Then
	If Not quiet Then MsgBox "A part of it is in use. Close the editor and what shows this folder, then open this file again.", 48, "Not all of it was removed"
	WScript.Quit 1
End If
RemoveFile WScript.ScriptFullName
shell.CurrentDirectory = files.GetParentFolderName(here)
RemoveEmpty here
If Not quiet Then
	If files.FolderExists(projects) Then
		MsgBox "The editor is gone. Your projects are in" & vbCrLf & projects, 64, "Removed"
	Else
		MsgBox "The editor is gone.", 64, "Removed"
	End If
End If

Function IsOurs(path)
	IsOurs = False
	If IsNull(path) Then Exit Function
	path = LCase(path)
	IsOurs = (Left(path, Len(here) + 5) = LCase(here & "\app\")) Or (Left(path, Len(data) + 7) = LCase(data & "\tools\"))
End Function

' A file that was open a moment ago may still be held: it is tried for some seconds.
Sub RemoveFolder(path)
	Dim i
	For i = 1 To 20
		If Not files.FolderExists(path) Then Exit Sub
		On Error Resume Next
		files.DeleteFolder path, True
		On Error GoTo 0
		If files.FolderExists(path) Then WScript.Sleep 250
	Next
End Sub

Sub RemoveFile(path)
	Dim i
	For i = 1 To 20
		If Not files.FileExists(path) Then Exit Sub
		On Error Resume Next
		files.DeleteFile path, True
		On Error GoTo 0
		If files.FileExists(path) Then WScript.Sleep 250
	Next
End Sub

Sub RemoveEmpty(path)
	If Not files.FolderExists(path) Then Exit Sub
	If files.GetFolder(path).Files.Count + files.GetFolder(path).SubFolders.Count > 0 Then Exit Sub
	On Error Resume Next
	files.DeleteFolder path, True
	On Error GoTo 0
End Sub
