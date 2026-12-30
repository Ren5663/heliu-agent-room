Unicode True
RequestExecutionLevel user
ManifestDPIAware true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!define PRODUCT "$(HeliuTitle)"
!define ENTRY "Software\Microsoft\Windows\CurrentVersion\Uninstall\HeliuLocalDesktop"
!define MUI_ICON "..\..\.tmp\icons\heliu.ico"
!define MUI_UNICON "..\..\.tmp\icons\heliu.ico"
!define MUI_ABORTWARNING
Name "${PRODUCT}"
!ifdef HELIU_OUTPUT
  OutFile "${HELIU_OUTPUT}"
  !uninstfinalize '"${HELIU_RUNNER}" -NoProfile -NonInteractive -File "${HELIU_SCRIPT}" -Thumbprint ${HELIU_CERT} -InputSha256 ${HELIU_INPUT} -SignTool "${HELIU_SIGNER}" -Uninstaller "%1"' = 0
!else
  OutFile "..\..\dist\clients\Heliu-Setup-Windows-${ARCH}.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\HeliuLocalDesktop"
SetCompressor /SOLID zlib
CRCCheck force
ShowInstDetails show
VIProductVersion ${VERSION}.0
VIAddVersionKey "ProductName" "Heliu"
VIAddVersionKey "FileDescription" "Heliu Desktop for Windows ${ARCH}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Heliu contributors"
!define MUI_WELCOMEPAGE_TITLE "$(HeliuWelcome)"
!define MUI_WELCOMEPAGE_TEXT "$(HeliuIntro)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Heliu.exe"
!define MUI_FINISHPAGE_RUN_TEXT "$(HeliuLaunch)"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
LangString HeliuTitle ${LANG_SIMPCHINESE} "合流 · 桌面工作台"
LangString HeliuTitle ${LANG_ENGLISH} "Heliu Desktop"
LangString HeliuWelcome ${LANG_SIMPCHINESE} "安装合流桌面工作台"
LangString HeliuWelcome ${LANG_ENGLISH} "Install Heliu Desktop"
LangString HeliuIntro ${LANG_SIMPCHINESE} "在这台电脑上使用智能体协作，或连接已有的电脑和 Linux 主机。$\r$\n$\r$\n只为当前用户安装。安装程序不会更改防火墙，也不会安装系统服务或智能体 CLI。首次打开时可在设置中安装并登录所需的 CLI。跨设备连接需要 Tailscale。$\r$\n$\r$\n如果合流正在运行，请从托盘退出后继续。"
LangString HeliuIntro ${LANG_ENGLISH} "Work with agents on this computer or connect to a desktop or Linux host.$\r$\n$\r$\nOnly your account will get Heliu. Setup leaves the firewall unchanged and installs no system services or agent CLIs. Open Settings to install or sign in to a CLI. To connect devices, use Tailscale.$\r$\n$\r$\nIf Heliu is running, quit it from the system tray first."
LangString HeliuLaunch ${LANG_SIMPCHINESE} "启动合流"
LangString HeliuLaunch ${LANG_ENGLISH} "Open Heliu"
LangString HeliuMinimum ${LANG_SIMPCHINESE} "需要 Windows 10 或更高版本。"
LangString HeliuMinimum ${LANG_ENGLISH} "Windows 10 or later is required."
LangString HeliuArm ${LANG_SIMPCHINESE} "请使用适用于本机的 Windows 安装包。此版本仅用于 ARM64。"
LangString HeliuArm ${LANG_ENGLISH} "Choose the package for this PC. This build only supports ARM64."
LangString HeliuIntel ${LANG_SIMPCHINESE} "请使用适用于本机的 Windows 安装包。此版本仅用于 x64。"
LangString HeliuIntel ${LANG_ENGLISH} "Choose the package for this PC. This build only supports x64."
LangString HeliuDirectory ${LANG_SIMPCHINESE} "安装目录已存在，无法确认归属。请检查后再继续。"
LangString HeliuDirectory ${LANG_ENGLISH} "The destination already exists and its owner is unknown. Check the folder before continuing."
LangString HeliuLocked ${LANG_SIMPCHINESE} "合流仍在运行或文件已锁定。请从托盘退出后再试。"
LangString HeliuLocked ${LANG_ENGLISH} "Heliu is running or its files are locked. Quit from the system tray and try again."
Function .onInit
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "$(HeliuMinimum)"
    Abort
  ${EndIf}
!if "${ARCH}" == "arm64"
  ${IfNot} ${IsNativeARM64}
    MessageBox MB_ICONSTOP "$(HeliuArm)"
    Abort
  ${EndIf}
!else
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "$(HeliuIntel)"
    Abort
  ${EndIf}
!endif
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\HeliuLocalDesktop"
  IfFileExists "$INSTDIR\*.*" 0 ready
  IfFileExists "$INSTDIR\HeliuUninstall.exe" ready 0
  MessageBox MB_ICONSTOP "$(HeliuDirectory)"
  Abort
  ready:
FunctionEnd
!macro checkClosed
  IfFileExists "$INSTDIR\Heliu.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\Heliu.exe" a
  IfErrors 0 unlocked
    MessageBox MB_ICONSTOP "$(HeliuLocked)"
    Abort
  unlocked:
  FileClose $0
  done:
!macroend
Section
  !insertmacro checkClosed
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\HeliuUninstall.exe"
  File /r "${STAGE}\Heliu\*.*"
  CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\Heliu.exe"
  WriteRegStr HKCU "${ENTRY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${ENTRY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ENTRY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ENTRY}" "DisplayIcon" "$INSTDIR\Heliu.exe"
  WriteRegStr HKCU "${ENTRY}" "UninstallString" '"$INSTDIR\HeliuUninstall.exe"'
  WriteRegDWORD HKCU "${ENTRY}" "NoModify" 1
  WriteRegDWORD HKCU "${ENTRY}" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\HeliuLocalDesktop"
  !insertmacro checkClosed
  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  !include "${STAGE}\files.nsh"
  Delete "$INSTDIR\HeliuUninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${ENTRY}"
SectionEnd
