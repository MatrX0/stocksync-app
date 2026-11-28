# Offline-First Saha Envanter Sistemi — Teknik Mimari ve Yol Haritası

Bu döküman; **React Native (Expo)**, **Node.js (TypeScript)** ve **Firebase** teknolojileri kullanılarak geliştirilecek, çevrimdışı öncelikli (Offline-First) envanter ve stok takip uygulamasının sistem mimarisini, veri modellerini, senkronizasyon protokolünü ve 4 haftalık MVP yol haritasını tanımlar.

---

## 1. Sistem Mimarisi

Bu mimaride mobil cihazdaki yerel veritabanı **birincil okuma/yazma kaynağı (Single Source of Truth for UI)** olarak çalışır. Kullanıcı arayüzü ağ bağlantısını beklemez; tüm işlemler yerel veritabanına işlenir ve arka planda çalışan senkronizasyon motoru (Outbox Pattern) tarafından Node.js API üzerinden Firebase Firestore'a aktarılır.

```mermaid
flowchart LR
    subgraph Mobile["React Native (Expo) İstemcisi"]
        UI["UI & Barkod Tarayıcı"]
        SQLite[("Yerel SQLite DB<br/>(Drizzle ORM)")]
        Outbox[("sync_queue<br/>(Outbox Tablosu)")]
        Engine["Sync Engine<br/>(NetInfo + Backoff)"]
    end

    subgraph Backend["Node.js API (Fastify / Express)"]
        AuthMW["Firebase JWT Auth & RBAC"]
        SyncAPI["/sync/push & /sync/pull"]
        TxService["Idempotency & Delta İşlemcisi"]
    end

    subgraph Cloud["Firebase Altyapısı"]
        FBAuth["Firebase Auth"]
        Firestore[("Cloud Firestore")]
        Storage["Firebase Storage"]
    end

    UI -->|Anlık Okuma/Yazma| SQLite
    SQLite -->|Atomik İşlem| Outbox
    Outbox --> Engine
    Engine -->|HTTPS + Bearer JWT| AuthMW
    AuthMW --> FBAuth
    AuthMW --> SyncAPI
    SyncAPI --> TxService
    TxService -->|Firestore Transaction| Firestore
    UI -.->|Signed URL ile Fotoğraf| Storage
```

### Katman Sorumlulukları

| Katman | Teknoloji | Temel Sorumluluk |
| :--- | :--- | :--- |
| **Mobil İstemci** | React Native (Expo), TypeScript, Zustand | Barkod/QR tarama (`expo-camera`), Optimistic UI, ağ dinleme (`@react-native-community/netinfo`) |
| **Yerel Depolama** | `expo-sqlite` + Drizzle ORM | Çevrimdışı ürün kataloğu, değiştirilemez hareket kayıtları, bekleyen senkronizasyon kuyruğu |
| **API & Sync Motoru** | Node.js, Fastify (veya Express), TypeScript, Zod | Şema doğrulama, toplu senkronizasyon, çakışma çözümü, atomik stok hesaplama |
| **Bulut & Kimlik** | Firebase Auth, Firestore, Storage, Admin SDK | Kimlik doğrulama, rol bazlı erişim (Custom Claims), merkezi veri saklama, görsel depolama |

---

## 2. Veri Modeli

Veri bütünlüğünü ve çevrimdışı çakışma çözümünü sağlamak için tüm varlıklarda **istemci üretimi UUIDv4**, **sürüm numarası (`version`)** ve **Soft Delete (`deleted_at`)** alanları kullanılır.

### 2.1. Yerel SQLite Tabloları

#### `items` (Ürün Kataloğu)
| Alan | Tip | Açıklama |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | İstemci tarafından üretilen UUIDv4 |
| `sku` | `TEXT NOT NULL` + kısmi `UNIQUE` indeks (`WHERE deleted_at IS NULL`) | Stok kodu (Örn: `ELK-0042`). Yalnızca aktif ürünler arasında tekildir |
| `barcode` | `TEXT INDEXED` | EAN-13 / QR barkod değeri |
| `name` | `TEXT NOT NULL` | Ürün adı |
| `category` | `TEXT NOT NULL` | Kategori adı |
| `current_stock` | `INTEGER NOT NULL DEFAULT 0` | Yerel önbellek stok miktarı |
| `min_stock_threshold` | `INTEGER NOT NULL DEFAULT 5` | Kritik stok uyarı eşiği |
| `version` | `INTEGER NOT NULL DEFAULT 1` | Metaveri güncelleme sürümü |
| `updated_at` | `INTEGER NOT NULL` | Unix epoch (ms) |
| `deleted_at` | `INTEGER NULL` | Soft delete zaman damgası |

#### `stock_movements` (Değiştirilemez Stok Defteri — Ledger)
| Alan | Tip | Açıklama |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | UUIDv4 (Sunucuda `idempotency_key` olarak kullanılır) |
| `item_id` | `TEXT NOT NULL` | `items.id` referansı |
| `delta` | `INTEGER NOT NULL` | Stok değişimi (Örn: `-5`, `+20`) |
| `reason` | `TEXT NOT NULL` | `SALE`, `RESTOCK`, `DAMAGE`, `AUDIT` |
| `user_id` | `TEXT NOT NULL` | İşlemi yapan Firebase UID |
| `device_id` | `TEXT NOT NULL` | Cihaz tekil kimliği |
| `created_at` | `INTEGER NOT NULL` | İşlemin yapıldığı istemci zamanı (ms) |
| `synced_at` | `INTEGER NULL` | Sunucu tarafından onaylandığı zaman (ms) |

#### `sync_queue` (Sadece Mobil Cihaz — Outbox)
| Alan | Tip | Açıklama |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | Kuyruk kayıt ID'si (UUIDv4) |
| `entity_type` | `TEXT NOT NULL` | `ITEM` veya `MOVEMENT` |
| `action` | `TEXT NOT NULL` | `CREATE`, `UPDATE`, `DELETE` |
| `payload` | `TEXT NOT NULL` | Serileştirilmiş JSON verisi |
| `status` | `TEXT NOT NULL` | `PENDING`, `IN_PROGRESS`, `FAILED` |
| `retry_count` | `INTEGER NOT NULL DEFAULT 0` | Tekrar deneme sayacı |
| `last_error` | `TEXT NULL` | Son sunucu/ağ hata mesajı |
| `created_at` | `INTEGER NOT NULL` | Kuyruğa eklenme zamanı (bilgi amaçlı; sıralama `rowid` ile yapılır) |

### 2.2. Cloud Firestore Koleksiyon Yapısı

```text
/items/{itemId}
  ├── sku, barcode, name, category
  ├── current_stock (number)
  ├── min_stock_threshold (number)
  ├── version (number)
  ├── updated_at (Timestamp)            ← istemci saati, LWW anahtarı
  ├── deleted_at (Timestamp | null)
  └── server_updated_at (Timestamp)     ← sunucu saati, pull imleci (Faz 3)

/stock_movements/{movementId}
  ├── item_id (string)
  ├── delta (number)
  ├── reason (string)
  ├── user_id (string)
  ├── device_id (string)
  ├── client_created_at (Timestamp)
  └── server_synced_at (Timestamp)
```

### 2.3. Uygulama Notları (Faz 1 — 2026-11-28)

Faz 1 uygulaması sırasında netleştirilen şema ve sözleşme kararları (kaynak: `packages/shared`, `apps/mobile/src/db`):

- **Kısmi SKU tekilliği:** `items.sku` için `UNIQUE` kısıtı yalnızca `deleted_at IS NULL` olan satırlara uygulanır. Soft-delete edilen bir ürün SKU'sunu serbest bırakır; aynı SKU ile yeni ürün açılabilir.
- **Outbox FIFO sırası `rowid` ile:** `sync_queue` kayıtları `created_at` ile değil, ekleme sırası (`rowid`) ile işlenir. Cihaz saati geri alınsa bile `CREATE` → `UPDATE` nedensel sırası korunur. İndeks: `sync_queue_status_idx (status)`.
- **Monoton `updated_at`:** Yerel güncelleme ve silmelerde `updated_at = max(now, önceki + 1)` uygulanır; böylece saat kaymasında LWW sıralaması bozulmaz. Her metaveri değişikliği `version` değerini 1 artırır. Değişiklik içermeyen düzenlemeler kuyruğa yazılmaz.
- **ITEM sync payload'ı `current_stock` içermez** (`ItemSyncPayloadSchema`). Yeni ürünler `current_stock = 0` ile oluşur; açılış stoğu Faz 2'de `RESTOCK` hareketi olarak girilir.
- **MOVEMENT payload'ı** yalnızca `id, item_id, delta, reason, created_at` taşır; `user_id` sunucuda doğrulanmış JWT'den, `device_id` istek seviyesinden alınır. `MOVEMENT` için tek geçerli aksiyon `CREATE`'tir; `delta` sıfır olamaz.
- **`ITEM` + `DELETE`** işlemi `deleted_at` dolu payload ile gönderilir (ve yalnızca `DELETE` işlemleri dolu `deleted_at` taşır).
- **Push sonuç durumları:** `APPLIED`, `ALREADY_APPLIED` (idempotency), `STALE` (LWW'de sunucu kaydı daha yeni), `REJECTED` (4xx; otomatik tekrar denenmez). Tek push isteği en fazla 100 işlem içerir.

### 2.4. Uygulama Notları (Faz 2 — 2026-11-28)

Şema değişmedi (migration yok); aşağıdakiler davranış kurallarıdır (kaynak: `apps/mobile/src/db/repositories/movements.ts`, `sync-queue.ts`):

- **Stok hareketi tek transaction'dır:** `stock_movements` INSERT → `items.current_stock = current_stock + delta` (SQL'de artırım, mutlak değer yazılmaz) → `sync_queue` `MOVEMENT/CREATE` (`PENDING`). Herhangi bir adım hata verirse üçü birden geri alınır. `movement.id` (UUIDv4) sunucuda idempotency anahtarıdır.
- **Stok hareketleri metaveri değildir:** `items.version` ve `items.updated_at` (LWW alanları) stok değişiminde artmaz.
- **Negatif stok yumuşak kuraldır:** Sonuç sıfırın altına düşecekse kayıt varsayılan olarak reddedilir (`NegativeStockError`); kullanıcı arayüzdeki "yine de kaydet" anahtarını açarsa (`allowNegative: true`) kaydedilir ve sonradan `AUDIT` sayımıyla düzeltilmesi beklenir (ADR-002). Tek hareket en fazla ±99.999 birim olabilir.
- **Kuyruktan atma (Discard):** Sunucunun hiç onaylamadığı (`synced_at IS NULL`) bir `MOVEMENT` atılırsa, tek transaction içinde hareket satırı silinir ve deltası `current_stock` üzerinden geri alınır. Bu hareket kayıt defterine (sunucu) hiç girmediği için defterin değişmezliği bozulmaz. Onaylanmış hareketlere dokunulmaz; `IN_PROGRESS` kayıtlar atılamaz. `ITEM` kayıtları atıldığında yalnızca kuyruk satırı silinir.
- **Barkod araması** yalnızca yerel SQLite'tır: tam barkod eşleşmesi (indeksli) veya büyük/küçük harf duyarsız SKU. Aynı kod görüş alanında kaldıkça 1,5 sn'lik debounce penceresi yenilenir; kod ancak 1,5 sn görünmezse tekrar kabul edilir.
- **Cihaz kimliği:** Kurulum başına bir kez üretilen UUIDv4 (`AsyncStorage`), her harekette `device_id` olarak yazılır.

### 2.5. Uygulama Notları (Faz 3 — 2026-11-28)

Kaynak: `apps/api/src/services/sync-service.ts`, `apps/mobile/src/sync/`, `packages/shared/src/sync.ts`.

**Şema / sözleşme değişiklikleri**
- **Firestore `items.server_updated_at`:** Her yazmada (metaveri *veya* stok) sunucu saatiyle güncellenir ve pull imleci olarak kullanılır. Böylece başka cihazların stok hareketleri de pull ile gelir; `updated_at` yalnızca istemci LWW anahtarı olarak kalır.
- **Mobil SQLite `sync_state (key, value)` tablosu** (migration `0001_sync_state`): `pull_cursor` ve `last_synced_at`. İmleç, çekilen verilerle **aynı transaction'da** yazılır; çökme imleci verinin önüne geçiremez.
- **Push yanıtı:** `results` (işlenen her işlem, istek sırasıyla) + `synced_ids` (kuyruktan silinecekler: `APPLIED`, `ALREADY_APPLIED`, `STALE`) + `failed_items` (`REJECTED`, sebebiyle). JSON alan adları snake_case'tir.
- **Pull:** `since` epoch ms **veya** ISO-8601 kabul eder (epoch ms'e çevrilir), aralık dahilidir (`>=`), `limit` (varsayılan 500, en fazla 1000), yanıt `cursor` + `has_more` içerir. İstemciler idempotent upsert yapar ve imleçten 10 sn geriden okur (saat kayması / geç commit payı).
- **Yeni uç nokta:** `GET /api/v1/me` → doğrulanmış `uid` ve `role`.

**Sunucu kuralları**
- Her işlem ayrı bir Firestore Transaction'dır; işlemler FIFO sırasıyla uygulanır. Geçersiz bir işlem tek başına `REJECTED` olur, diğerleri uygulanır. Geçici (altyapı) hatasında toplu işlem durur; işlenmeyenler yanıtta yer almaz ve cihazda `PENDING` kalır (nedensel sıra korunur). Hiçbiri işlenemediyse `500`.
- **MOVEMENT:** `stock_movements/{id}` varsa `ALREADY_APPLIED` (stoka dokunulmaz); aynı id farklı içerikle gelirse `REJECTED`. Yoksa hareket oluşturulur ve `current_stock += delta` aynı transaction'da uygulanır. Sunucuda bilinmeyen ürüne hareket `REJECTED`. `user_id` her zaman doğrulanmış token'dan alınır.
- **ITEM:** `updated_at` ile LWW (eşitlikte `version`); aynı sürümün tekrarı `ALREADY_APPLIED`, eskisi `STALE`. **Silmeler kesindir:** silme her zaman uygulanır ve silinmiş ürün sonraki düzenlemelerle geri gelmez. `current_stock` asla istemciden alınmaz (yeni ürün 0 ile başlar).
- **Roller:** `role` Custom Claim'i (`admin` / `staff`); eksik veya bilinmeyen değer `staff` sayılır. `requireRole()` hazırdır, henüz hiçbir uç noktada zorunlu değildir.
- **Firestore Security Rules:** tüm istemci erişimi reddedilir (`firestore.rules`); tek yazıcı Admin SDK'dır.

**Mobil SyncEngine**
- Tetikleyiciler: açılış, NetInfo ile yeniden bağlanma (simüle çevrimdışından çıkış dahil), uygulamanın ön plana gelmesi, "Sync now" ve yerel değişiklik sonrası 2 sn debounce. Tek uçuş (single-flight): eşzamanlı tetikler birleşir.
- Ağ/5xx hatası: kayıtlar `PENDING`'e döner, deneme sayılır; bekleme 2 → 4 → 8 → 16 sn. 5. başarısız denemede kayıt `FAILED` olur. 4xx/`REJECTED`: hemen `FAILED`, otomatik tekrar yok. 401: token bir kez yenilenir; yine 401 ise kayıtlar sayılmadan bekletilir ve yeniden giriş istenir.
- Açılışta `IN_PROGRESS` kalmış kayıtlar `PENDING`'e alınır (sunucu idempotent olduğu için güvenli).
- **Pull uzlaştırma:** yerel `current_stock` = sunucu stoğu + bu cihazın henüz onaylanmamış deltaları. Yanıtı kaybolmuş ama sunucuda uygulanmış hareketler önce "senkronize" işaretlenir (çift sayım olmaz). Metaveride yerel LWW; aynı SKU çakışması olan sunucu kaydı atlanır ve raporlanır.
- **Demo oturumu senkronize olmaz** (API'ye erişimi yoktur); örnek veri yükleme yalnızca demo oturumunda mümkündür.

---

## 3. Senkronizasyon ve Çakışma Çözüm Protokolü

### 3.1. Çakışma Çözüm Kuralları
1. **Stok Miktarları için Delta (Ledger) Stratejisi:** İstemci asla mutlak stok sayısı göndermez. İki cihaz çevrimdışıyken aynı üründe `-4` ve `-6` işlemi yaparsa, sunucu her iki hareketi Firestore Transaction içinde uygular ve net sonuç `-10` olur. Veri kaybı yaşanmaz.
2. **Metaveriler için Last-Write-Wins (LWW):** Ürün adı, kategori veya barkod değişikliklerinde `updated_at` zaman damgası daha yeni olan kayıt geçerli kabul edilir.
3. **Idempotency (Tekrar Koruması):** Ağ kopması nedeniyle aynı paket iki kez gönderilirse, Node.js `stock_movements/{movementId}` dokümanının varlığını kontrol eder. Kayıt zaten varsa stok tekrar değiştirilmez ve istemciye başarılı (`200 OK`) yanıtı dönülür.

### 3.2. Hata Yönetimi ve Tekrar Deneme (Backoff)
- **5xx / Ağ Hataları:** Exponential Backoff uygulanır (`2s -> 4s -> 8s -> 16s -> 32s`).
- **4xx Doğrulama / Yetki Hataları:** Tekrar denenmez; kayıt `FAILED` olarak işaretlenir ve uygulamadaki **"Senkronizasyon Merkezi"** ekranında kullanıcıya gösterilir.

---

## 4. Node.js API Sözleşmesi

Tüm uç noktalar `Authorization: Bearer <Firebase_ID_Token>` başlığı gerektirir.

### `POST /api/v1/sync/push`
Mobil cihazdaki bekleyen kuyruk öğelerini toplu olarak sunucuya gönderir.

**İstek (Request Body):**
```json
{
  "device_id": "ios-device-882a",
  "operations": [
    {
      "queue_id": "q-101",
      "entity_type": "MOVEMENT",
      "action": "CREATE",
      "payload": {
        "id": "mov-9f3a-4b12",
        "item_id": "item-001",
        "delta": -5,
        "reason": "SALE",
        "created_at": 1764280000000
      }
    }
  ]
}
```

**Yanıt (Response Body):**
```json
{
  "server_time": 1764280045120,
  "results": [
    {
      "queue_id": "q-101",
      "status": "APPLIED",
      "new_stock": 45
    }
  ]
}
```

### `GET /api/v1/sync/pull?since={timestamp}`
Belirtilen zaman damgasından sonra bulutta değişen tüm ürünleri ve hareketleri döner.

### Diğer Uç Noktalar
- `POST /api/v1/items/upload-url` — Ürün görseli yüklemek için Firebase Storage Signed URL üretir.
- `GET /api/v1/reports/low-stock` — Kritik stok seviyesinin altındaki ürünleri döner.
- `GET /api/v1/audit/:itemId` — İlgili ürünün tüm stok hareket geçmişini döner.

---

## 5. Monorepo Klasör Yapısı

```text
stocksync-monorepo/
├── apps/
│   ├── mobile/                 # React Native (Expo)
│   │   ├── app/                # Expo Router ekranları
│   │   ├── src/
│   │   │   ├── db/             # Drizzle şemaları, SQLite bağlantısı, migration'lar
│   │   │   ├── sync/           # SyncEngine, NetInfo dinleyici, Backoff yöneticisi
│   │   │   ├── features/       # scanner/, inventory/, sync-center/
│   │   │   └── components/     # Ortak UI bileşenleri
│   └── api/                    # Node.js + Fastify + TypeScript
│       ├── src/
│       │   ├── config/         # Firebase Admin SDK kurulumu
│       │   ├── middleware/     # JWT doğrulama ve RBAC (admin / staff)
│       │   ├── modules/        # sync/, items/, reports/
│       │   └── services/       # Firestore Transaction ve Delta servisleri
└── packages/
    └── shared/                 # Ortak Zod şemaları, DTO tipleri ve sabitler
```

---

## 6. 4 Haftalık MVP Geliştirme Yol Haritası

### Hafta 1: Temel Altyapı ve Yerel Veritabanı
- [x] pnpm workspaces (veya Turborepo) ile monorepo yapısının kurulması.
- [x] `packages/shared` içinde temel Zod şemalarının ve TypeScript tiplerinin tanımlanması.
- [ ] Firebase projesinin oluşturulması (Auth + Firestore) ve mobil giriş ekranının bağlanması. *(Giriş ekranı ve oturum kalıcılığı hazır; Firebase projesi ve `.env` değerleri kullanıcı tarafından girilecek.)*
- [x] `expo-sqlite` + Drizzle ORM ile `items`, `stock_movements` ve `sync_queue` tablolarının oluşturulması.
- [x] İnternet olmadan ürün listeleme, ekleme ve arama (Local CRUD) akışının tamamlanması.
- **Kabul Kriteri:** Uçak modunda uygulama açıldığında ürünler listelenebilmeli ve yeni ürün eklenebilmelidir.

### Hafta 2: Barkod Tarama ve Stok Defteri (Outbox)
- [x] `expo-camera` ile hızlı barkod/QR okuma ekranının geliştirilmesi.
- [x] Barkod okutulduğunda ilgili ürünü yerel SQLite üzerinden anında bulma ve stok giriş/çıkış (+ / -) modalının açılması.
- [x] Her stok hareketinde tek bir SQLite transaction içinde hem `items.current_stock` güncellemesi hem `stock_movements` eklemesi hem de `sync_queue` kaydı oluşturulması.
- [x] Arayüzde bekleyen senkronizasyon sayısını gösteren durum rozetinin (badge) eklenmesi. *(NetInfo tabanlı durum bandı + Sync Queue ekranı.)*
- **Kabul Kriteri:** Barkod okutup stok düşüldüğünde yerel stok anında güncellenmeli ve `sync_queue` tablosunda `PENDING` kaydı görünmelidir.

### Hafta 3: Node.js Sync Engine ve Bulut Entegrasyonu
- [x] Node.js API projesinin kurulması ve Firebase Admin SDK JWT doğrulama katmanının yazılması.
- [x] `POST /api/v1/sync/push` uç noktasının Firestore Transaction ve Idempotency korumasıyla yazılması.
- [x] `GET /api/v1/sync/pull` uç noktasının zaman damgası (`since`) bazlı delta çekecek şekilde yazılması.
- [x] Mobil tarafta `NetInfo` dinleyicisinin ve Exponential Backoff mekanizmasının entegre edilmesi.
- *Not: `GET /api/v1/audit/:itemId` ve `POST /api/v1/items/upload-url` da bu fazda eklendi. Kabul kriteri Firestore + Auth emülatörleriyle uçtan uca test edildi (`apps/mobile/src/sync/e2e.test.ts`); gerçek bir Firebase projesinde ve cihazda henüz denenmedi.*
- **Kabul Kriteri:** Cihaz uçak modundan çıktığında bekleyen işlemler otomatik olarak Firestore'a aktarılmalı ve ikinci bir cihaza `pull` ile yansımalıdır.

### Hafta 4: Dayanıklılık, Test ve Portfolyo Sunumu
- [ ] Başarısız veya reddedilen işlemleri gösteren "Senkronizasyon Merkezi" ekranının yapılması.
- [ ] Stres testleri: Çift cihazla aynı üründe çevrimdışı çakışma testi ve paket tekrarı (idempotency) testi.
- [ ] Kritik stok altı ürünler için özet ekranı ve opsiyonel FCM bildirim tetikleyicisi.
- [ ] GitHub `README.md`, `docs/ADR.md` dosyalarının tamamlanması ve 60 saniyelik uçak modu demo videosunun kaydedilmesi.
- **Kabul Kriteri:** Demo videosunda uçak modunda yapılan işlemlerin internet gelince hatasız senkronize olduğu uçtan uca kanıtlanmalıdır.