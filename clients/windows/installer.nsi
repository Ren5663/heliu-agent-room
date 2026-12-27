Unicode True
RequestExecutionLevel user
ManifestDPIAware true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!define PRODUCT "合流 · 桌面工作台"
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
VIAddVersionKey "ProductName" "Heliu Agent Room"
VIAddVersionKey "FileDescription" "合流 Windows ${ARCH} 桌面工作台"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Heliu Agent Room contributors"
!define MUI_WELCOMEPAGE_TITLE "安装合流桌面工作台"
!define MUI_WELCOMEPAGE_TEXT "在这台电脑上运行自己的 Agent 群聊，或连接已有的电脑和 Linux 主机。$\r$\n$\r$\n只为当前用户安装，不更改防火墙，不安装系统服务或 Agent CLI。首次打开时可在设置中安装并登录所需的 CLI。跨设备连接需要 Tailscale。$\r$\n$\r$\n如有正在运行的合流桌面工作台，请从托盘退出后继续。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Heliu.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动合流"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Function .onInit
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "需要 Windows 10 或更高版本。"
    Abort
  ${EndIf}
!if "${ARCH}" == "arm64"
  ${IfNot} ${IsNativeARM64}
    MessageBox MB_ICONSTOP "请使用适用于本机的 Windows 安装包。此版本仅用于 ARM64。"
    Abort
  ${EndIf}
!else
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "请使用适用于本机的 Windows 安装包。此版本仅用于 x64。"
    Abort
  ${EndIf}
!endif
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\HeliuLocalDesktop"
  IfFileExists "$INSTDIR\*.*" 0 ready
  IfFileExists "$INSTDIR\HeliuUninstall.exe" ready 0
  MessageBox MB_ICONSTOP "安装目录已存在，无法确认归属。请检查后再继续。"
  Abort
  ready:
FunctionEnd
!macro checkClosed
  IfFileExists "$INSTDIR\Heliu.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\Heliu.exe" a
  IfErrors 0 unlocked
    MessageBox MB_ICONSTOP "合流仍在运行或文件已锁定。请从托盘退出后再试。"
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
