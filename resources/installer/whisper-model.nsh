; The Windows installer's speech model step (electron-builder.yml, nsis.include). It does what
; install-whisper-model.sh does on macOS and Linux: downloads the model into
; %LOCALAPPDATA%\Rolla\whisper with a progress window, checks its size and SHA-256, and only then
; moves it into place. The address, checksum and size come from whisper-model.conf.
;
; It runs when the installer starts (customInit), before any file is installed, so a failed
; download stops the installation with nothing half-installed. An update skips it (electron-updater
; runs the installer silently with --updated), and so does a reinstall that finds the model already
; there and correct. Uninstalling removes the model; an update's uninstall step leaves it.
!include LogicLib.nsh

!searchparse /file "${BUILD_RESOURCES_DIR}\installer\whisper-model.conf" "WHISPER_MODEL_FILE=" WHISPER_MODEL_FILE
!searchparse /file "${BUILD_RESOURCES_DIR}\installer\whisper-model.conf" "WHISPER_MODEL_URL=" WHISPER_MODEL_URL
!searchparse /file "${BUILD_RESOURCES_DIR}\installer\whisper-model.conf" "WHISPER_MODEL_SHA256=" WHISPER_MODEL_SHA256
!searchparse /file "${BUILD_RESOURCES_DIR}\installer\whisper-model.conf" "WHISPER_MODEL_BYTES=" WHISPER_MODEL_BYTES

!ifndef BUILD_UNINSTALLER
  ; Checks the file whose path is on the stack; leaves "ok" there, or why it is not the model.
  Function rollaCheckSpeechModel
    Exch $0
    Push $1
    Push $2
    ClearErrors
    FileOpen $1 $0 r
    ${If} ${Errors}
      StrCpy $0 "The speech model download left no file."
      Goto done
    ${EndIf}
    FileSeek $1 0 END $2
    FileClose $1
    ${If} $2 != ${WHISPER_MODEL_BYTES}
      StrCpy $0 "The speech model download stopped at $2 of ${WHISPER_MODEL_BYTES} bytes."
      Goto done
    ${EndIf}
    ; The path goes to PowerShell through the environment, so no character in it needs quoting.
    System::Call 'kernel32::SetEnvironmentVariable(t "ROLLA_SPEECH_MODEL", t r0)'
    nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "(Get-FileHash -Algorithm SHA256 -LiteralPath $$env:ROLLA_SPEECH_MODEL).Hash"'
    Pop $1
    Pop $2
    StrCpy $2 $2 64
    ; LogicLib's string comparison ignores case, and Get-FileHash answers in upper case.
    ${If} $1 != 0
    ${OrIf} $2 != "${WHISPER_MODEL_SHA256}"
      StrCpy $0 "The downloaded speech model did not match its checksum (expected ${WHISPER_MODEL_SHA256}, got $2), so it was deleted."
      Goto done
    ${EndIf}
    StrCpy $0 "ok"
    done:
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  Function rollaInstallSpeechModel
    Var /GLOBAL rollaModelDir
    Var /GLOBAL rollaModel
    Var /GLOBAL rollaDownload
    Var /GLOBAL rollaResult
    ReadEnvStr $rollaModelDir LOCALAPPDATA
    StrCpy $rollaModelDir "$rollaModelDir\Rolla\whisper"
    StrCpy $rollaModel "$rollaModelDir\${WHISPER_MODEL_FILE}"
    StrCpy $rollaDownload "$rollaModel.download"

    Push $rollaModel
    Call rollaCheckSpeechModel
    Pop $rollaResult
    ${If} $rollaResult == "ok"
      Return
    ${EndIf}

    CreateDirectory $rollaModelDir
    Delete $rollaDownload
    ${If} ${Silent}
      inetc::get /SILENT /CONNECTTIMEOUT 30 /RECEIVETIMEOUT 60 "${WHISPER_MODEL_URL}" $rollaDownload /END
    ${Else}
      inetc::get /CAPTION "Rolla: downloading the speech model" /POPUP "" /CONNECTTIMEOUT 30 /RECEIVETIMEOUT 60 "${WHISPER_MODEL_URL}" $rollaDownload /END
    ${EndIf}
    Pop $rollaResult
    ${If} $rollaResult != "OK"
      StrCpy $rollaResult "Could not download the speech model from ${WHISPER_MODEL_URL} ($rollaResult). Check the internet connection and run the installer again."
      Goto failed
    ${EndIf}

    Push $rollaDownload
    Call rollaCheckSpeechModel
    Pop $rollaResult
    ${If} $rollaResult != "ok"
      StrCpy $rollaResult "$rollaResult Run the installer again to retry."
      Goto failed
    ${EndIf}

    ClearErrors
    Delete $rollaModel
    Rename $rollaDownload $rollaModel
    ${IfNot} ${Errors}
      Return
    ${EndIf}
    StrCpy $rollaResult "Could not move the speech model into $rollaModelDir."

    failed:
    Delete $rollaDownload
    DetailPrint "Rolla: $rollaResult"
    MessageBox MB_OK|MB_ICONSTOP "Rolla could not install its speech model.$\r$\n$\r$\n$rollaResult" /SD IDOK
    SetErrorLevel 1
    Quit
  FunctionEnd
!endif

!macro customInit
  ${IfNot} ${isUpdated}
    Call rollaInstallSpeechModel
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    Push $R9
    ReadEnvStr $R9 LOCALAPPDATA
    RMDir /r "$R9\Rolla\whisper"
    ; Only removed when nothing else is in it.
    RMDir "$R9\Rolla"
    Pop $R9
  ${EndIf}
!macroend
