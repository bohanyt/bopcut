' Removes the editor: this folder, and what the editor put beside the projects. It asks about the projects first.
' What lies behind a link to another folder is not the editor's: the link goes, and that folder stays as it is.
' /keep and /everything answer the questions, for a check.
Option Explicit
Dim shell, files, system, here, data, projects, answer, quiet, everything, count, one, tries, linked, told
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
here = files.GetParentFolderName(WScript.ScriptFullName)
data = shell.Environment("PROCESS")("BOPCUT_NEXT_DATA")
If data = "" Then data = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\bopcut-next"
data = files.GetAbsolutePathName(data)
projects = data & "\projects"
quiet = WScript.Arguments.Count > 0
everything = False
linked = False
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
ElseIf Not IsLink(projects) Then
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
	told = "The editor is gone."
	If files.FolderExists(projects) Then told = told & " Your projects are in" & vbCrLf & projects
	If linked Then told = told & vbCrLf & vbCrLf & "There were links to other folders. Only the links were deleted: what is in those folders is still there."
	MsgBox told, 64, "Removed"
End If

Function IsOurs(path)
	IsOurs = False
	If IsNull(path) Then Exit Function
	path = LCase(path)
	IsOurs = (Left(path, Len(here) + 5) = LCase(here & "\app\")) Or (Left(path, Len(data) + 7) = LCase(data & "\tools\"))
End Function

' Whether a folder is a link to another one (1024). One that can't be asked counts as one: it is not emptied then.
Function IsLink(path)
	Dim kind
	IsLink = True
	If Not files.FolderExists(path) Then
		IsLink = False
		Exit Function
	End If
	On Error Resume Next
	kind = files.GetFolder(path).Attributes
	If Err.Number = 0 Then IsLink = ((kind And 1024) <> 0)
	On Error GoTo 0
End Function

' Takes away the links to other folders in a folder, or itself when it is one. False when one is left.
Function TakeLinks(path)
	Dim inside, one, names, name
	TakeLinks = True
	If IsLink(path) Then
		linked = True
		' This takes a link or an empty folder, and nothing else.
		shell.Run shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\cmd.exe /d /c rmdir """ & path & """", 0, True
		TakeLinks = Not files.FolderExists(path)
		Exit Function
	End If
	Set names = CreateObject("Scripting.Dictionary")
	On Error Resume Next
	Set inside = files.GetFolder(path).SubFolders
	If Err.Number = 0 Then
		For Each one In inside
			names(one.Path) = True
		Next
	End If
	If Err.Number <> 0 Then TakeLinks = False
	On Error GoTo 0
	For Each name In names.Keys
		If Not TakeLinks(name) Then TakeLinks = False
	Next
End Function

' A file that was open a moment ago may still be held: it is tried for some seconds.
Sub RemoveFolder(path)
	Dim i
	For i = 1 To 20
		If Not files.FolderExists(path) Then Exit Sub
		If TakeLinks(path) Then
			On Error Resume Next
			files.DeleteFolder path, True
			On Error GoTo 0
		End If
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
	If IsLink(path) Then Exit Sub
	If files.GetFolder(path).Files.Count + files.GetFolder(path).SubFolders.Count > 0 Then Exit Sub
	On Error Resume Next
	files.DeleteFolder path, True
	On Error GoTo 0
End Sub
