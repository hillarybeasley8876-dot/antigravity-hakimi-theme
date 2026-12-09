Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
extraArgs = ""
If WScript.Arguments.Count > 0 Then
  extraArgs = " " & WScript.Arguments(0)
End If
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & scriptDir & "\start-windows.ps1""" & extraArgs
shell.Run cmd, 0, False
