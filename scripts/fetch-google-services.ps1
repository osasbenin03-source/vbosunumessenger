$p = "$env:USERPROFILE\.config\configstore\firebase-tools.json"
$j = Get-Content $p -Raw | ConvertFrom-Json
$token = $j.tokens.access_token

$raw = curl.exe --silent `
  -H "Authorization: Bearer $token" `
  "https://firebase.googleapis.com/v1beta1/projects/ja-messenger-a4d4b/androidApps/1:831386733039:android:66a79c99cf0fd77d8d8e1a/config"

$parsed = $raw | ConvertFrom-Json
$b64 = $parsed.configFileContents
$bytes = [System.Convert]::FromBase64String($b64)
$json = [System.Text.Encoding]::UTF8.GetString($bytes)

$json | Out-File -FilePath "d:\wireless whatsapp\google-services.json" -Encoding utf8 -NoNewline
Write-Host "Done. Contents:"
Write-Host $json
