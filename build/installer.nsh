; 某些 Windows 环境的 32 位 PowerShell/.NET CLR 会在 Get-CimInstance
; 编译阶段触发 0xc0000005。安装、升级和卸载均使用 nsProcess 原生插件
; 检测 TRACE，避免启动 PowerShell。
; 安装向导可选界面语言：English（默认）+ 简体中文。
; 本文件在 electron-builder 主脚本里被 include 的位置可能早于 MUI 初始化，
; 因此显式引入 MUI2（其 include guard 保证重复包含无副作用）。
!include "MUI2.nsh"
!include "StrFunc.nsh"
!include "nsProcess.nsh"
!include "nsDialogs.nsh"

!define TRACE_IN_PLACE_UPGRADE
!macro customHeader
  LangString traceExtractionFailed ${LANG_ENGLISH} "Could not extract TRACE installation files. Download the installer again and check free space on the installation and Windows temporary drives."
  LangString traceExtractionFailed ${LANG_SIMPCHINESE} "无法解压 TRACE 安装文件。请重新获取安装包，并检查安装盘和 Windows 临时目录所在磁盘的剩余空间。"
  LangString traceInstallWriteFailed ${LANG_ENGLISH} "Could not write TRACE files to the installation folder. Check write permissions, free space, and whether another process has locked the files."
  LangString traceInstallWriteFailed ${LANG_SIMPCHINESE} "无法将 TRACE 文件写入以下安装目录。请检查写入权限、磁盘剩余空间，或是否有其他程序占用安装文件。"
!macroend

Var TRACE_LANG_DIALOG
Var TRACE_LANG_COMBO

; 安装语言选择页（nsDialogs 自绘，避开 MUI_LANGDLL_DISPLAY 的注册顺序限制）。
; 下拉框两项：English（默认，索引 0）/ 简体中文（索引 1）。
Function traceLanguagePage
  ; 提权内层再次进入时，外层已写入过选择文件：直接跳过，避免安装向导跑两遍
  IfFileExists "$TEMP\trace-locale-choice.txt" 0 +2
    Return
  !insertmacro MUI_HEADER_TEXT "Choose installation language / 选择安装语言" "Select the language used by TRACE after installation."
  nsDialogs::Create 1018
  Pop $TRACE_LANG_DIALOG
  ${If} $TRACE_LANG_DIALOG == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "Interface language / 界面语言："
  Pop $R7
  ${NSD_CreateComboBox} 0 28u 100% 26u ""
  Pop $TRACE_LANG_COMBO
  ${NSD_CB_AddString} $TRACE_LANG_COMBO "English (default)"
  ${NSD_CB_AddString} $TRACE_LANG_COMBO "简体中文"
  ; 用 NSD 自带的 SelectString 按文本选中默认项（比 SendMessage 更稳）
  ${NSD_CB_SelectString} $TRACE_LANG_COMBO "English (default)"
  nsDialogs::Show
FunctionEnd

Function traceLanguagePageLeave
  ; 把选择（0/1）写入临时文件，供提权内层的 customInstall 读取（内层是新进程，变量不共享）
  SendMessage $TRACE_LANG_COMBO 0x0147 0 0 $R6  ; CB_GETCURSEL
  FileOpen $R0 "$TEMP\trace-locale-choice.txt" w
  FileWrite $R0 "$R6"
  FileClose $R0
FunctionEnd

Page custom traceLanguagePage traceLanguagePageLeave
!ifdef BUILD_UNINSTALLER
  ${UnStrRep}
!else
  ${StrRep}
!endif

!macro traceStopBundledProcessesAt ROOT_VAR LABEL_SUFFIX
  ; dsh 使用 shell + node-pty，退出异常时可能残留 node.exe、OpenConsole.exe
  ; 或 rg.exe。只清理已登记安装目录下 app.asar.unpacked\vendor 子树中的
  ; 可执行文件，不会影响系统 Node、其他 OpenConsole 或其他软件的 rg。
  StrCmp "${ROOT_VAR}" "" trace_vendor_cleanup_done_${LABEL_SUFFIX}
  StrCpy $R9 "${ROOT_VAR}\resources\app.asar.unpacked\vendor\%"
  !ifdef BUILD_UNINSTALLER
    ${UnStrRep} $R9 "$R9" "\" "\\"
  !else
    ${StrRep} $R9 "$R9" "\" "\\"
  !endif
  IfFileExists "$SYSDIR\wbem\WMIC.exe" 0 trace_vendor_cleanup_done_${LABEL_SUFFIX}
  DetailPrint "Closing bundled TRACE tool processes under ${ROOT_VAR}..."
  nsExec::Exec `"$SYSDIR\wbem\WMIC.exe" process where "ExecutablePath like '$R9'" call terminate`
  Pop $R0
  Sleep 1000
  trace_vendor_cleanup_done_${LABEL_SUFFIX}:
!macroend

!macro traceStopAllBundledProcesses
  ; 同时读取当前用户、所有用户和本次目标目录。这样旧版安装在另一种
  ; 安装模式/目录时也能先释放文件锁，再进入旧版卸载或覆盖复制。
  ReadRegStr $R8 HKEY_LOCAL_MACHINE "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  !insertmacro traceStopBundledProcessesAt $R8 machine
  ReadRegStr $R8 HKEY_CURRENT_USER "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  !insertmacro traceStopBundledProcessesAt $R8 user
  !insertmacro traceStopBundledProcessesAt $INSTDIR target
!macroend

!macro customInit
  !ifndef BUILD_UNINSTALLER
    ; Preserve the upgrade GUID, but do not keep the legacy folder as the new
    ; installation default. The directory page still allows an explicit choice.
    ${GetFileName} "$INSTDIR" $R7
    ${If} $R7 == "HPClaw"
      ${GetParent} "$INSTDIR" $R8
      StrCpy $INSTDIR "$R8\TRACE"
    ${ElseIf} $R7 == "HPClaw Competition"
      ${GetParent} "$INSTDIR" $R8
      StrCpy $INSTDIR "$R8\TRACE Competition"
    ${EndIf}
    ${If} ${UAC_IsInnerInstance}
      !insertmacro customCheckAppRunning
    ${EndIf}
  !endif
!macroend

; The selected wizard language seeds the first launch. Silent online updates
; preserve it; explicit in-app preferences live in userData and take priority.
; v0.5.25 起安装向导第一页是自绘语言选择页（nsDialogs，默认 English），
; 选择以 0/1 索引写入 $TEMP\trace-locale-choice.txt（0=English，1=简体中文）；
; 本宏优先读它，读不到时回退系统区域设置。
!macro customInstall
  ${IfNot} ${Silent}
    ; 读取向导选择（若存在），用完即删，避免影响下次安装
    StrCpy $R6 ""
    ClearErrors
    FileOpen $R1 "$TEMP\trace-locale-choice.txt" r
    IfErrors trace_locale_read_done
    FileRead $R1 $R6
    FileClose $R1
    Delete "$TEMP\trace-locale-choice.txt"
    trace_locale_read_done:
    FileOpen $R0 "$INSTDIR\trace-install-locale.json" w
    ${If} $R6 == "1"
      FileWrite $R0 '{$\"locale$\":$\"zh-CN$\"}'
    ${ElseIf} $R6 == "0"
      FileWrite $R0 '{$\"locale$\":$\"en-US$\"}'
    ${ElseIf} $LANGUAGE == 2052
    ${OrIf} $LANGUAGE == 3076
    ${OrIf} $LANGUAGE == 4100
    ${OrIf} $LANGUAGE == 5124
    ${OrIf} $LANGUAGE == 1028
      FileWrite $R0 '{$\"locale$\":$\"zh-CN$\"}'
    ${Else}
      FileWrite $R0 '{$\"locale$\":$\"en-US$\"}'
    ${EndIf}
    FileClose $R0
  ${EndIf}
!macroend

; tasklist can return exit code 0 even when the image is absent. Match the
; first CSV field, which is invariant across Windows display languages.
!macro traceProcessRunning EXE_NAME OUT_VAR
  ${DisableX64FSRedirection}
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq ${EXE_NAME}" /FO CSV /NH'
  ${EnableX64FSRedirection}
  Pop $R2
  Pop $R3
  StrCpy ${OUT_VAR} 0
  StrLen $R4 '$\"${EXE_NAME}$\",'
  StrCpy $R3 $R3 $R4
  StrCmp $R3 '$\"${EXE_NAME}$\",' 0 +2
    StrCpy ${OUT_VAR} 1
!macroend

!macro traceStopApplication EXE_NAME LABEL_SUFFIX
  trace_process_check_${LABEL_SUFFIX}:
    !insertmacro traceProcessRunning "${EXE_NAME}" $R0
    StrCmp $R0 0 trace_process_closed_${LABEL_SUFFIX}

    DetailPrint "Closing ${EXE_NAME} before installation..."
    ${nsProcess::CloseProcess} "${EXE_NAME}" $R0
    Sleep 1200
    !insertmacro traceProcessRunning "${EXE_NAME}" $R0
    StrCmp $R0 0 trace_process_closed_${LABEL_SUFFIX}

    nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM "${EXE_NAME}"'
    Pop $R2
    Sleep 1000
    !insertmacro traceProcessRunning "${EXE_NAME}" $R0
    StrCmp $R0 0 trace_process_closed_${LABEL_SUFFIX}

    ${IfNot} ${Silent}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY trace_process_check_${LABEL_SUFFIX}
    ${EndIf}
    ${nsProcess::Unload}
    SetErrorLevel 1
    Quit

  trace_process_closed_${LABEL_SUFFIX}:
!macroend

!macro customCheckAppRunning
  !if "${APP_EXECUTABLE_FILENAME}" == "TRACE Competition.exe"
    !insertmacro traceStopApplication "HPClaw Competition.exe" legacy_competition
  !else
    !insertmacro traceStopApplication "HPClaw.exe" legacy_standard
  !endif
  !insertmacro traceStopApplication "${APP_EXECUTABLE_FILENAME}" current
  ${nsProcess::Unload}
  !insertmacro traceStopAllBundledProcesses
!macroend
