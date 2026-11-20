; Installer LockIn — dibuat dengan NSIS (makensis), tanpa electron-builder
; supaya tidak tersangkut antivirus saat menyalin d3dcompiler_47.dll.
Unicode true
!include "MUI2.nsh"

Name "LockIn"
OutFile "E:\WAICY_LockIn\dist-exe\LockIn-Setup.exe"
InstallDir "$LOCALAPPDATA\LockIn"
InstallDirRegKey HKCU "Software\LockIn" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Indonesian"

Section "LockIn" SecMain
  SetOutPath "$INSTDIR"
  ; Bersihkan sisa build lama: chunk .next yang tertinggal membuat browser
  ; memanggil Server Action yang sudah tidak ada (tombol diam di "Memeriksa...").
  RMDir /r "$INSTDIR\resources\app\.next"
  RMDir /r "$INSTDIR\resources\app\electron"
  RMDir /r "$INSTDIR\resources\app\public"
  File /r "E:\WAICY_LockIn\dist-exe\LockIn\*.*"

  WriteRegStr HKCU "Software\LockIn" "InstallDir" "$INSTDIR"
  CreateShortcut "$DESKTOP\LockIn.lnk" "$INSTDIR\LockIn.exe"
  CreateDirectory "$SMPROGRAMS\LockIn"
  CreateShortcut "$SMPROGRAMS\LockIn\LockIn.lnk" "$INSTDIR\LockIn.exe"
  CreateShortcut "$SMPROGRAMS\LockIn\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\LockIn.lnk"
  Delete "$SMPROGRAMS\LockIn\LockIn.lnk"
  Delete "$SMPROGRAMS\LockIn\Uninstall.lnk"
  RMDir "$SMPROGRAMS\LockIn"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\LockIn"
SectionEnd
