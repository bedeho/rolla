; Rolla's own step in the Windows installer (electron-builder.yml, nsis.include).
;
; Rolla 0.3.15 and older downloaded the speech model into %LOCALAPPDATA%\<the app's name>\whisper when
; they were installed. Rolla now carries the model inside, so once the new version is in place, that
; copy (465 MB) is deleted: nothing uses it any more, and nothing else would ever remove it.
!macro customInstall
  Push $R9
  ReadEnvStr $R9 LOCALAPPDATA
  ${If} $R9 != ""
    RMDir /r "$R9\${PRODUCT_NAME}\whisper"
    ; Only removed when nothing else is in it.
    RMDir "$R9\${PRODUCT_NAME}"
  ${EndIf}
  Pop $R9
!macroend
