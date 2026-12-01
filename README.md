# Eplay SMP sitesi (Microsoft girişli)

Artık statik değil, küçük bir Node sunucusu. `/auth/login` hatası bu yüzden gidiyor.

## 1) Microsoft uygulaması aç (bir kere)
1. https://portal.azure.com -> "App registrations" -> New registration
2. Supported account types: **Personal Microsoft accounts only**
3. Redirect URI (Web): `https://SENIN-SITEN.onrender.com/auth/callback`
4. Overview'dan **Application (client) ID** kopyala
5. Certificates & secrets -> New client secret -> **Value** kopyala

## 2) Render'a yükle
- New -> Web Service -> bu klasörü repo olarak ver
- Build Command: (boş) | Start Command: `node server.js`
- Environment:
  - `MS_CLIENT_ID` = client ID
  - `MS_CLIENT_SECRET` = secret value
  - `SESSION_SECRET` = rastgele uzun bir yazı
  - `BASE_URL` = `https://SENIN-SITEN.onrender.com` (özel domain kullanıyorsan onu yaz)

Redirect URI ile BASE_URL aynı adresten olmalı.

## Yerelde deneme
`MS_CLIENT_ID=... MS_CLIENT_SECRET=... node server.js` -> http://localhost:3000
(Yerelde redirect URI olarak `http://localhost:3000/auth/callback` de ekle.)
