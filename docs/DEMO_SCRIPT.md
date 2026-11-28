# StockSync — 60 Saniyelik Portfolyo Demo Senaryosu

GitHub README'si ve LinkedIn paylaşımı için kayıt planı. Amaç tek bir videoda şunu kanıtlamak:
**çevrimdışı yapılan stok işlemleri anında yerelde görünür, internet gelince hatasız senkronize olur ve sunucu tarafı da (düşük stok raporu + bildirim) bunu doğrular.**

> Uygulama arayüzü İngilizcedir; aşağıdaki **kalın** ekran/buton adları uygulamada göründüğü gibidir.

---

## 1. Kayıttan önce kurulum (bir kez)

> ⚠️ **Gerçek bir Firebase projesi gerekir** (ücretsiz Spark planı yeterli). Mobil uygulama Firebase Auth **emülatörüne** bağlanmaz; emülatörle giriş yapılamaz. "Demo Staff" oturumu ise sunucuyla hiç konuşmadığı için senkronizasyonu, sunucu kontrolünü ve bildirimi gösteremez.

### 1.1 Firebase Console
1. Yeni proje oluştur → **Authentication** → *Email/Password*'ü aç → bir kullanıcı ekle (ör. `demo@stocksync.app`).
2. **Firestore Database** oluştur.
3. *Project settings → Service accounts → Generate new private key* (API için).
4. *Project settings → General → Web app* ekle (mobil config değerleri için).

### 1.2 Kural ve indeksleri yükle
Düşük stok raporu, gerçek Firestore'da `stock_movements (item_id, client_created_at)` bileşik indeksine ihtiyaç duyar:
```powershell
npx firebase-tools deploy --only firestore:rules,firestore:indexes --project <proje-id>
```
İndeksin oluşması birkaç dakika sürebilir (Console → Firestore → Indexes'te "Enabled" olmalı).

### 1.3 `.env` dosyaları
`apps/api/.env` (`.env.example`'dan kopyala):
```env
PORT=4000
FIREBASE_PROJECT_ID=<proje-id>
FIREBASE_CLIENT_EMAIL=<service-account-email>
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
LOW_STOCK_ALERTS=log   # bildirim tetiği API terminalinde görünsün diye
```
`apps/mobile/.env`:
```env
# Android emülatörü: 10.0.2.2 · Fiziksel telefon: bilgisayarın LAN IP'si (ör. 192.168.1.20)
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000/api/v1
EXPO_PUBLIC_FIREBASE_API_KEY=...
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=<proje-id>.firebaseapp.com
EXPO_PUBLIC_FIREBASE_PROJECT_ID=<proje-id>
EXPO_PUBLIC_FIREBASE_APP_ID=...
```

### 1.4 Demo verisi ve çalıştırma
```powershell
corepack enable pnpm                       # pnpm PATH'te yoksa, bir kez
pnpm install
pnpm --filter api seed:demo -- --yes       # 15 ürün + 7 günlük geçmiş (tekrar çalıştırmak güvenli)
pnpm --filter api dev                      # Terminal 1 — API
pnpm --filter mobile start                 # Terminal 2 — Expo (a = Android emülatörü)
```

### 1.5 Uygulamada hazırlık
1. Kullanıcıyla giriş yap → **Sync** sekmesi → **Sync now** → **Stock** sekmesinde 15 ürün görünmeli.
2. **Settings → Appearance → Dark** (videoda daha iyi görünür).
3. **Simulate offline mode** kapalı olsun.
4. Ekranı ikiye böl: solda telefon/emülatör, sağda **API terminali** (Terminal 1).

### 1.6 Kullanılacak ürünler

| SKU | Ürün | Barkod (EAN-13) | Stok | Min. | Videodaki rolü |
| :--- | :--- | :--- | ---: | ---: | :--- |
| `SAF-0630` | Hi-vis vest | `8690001630027` | 18 | 10 | −10 → 8: eşiğin altına iner, **bildirim tetiklenir** |
| `ELK-0042` | Copper cable 2.5 mm² | `8690001042011` | 64 | 20 | −5 → 59: normal satış |

> Fiziksel telefonla kamerayı göstermek istersen bu iki barkodu bir barkod üreticisiyle yazdır/ekranda göster. Emülatörde **Type SKU or barcode** ile SKU yazmak yeterli.

---

## 2. Çekim akışı (60 sn)

| Süre | Yapılacak | Ekranda görünen |
| :--- | :--- | :--- |
| **0–6 sn** | **Stock** sekmesinde listeyi yavaşça kaydır | 15 ürün, stok çubukları; üst bantta **Synced** |
| **6–10 sn** | **Settings → Simulate offline mode** anahtarını aç | Bant turuncu **Offline** etiketine döner, "Simulated offline on" bildirimi |
| **10–17 sn** | **Scan** → **Type SKU or barcode** → `SAF-0630` → **Find item** → **−10** → **Record −10 as sale** | Hi-vis vest 18 → **8**, anında **Low stock** olur (ağ yok!) |
| **17–23 sn** | Tekrar **Type SKU or barcode** → `ELK-0042` → **−5** → **Record −5 as sale** | Copper cable 64 → 59 |
| **23–30 sn** | **Sync** sekmesi → bir satırda **Payload**'a dokun | "Waiting to sync" altında 2 değişiklik; JSON'da `"delta": -10` var, **mutlak stok yok** (Delta Ledger) |
| **30–38 sn** | **Settings** → anahtarı kapat | Bant **Syncing → Synced**; Sync kuyruğu boşalır; **API terminalinde `Low stock: Hi-vis vest`** satırı belirir |
| **38–48 sn** | **Low stock** sekmesi | Hi-vis vest "Needs restocking" listesinde 7 günlük çubuklarla; sunucu kartı **Matches the server** |
| **48–60 sn** | **Sync** sekmesinde kal, altyazı gir | Boş kuyruk, "Last synced just now" |

**Son kare altyazısı önerisi:** *Offline-first · SQLite outbox · Delta ledger · Idempotent sync · Firebase + Node.js*

---

## 3. Bonus klip (~15 sn, LinkedIn için) — Ağ dayanıklılığı

1. API terminalinde **Ctrl+C** ile API'yi durdur.
2. Uygulamada bir stok değişikliği kaydet (ör. `ELK-0042` → **−1**).
3. **Sync** sekmesi: satırda *"Retrying · attempt N of 5"*, altta **"Retrying automatically in … s"** geri sayımı. Her başarısız denemede bekleme ikiye katlanır (2 → 4 → 8 → 16 sn); birkaç saniye bekleyip artışı göster.
4. `pnpm --filter api dev` ile API'yi yeniden başlat → bir sonraki denemede değişiklik gider, kuyruk boşalır.

---

## 4. Kayıt öncesi kontrol listesi

- [ ] API terminalinde `low-stock alerts` satırında `"lowStockAlerts":"log"` görünüyor
- [ ] Uygulama açılışında **Sync now** sonrası 15 ürün var; Sync kuyruğu boş
- [ ] Hi-vis vest stoğu **18** (daha önce provada düştüyse: **Scan → SAF-0630 → +10 → Record +10 as restock** ile geri al, sonra sync)
- [ ] Bildirim/telefon "Rahatsız etmeyin" açık, saat ve pil göstergesi temiz
- [ ] Ekran kaydı: Android emülatörde ⋮ → **Record screen**, ya da OBS ile emülatör + terminal birlikte
- [ ] Provada her adımı bir kez dene: yeni ekranlar (Sync Center hata kartları, Low stock sunucu kartı) henüz gerçek cihazda kontrol edilmedi

## 5. Sorun giderme

| Belirti | Neden / Çözüm |
| :--- | :--- |
| Giriş ekranında yalnızca **Continue as Demo Staff** var | `apps/mobile/.env` eksik/hatalı; Expo'yu `.env` değişikliğinden sonra yeniden başlat |
| Bant **Syncing**'de kalıyor / "Server unreachable" | `EXPO_PUBLIC_API_URL` yanlış: emülatörde `10.0.2.2`, telefonda LAN IP; Windows Güvenlik Duvarı 4000 portuna izin vermeli |
| Low stock sunucu kartı **Server check failed** | Firestore bileşik indeksi henüz hazır değil (adım 1.2) |
| API terminalinde `Low stock` satırı çıkmıyor | Ürün zaten eşiğin altındaydı (yalnızca *eşiği geçerken* tetiklenir) ya da `LOW_STOCK_ALERTS=log` değil |
| `seed:demo` "Skipped (SKU already exists)" diyor | Normal: aynı SKU'lar zaten var, tekrar eklenmez |
