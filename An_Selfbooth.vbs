Option Explicit

Dim fso, shell, dir, cmdFile, targetUrl
Dim maxWaitSeconds, elapsedSeconds, isRunning

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

dir = fso.GetParentFolderName(WScript.ScriptFullName)
cmdFile = fso.BuildPath(dir, "_run_server_hidden.cmd")
targetUrl = "http://localhost:4000/"
maxWaitSeconds = 20

Function IsPort4000Listening()
    Dim checkCmd, exitCode
    checkCmd = "cmd.exe /c ""netstat -ano | findstr /R /I /C:""TCP.*:4000 .*LISTENING"" >nul 2>&1"""
    exitCode = shell.Run(checkCmd, 0, True)
    IsPort4000Listening = (exitCode = 0)
End Function

If IsPort4000Listening() Then
    shell.Run targetUrl, 1, False
    WScript.Quit 0
End If

If Not fso.FileExists(cmdFile) Then
    MsgBox "Missing launcher file: _run_server_hidden.cmd", vbCritical, "Selfbooth"
    WScript.Quit 1
End If

shell.CurrentDirectory = dir
shell.Run "cmd.exe /c """"" & cmdFile & """""", 0, False

isRunning = False
For elapsedSeconds = 1 To maxWaitSeconds
    WScript.Sleep 1000
    If IsPort4000Listening() Then
        isRunning = True
        Exit For
    End If
Next

If isRunning Then
    shell.Run targetUrl, 1, False
Else
    MsgBox "Selfbooth server did not start on port 4000 within 20 seconds." & vbCrLf & _
           "Please check logs\server.log for details.", vbExclamation, "Selfbooth"
End If
