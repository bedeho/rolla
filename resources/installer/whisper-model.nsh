; The Windows installer's speech model step (electron-builder.yml, nsis.include). It does what
; install-whisper-model.sh does on macOS and Linux: downloads the model into
; %LOCALAPPDATA%\<the app's name>\whisper, checks its size and SHA-256, and only then moves it into place.
; The address, checksum and size come from whisper-model.conf. The download uses the curl.exe that
; Windows 10 (1803 and later) and 11 include, in a console window that shows its progress (hidden
; when the installer runs silently); electron-builder's NSIS has no download plugin.
;
; It runs when the person agrees to the licence (leaving the licence page, below), or for a silent
; install, which shows no pages, when the installer starts (customInit). Either way it is before any
; file is installed, so a failed download stops the installation with nothing half-installed, and
; nothing is downloaded for someone who doesn't agree. An update skips it (electron-updater runs the
; installer silently with --updated), and so does a reinstall that finds the model already there and
; correct. Uninstalling removes the model; an update's uninstall step leaves it.
; A failure is explained in a message box and, for silent installs, in %TEMP%\Rolla-install.log.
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
    ; The hash comes from .NET, not Get-FileHash: run from PowerShell 7, Windows PowerShell
    ; inherits a module path whose modules it cannot load, and then has no Get-FileHash.
    System::Call 'kernel32::SetEnvironmentVariable(t "ROLLA_SPEECH_MODEL", t r0)'
    nsExec::ExecToStack `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$file = [IO.File]::OpenRead($$env:ROLLA_SPEECH_MODEL); try { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($$file)).Replace('-', '') } finally { $$file.Dispose() }"`
    Pop $1
    Pop $2
    ${If} $1 != 0
      StrCpy $0 "Could not check the speech model's checksum: $2"
      Goto done
    ${EndIf}
    StrCpy $2 $2 64
    ; LogicLib's string comparison ignores case, and .NET answers in upper case.
    ${If} $2 != "${WHISPER_MODEL_SHA256}"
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
    Var /GLOBAL rollaCurl
    ReadEnvStr $rollaModelDir LOCALAPPDATA
    StrCpy $rollaModelDir "$rollaModelDir\${PRODUCT_NAME}\whisper"
    StrCpy $rollaModel "$rollaModelDir\${WHISPER_MODEL_FILE}"
    StrCpy $rollaDownload "$rollaModel.download"

    Push $rollaModel
    Call rollaCheckSpeechModel
    Pop $rollaResult
    ${If} $rollaResult == "ok"
      Return
    ${EndIf}

    ; The installer is 32-bit: Sysnative is the real System32 on 64-bit Windows.
    StrCpy $rollaCurl "$WINDIR\Sysnative\curl.exe"
    ${IfNot} ${FileExists} $rollaCurl
      StrCpy $rollaCurl "$SYSDIR\curl.exe"
    ${EndIf}
    ${IfNot} ${FileExists} $rollaCurl
      StrCpy $rollaResult "Installing Rolla's speech model needs curl.exe, which Windows 10 version 1803 and later include. Update Windows, then run the installer again."
      Goto failed
    ${EndIf}

    CreateDirectory $rollaModelDir
    Delete $rollaDownload
    ClearErrors
    ${If} ${Silent}
      ; curl's error, if any, is all it prints here.
      nsExec::ExecToStack '"$rollaCurl" --fail --location --silent --show-error --retry 3 --connect-timeout 30 --output "$rollaDownload" "${WHISPER_MODEL_URL}"'
      Pop $rollaResult
      Pop $rollaCurl
    ${Else}
      ExecWait '"$rollaCurl" --fail --location --progress-bar --retry 3 --connect-timeout 30 --output "$rollaDownload" "${WHISPER_MODEL_URL}"' $rollaResult
      StrCpy $rollaCurl ""
    ${EndIf}
    ${If} ${Errors}
    ${OrIf} $rollaResult != 0
      StrCpy $rollaResult "Could not download the speech model from ${WHISPER_MODEL_URL} (curl exit code $rollaResult) $rollaCurl Check the internet connection and run the installer again."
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
    FileOpen $rollaCurl "$TEMP\Rolla-install.log" a
    ${IfNot} ${Errors}
      FileSeek $rollaCurl 0 END
      FileWrite $rollaCurl "Rolla could not install its speech model. $rollaResult$\r$\n"
      FileClose $rollaCurl
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "Rolla could not install its speech model.$\r$\n$\r$\n$rollaResult" /SD IDOK
    SetErrorLevel 1
    Quit
  FunctionEnd
!endif

; The licence page: resources/installer/license.txt, written by scripts/dist.mjs from DISCLAIMER.md
; and LICENSE. electron-builder's one-click installer shows it when this macro is defined, and skips it
; for an update. Clicking I Agree leaves the page, which downloads the model.
!ifndef BUILD_UNINSTALLER
  !macro licensePage
    !define MUI_PAGE_CUSTOMFUNCTION_LEAVE rollaLicenseAgreed
    !insertmacro MUI_PAGE_LICENSE "${BUILD_RESOURCES_DIR}\installer\license.txt"
  !macroend

  Function rollaLicenseAgreed
    Call rollaInstallSpeechModel
  FunctionEnd
!endif

!macro customInit
  ${IfNot} ${isUpdated}
  ${AndIf} ${Silent}
    Call rollaInstallSpeechModel
  ${EndIf}
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    Push $R9
    ReadEnvStr $R9 LOCALAPPDATA
    RMDir /r "$R9\${PRODUCT_NAME}\whisper"
    ; Only removed when nothing else is in it.
    RMDir "$R9\${PRODUCT_NAME}"
    Pop $R9
  ${EndIf}
!macroend
