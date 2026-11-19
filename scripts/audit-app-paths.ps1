$names = 'chrome','msedge','firefox','code','cursor','figma','bruno','postman','staruml','notepad','calc','winword','excel','powerpnt','obsidian','slack','discord','teams','spotify','docker','wt','powershell_ise'
foreach ($root in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths') {
  Get-ChildItem $root -ErrorAction SilentlyContinue | ForEach-Object {
    $n = $_.PSChildName -replace '\.exe$',''
    if ($names -contains $n) {
      $p = (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).'(default)'
      "{0} => {1}" -f $_.PSChildName, $p
    }
  }
}
