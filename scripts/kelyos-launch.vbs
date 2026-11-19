' KELYOS — lance scripts\launch.ts (Next.js + migrations + sidecars vocaux)
' en mode totalement masqué (style 0). launch.ts ouvre ensuite le navigateur
' sur Kelyos : le Boot cinématique intégré EST le lanceur — aucune fenêtre
' console, aucune page intermédiaire. Journal : logs\ (via launch.ts).
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
nodeModules = root & "\node_modules"
If Not fso.FolderExists(nodeModules & "\tsx\dist\cli.mjs") Then
  ' tsx absent (dépendances non installées) : repli npm run launch, masqué aussi.
  CreateObject("WScript.Shell").Run "cmd /c cd /d """ & root & """ && npm run launch", 0, False
Else
  CreateObject("WScript.Shell").Run "node """ & nodeModules & "\tsx\dist\cli.mjs"" """ & root & "\scripts\launch.ts""", 0, False
End If
