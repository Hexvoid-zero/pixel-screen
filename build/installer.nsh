; Use the existing install scope and folder when there is one matching install.
; Keep the normal scope picker for new installs or ambiguous registrations.
!ifndef BUILD_UNINSTALLER
  Var setupMessage
  !define MUI_DIRECTORYPAGE_TEXT_TOP "$setupMessage"

  !macro customInit
    StrCpy $setupMessage "Choose where to install ${PRODUCT_NAME} ${VERSION}."
    ${If} $hasPerUserInstallation != $hasPerMachineInstallation
      ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
      ${If} $0 != ""
      ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        StrCpy $setupMessage "Installed version: $0. Click Install to update ${PRODUCT_NAME} to ${VERSION} in the folder below. Your settings and reminders will be kept."
      ${EndIf}
    ${EndIf}
  !macroend

  !macro customInstallMode
    ${If} $hasPerUserInstallation == "1"
    ${AndIf} $hasPerMachineInstallation == "0"
      StrCpy $isForceCurrentInstall "1"
    ${ElseIf} $hasPerMachineInstallation == "1"
    ${AndIf} $hasPerUserInstallation == "0"
      StrCpy $isForceMachineInstall "1"
    ${EndIf}
  !macroend
!endif
