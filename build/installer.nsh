!macro customInstall
  CreateShortCut "$SMPROGRAMS\卸载 Casepet.lnk" "$INSTDIR\${UNINSTALL_FILENAME}"
  ; 清理旧版 UTTU 桌宠遗留的快捷方式
  Delete "$DESKTOP\UTTU 桌宠.lnk"
  Delete "$SMPROGRAMS\UTTU 桌宠.lnk"
  Delete "$SMPROGRAMS\卸载 UTTU Desktop Pet.lnk"
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\卸载 Casepet.lnk"
!macroend
