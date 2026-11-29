; Render controls at the system DPI instead of letting Windows stretch the whole wizard.
ManifestDPIAware true

; Textos de la edicion (Santacruz o generica): build/marca.nsh o build-generico/marca.nsh.
!include "${BUILD_RESOURCES_DIR}\marca.nsh"

!define MUI_BGCOLOR "1E1B18"
!define MUI_TEXTCOLOR "EDDFCA"
!define MUI_INSTFILESPAGE_COLORS "EDDFCA 141210"
!define MUI_FINISHPAGE_TITLE "Tu POS esta listo"
!define MUI_FINISHPAGE_TEXT "${MARCA_TEXTO} se instalo correctamente.$\r$\n$\r$\nYa puedes iniciar sesion con tu cuenta habitual. Encontraras el acceso directo en tu escritorio y en el menu Inicio."
!define MUI_FINISHPAGE_RUN_TEXT "Abrir ${MARCA_TEXTO}"
!define MUI_ABORTWARNING
!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT PosGuiInit
!endif

!macro customPageAfterChangeDir
  Page custom PosModoCrear PosModoSalir
  !define MUI_PAGE_HEADER_TEXT "Preparando tu punto de venta"
  !define MUI_PAGE_HEADER_SUBTEXT "${MARCA_PIE}  /  Instalacion de escritorio"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW PosInstallationShow
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION StartApp
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW PosFinishShow
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customInit
  ; Detiene la base de la caja local antes de actualizar: si el instalador cerrara el POS a la fuerza,
  ; PostgreSQL quedaria corriendo desde la carpeta vieja y la base dejaria de aceptar conexiones.
  ReadEnvStr $0 APPDATA
  ${If} ${FileExists} "$0\${APP_PACKAGE_NAME}\local\pgdata\postmaster.pid"
  ${AndIf} ${FileExists} "$INSTDIR\resources\postgres\bin\pg_ctl.exe"
    nsExec::Exec '"$INSTDIR\resources\postgres\bin\pg_ctl.exe" stop -D "$0\${APP_PACKAGE_NAME}\local\pgdata" -m fast -w -t 60'
    Pop $1
  ${EndIf}
!macroend

!macro customInstall
  ; Las actualizaciones automaticas no tocan el modo: la app conserva el que ya tenia.
  ${ifNot} ${isUpdated}
    ${if} $PosModo != "local"
      StrCpy $PosModo "nube"
    ${endif}
    FileOpen $0 "$INSTDIR\resources\modo-instalacion.txt" w
    FileWrite $0 $PosModo
    !ifdef POS_GENERICO
      ; Linea 2: servidor en la nube del cliente (solo en la edicion generica).
      ${if} $PosModo == "nube"
        FileWrite $0 "$\r$\n$PosServidor"
      ${endif}
    !endif
    FileClose $0
  ${endif}
!macroend

!macro customHeader
  BrandingText "${MARCA_PIE}  |  POS"
  SetFont "Segoe UI" 9

  !ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh
  Var PosModo
  Var PosRadioNube
  Var PosRadioLocal
  !ifdef POS_GENERICO
  Var PosServidor
  Var PosCampoServidor
  !endif
  Function PosGuiInit
    SetCtlColors $HWNDPARENT EDDFCA 1E1B18
    GetDlgItem $0 $HWNDPARENT 1028
    SetCtlColors $0 B0A89E 1E1B18
  FunctionEnd

  Function PosInstallationShow
    FindWindow $0 "#32770" "" $HWNDPARENT
    GetDlgItem $1 $0 1004
    System::Call 'uxtheme::SetWindowTheme(p r1, w "", w "")'
    SendMessage $1 0x409 0 0x002636E1
    SendMessage $1 0x2001 0 0x00181214
    SetCtlColors $0 EDDFCA 1E1B18
    GetDlgItem $1 $0 1006
    SetCtlColors $1 EDDFCA 1E1B18
    GetDlgItem $1 $0 1016
    SetCtlColors $1 EDDFCA 141210
  FunctionEnd

  Function PosFinishShow
    System::Call 'uxtheme::SetWindowTheme(p$mui.FinishPage.Run, w "", w "")'
    SetCtlColors $mui.FinishPage.Run FFFFFF 1E1B18
  FunctionEnd

  ; Pregunta si esta caja trabaja con la base de la nube o con una base de datos local nueva.
  Function PosModoCrear
    ${if} ${isUpdated}
      Abort
    ${endif}
    !insertmacro MUI_HEADER_TEXT "Tipo de caja" "Elige donde se guardan las ventas de este equipo"
    nsDialogs::Create 1018
    Pop $0
    SetCtlColors $0 EDDFCA 1E1B18
    ${NSD_CreateLabel} 0 0 100% 24u "Esta caja va a trabajar con:"
    Pop $1
    SetCtlColors $1 EDDFCA 1E1B18
    !ifdef POS_GENERICO
    ${NSD_CreateRadioButton} 10u 28u 100% 14u "Base de datos en la NUBE (tu servidor, requiere internet)"
    Pop $PosRadioNube
    SetCtlColors $PosRadioNube EDDFCA 1E1B18
    ${NSD_CreateLabel} 24u 43u 32% 12u "Direccion del servidor:"
    Pop $1
    SetCtlColors $1 B0A89E 1E1B18
    ${NSD_CreateText} 36% 41u 60% 13u "$PosServidor"
    Pop $PosCampoServidor
    !else
    ${NSD_CreateRadioButton} 10u 28u 100% 14u "Base de datos en la NUBE (la actual de los restaurantes, requiere internet)"
    Pop $PosRadioNube
    SetCtlColors $PosRadioNube EDDFCA 1E1B18
    ${NSD_CreateLabel} 24u 42u 90% 20u "Recomendado para las cajas de siempre."
    Pop $1
    SetCtlColors $1 B0A89E 1E1B18
    !endif
    ${NSD_CreateRadioButton} 10u 68u 100% 14u "Base de datos LOCAL nueva en este equipo (sin internet, para eventos)"
    Pop $PosRadioLocal
    SetCtlColors $PosRadioLocal EDDFCA 1E1B18
    ${NSD_CreateLabel} 24u 82u 90% 30u "Instala PostgreSQL dentro del POS con una base vacia y aparte. Usuario: admin  /  Clave: admin123. Los productos se cargan en esta caja."
    Pop $1
    SetCtlColors $1 B0A89E 1E1B18
    ${if} $PosModo == "local"
      ${NSD_Check} $PosRadioLocal
    ${else}
      ${NSD_Check} $PosRadioNube
    ${endif}
    nsDialogs::Show
  FunctionEnd

  Function PosModoSalir
    ${NSD_GetState} $PosRadioLocal $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $PosModo "local"
    ${else}
      StrCpy $PosModo "nube"
    ${endif}
    !ifdef POS_GENERICO
      ${NSD_GetText} $PosCampoServidor $PosServidor
      ${if} $PosModo == "nube"
      ${andIf} $PosServidor == ""
        MessageBox MB_ICONEXCLAMATION|MB_OK "Escribe la direccion del servidor en la nube (ej. pos.miempresa.com) o elige la base de datos LOCAL."
        Abort
      ${endif}
    !endif
  FunctionEnd
  !endif
!macroend
