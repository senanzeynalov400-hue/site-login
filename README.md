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

## Kayıtlı hesaplar, günlük ödül, elmasla rütbe
- Siteye Microsoft/Xbox ile giren her hesap (XUID ile) ilk girişte otomatik kaydedilir. Elmaslar, seri ve aldığı ürünler hesapta tutulur; aynı hesapla her cihazdan aynı bakiye görünür.
- Veri `DATA_DIR/accounts.json` dosyasında durur (varsayılan `./data`). **Render'da disk her deploy'da silinir**: Render'da bir *Disk* bağla (ör. `/var/data`) ve `DATA_DIR=/var/data` yaz, yoksa hesaplar sıfırlanır.
- `SESSION_SECRET` mutlaka uzun rastgele bir değer olmalı. Tahmin edilirse çerez taklit edilip elmas kazanılabilir.
- Günlük ödül: 7 günlük döngü, Türkiye saatine göre günde bir kez. Ödüller `server.js` içindeki `DAILY_REWARDS` listesinde.
- Rütbeler (VIP, VIP+, MVP, MVP+) elmasla alınır. Fiyatlar `server.js` içindeki `RANKS` listesinde (sitedeki kartların yazısı/ayrıcalıkları ise `index.html` içindeki `RK` listesinde). Üst rütbeye geçerken eski rütbenin fiyatı düşülür.
- Rütbe şimdilik hesaba kaydedilir; oyunda uygulayan sistem ayrıca bağlanmalı.
