; Portable wrapper only. No installation, registry keys or shortcuts.
!include "common.nsh"
!include "LogicLib.nsh"
!searchreplace OUT_DIR "${APP_64}" "${APP_64_NAME}" ""
Icon "${MUI_ICON}"
RequestExecutionLevel user
SilentInstall silent
AutoCloseWindow true
WindowIcon off

Section
  !insertmacro check64BitAndSetRegView
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${OUT_DIR}runtime.sha256"
  File "${OUT_DIR}LunaPortCache.exe"
  ${StdUtils.GetAllParameters} $R0 0
  StrCpy $INSTDIR "$LOCALAPPDATA\LunaPort\Runtime"
  StrCmp $R0 "--self-test" 0 +2
    StrCpy $INSTDIR "$LOCALAPPDATA\LunaPort\Runtime-test"
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\LunaPortCache.exe" "$INSTDIR"' $0
  StrCmp $0 0 launch

  SetCompress off
  File /oname=runtime.7z "${APP_64}"
  SetOutPath "$PLUGINSDIR\app"
  Nsis7z::Extract "$PLUGINSDIR\runtime.7z"
  SetOutPath "$PLUGINSDIR"
  StrCpy $0 1
  ExecWait '"$PLUGINSDIR\LunaPortCache.exe" "$INSTDIR" "$PLUGINSDIR\app"' $0
  StrCmp $0 0 launch
  ; If the cache is locked or on another volume, use verified temporary files.
  StrCmp $0 2 0 failed
  StrCpy $INSTDIR "$PLUGINSDIR\app"

launch:
  SetOutPath "$INSTDIR"
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "${APP_FILENAME}").r0'
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R0' $0
  IfErrors failed
  SetErrorLevel $0
  Quit
failed:
  SetErrorLevel 6
SectionEnd
