; Installer LockIn — dibuat dengan NSIS (makensis), tanpa electron-builder
; supaya tidak tersangkut antivirus saat menyalin d3dcompiler_47.dll.
Unicode true
!include "MUI2.nsh"

Name "LockIn"
OutFile "..\dist-exe\LockIn-Setup-Juri.exe"
InstallDir "$LOCALAPPDATA\LockIn"
InstallDirRegKey HKCU "Software\LockIn" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_ICON "..\electron\assets\icon.ico"
!define MUI_UNICON "..\electron\assets\icon.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

VIProductVersion "0.2.0.0"
VIAddVersionKey "ProductName" "LockIn"
VIAddVersionKey "CompanyName" "LockIn"
VIAddVersionKey "FileDescription" "LockIn Installer"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 LockIn"
VIAddVersionKey "FileVersion" "0.2.0.0"
VIAddVersionKey "ProductVersion" "0.2.0"

Section "LockIn" SecMain
  ; Hentikan proses LockIn yang sedang berjalan agar pembaruan diam-diam tidak gagal terkunci file.
  nsExec::ExecToLog 'taskkill /F /IM LockIn.exe /T'
  Sleep 500

  SetOutPath "$INSTDIR"
  ; Bersihkan sisa build lama: chunk .next yang tertinggal membuat browser
  ; memanggil Server Action yang sudah tidak ada (tombol diam di "Memeriksa...").
  RMDir /r "$INSTDIR\resources\app\.next"
  RMDir /r "$INSTDIR\resources\app\electron"
  RMDir /r "$INSTDIR\resources\app\public"
  File /r "..\dist-exe\LockIn-hosted\*.*"

  WriteRegStr HKCU "Software\LockIn" "InstallDir" "$INSTDIR"
  Delete "$DESKTOP\LockIn.lnk"
  CreateShortCut "$DESKTOP\LockIn.lnk" "$INSTDIR\LockIn.exe" "" "$INSTDIR\lockin-app.ico" 0
  CreateDirectory "$SMPROGRAMS\LockIn"
  Delete "$SMPROGRAMS\LockIn\LockIn.lnk"
  Delete "$SMPROGRAMS\LockIn\Uninstall.lnk"
  CreateShortCut "$SMPROGRAMS\LockIn\LockIn.lnk" "$INSTDIR\LockIn.exe" "" "$INSTDIR\lockin-app.ico" 0
  CreateShortCut "$SMPROGRAMS\LockIn\Uninstall.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Segarkan cache ikon Windows Shell agar ikon LockIn tampil langsung di desktop & Start Menu.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /F /IM LockIn.exe /T'
  Sleep 500

  Delete "$DESKTOP\LockIn.lnk"
  Delete "$SMPROGRAMS\LockIn\LockIn.lnk"
  Delete "$SMPROGRAMS\LockIn\Uninstall.lnk"
  RMDir "$SMPROGRAMS\LockIn"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\LockIn"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
SectionEnd
