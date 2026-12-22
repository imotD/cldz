# Spesifikasi Implementasi (SPEC)

# Otomatisasi Publikasi Instagram CLDZ

**Versi:** 1.0  
**Tanggal:** 22 Desember 2026  
**Acuan:** PRD v1.5 (`CLDZ_PRD_v1.5.md`) & TDD v1.1 (`CLDZ_TDD_v1.1.md`)  
**Zona waktu:** `Asia/Jakarta` (`+07:00`)

---

## 1. Aturan Keras untuk Coding Agent

1. **Dilarang menambah fitur di luar PRD v1.5** (tidak ada fitur penolakan, pembatalan konten, pengarsipan, penghapusan konten via bot, AI editorial, atau konversi/edit gambar otomatis).
2. **Google Sheets adalah sumber kebenaran utama.** PostgreSQL hanya menyimpan *state* operasional. Jika terjadi perbedaan, selalu ikuti Google Sheets.
3. **Dilarang memublikasikan ke Instagram tanpa melewati:**
   * Pemeriksaan awal Sheets (`STATUS === 'APPROVED'` & `SCHEDULED_AT` cocok).
   * Validasi aset lokal (`sharp` — baca saja, tidak memodifikasi file).
   * Pemeriksaan akhir Sheets (`STATUS === 'PUBLISHING'` & baris masih ada) tepat sebelum `media_publish`.
4. **Dilarang mengulang `media_publish` secara otomatis** saat terjadi *timeout* atau error yang tidak pasti (wajib masuk alur `UNCERTAIN`).
5. **Mode aman default:** `DRY_RUN=true`. Selama `DRY_RUN=true`, seluruh alur berjalan normal kecuali pemanggilan `media_publish` yang diganti respons simulasi.
6. **Keamanan:** Semua *update* Telegram wajib melewati middleware `ALLOWED_TELEGRAM_IDS`. Kredensial tidak boleh masuk ke log, Sheets, repo, atau pesan Telegram.

---

## 2. Konfigurasi Environment Variable (`src/config.ts`)

Aplikasi wajib memvalidasi seluruh variabel berikut saat *startup* (gagal *fast-fail* jika ada yang wajib tapi kosong):

```env
# Telegram
TELEGRAM_BOT_TOKEN=              # wajib
TELEGRAM_MODE=polling            # polling | webhook (default: polling)
ALLOWED_TELEGRAM_IDS=            # wajib, dipisah koma, contoh: 123456789,987654321

# Database
DATABASE_URL=                    # wajib, PostgreSQL connection string

# Google
GOOGLE_SERVICE_ACCOUNT_JSON_BASE64=  # wajib (base64 JSON Service Account)
SHEET_ID=                            # wajib, ID file CLDZ_Content_Manager
DRIVE_APPROVED_FOLDER_ID=            # wajib
DRIVE_PUBLISHED_FOLDER_ID=           # wajib
DRIVE_FAILED_FOLDER_ID=              # wajib

# Instagram Graph API
IG_API_VERSION=v22.0             # default: v22.0
IG_USER_ID=                      # wajib
IG_ACCESS_TOKEN=                 # wajib (hanya untuk seed awal jika tabel tokens kosong)
IG_APP_SECRET=                   # wajib
TOKEN_ENCRYPTION_KEY=            # wajib, 64 karakter hex (32 byte AES-256-GCM)

# Server & Media
PORT=3000                        # default: 3000
PUBLIC_BASE_URL=                 # wajib, HTTPS tanpa trailing slash, contoh: https://cldz.example.com
MEDIA_TEMP_DIR=./tmp/media       # default: ./tmp/media
MEDIA_MAX_BYTES=1073741824       # default: 1 GiB (1073741824 bytes)

# Operasional
TZ=Asia/Jakarta
DRY_RUN=true                     # default: true (wajib eksplisit 'false' untuk produksi)
SCHEDULER_INTERVAL_SECONDS=60    # default: 60
LATE_TOLERANCE_MINUTES=10        # default: 10
IG_CONTAINER_POLL_SECONDS=10     # default: 10
IG_CONTAINER_TIMEOUT_SECONDS=300 # default: 300 (5 menit)
```

---

## 3. Skema Database PostgreSQL (`src/db/migrations/001_init.sql`)

Menggunakan driver `pg` langsung tanpa ORM. Tabel migrasi sederhana `schema_migrations` mencatat file SQL yang sudah dijalankan.

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  content_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  run_at TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN ('PENDING', 'RUNNING', 'WAITING_USER', 'UNCERTAIN', 'DONE', 'FAILED', 'CANCELLED')
  ),
  container_id TEXT,
  post_id TEXT,
  log_id TEXT,
  publish_attempted_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Maksimal 1 job aktif per content_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_active_content_id
  ON jobs (content_id)
  WHERE state IN ('PENDING', 'RUNNING', 'WAITING_USER', 'UNCERTAIN');

CREATE INDEX IF NOT EXISTS idx_jobs_pending_run_at
  ON jobs (run_at ASC)
  WHERE state = 'PENDING';

CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY, -- nilai tetap: 'instagram_primary'
  encrypted_token TEXT NOT NULL, -- format: iv_hex:authTag_hex:ciphertext_hex
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_state (
  user_id BIGINT PRIMARY KEY,
  action TEXT NOT NULL CHECK (
    action IN ('AWAITING_CAPTION', 'AWAITING_SCHEDULE_ORIGINAL', 'AWAITING_SCHEDULE_RETRY', 'AWAITING_SCHEDULE_RESCHEDULE')
  ),
  content_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media (
  token TEXT PRIMARY KEY,
  job_id BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_expires_at ON media (expires_at);
```

**Konstanta Advisory Lock Postgres:**
* Gunakan `pg_try_advisory_lock(728391001)` (bigint konstanta tetap) pada koneksi worker sebelum memproses job, dan `pg_advisory_unlock(728391001)` di blok `finally`.

---

## 4. Kontrak ID, Waktu, & Google Sheets

### 4.1 Format ID & Waktu
* `SCHEDULE_ID`: `SCH-<ULID>` (contoh: `SCH-01JGX8K2M9...`)
* `LOG_ID`: `LOG-<ULID>` (contoh: `LOG-01JGX8M4P1...`)
* Format waktu di Google Sheets: ISO 8601 WIB (`YYYY-MM-DDTHH:mm:ss+07:00`, contoh: `2026-12-22T19:00:00+07:00`).
* Format waktu tampil di Telegram: `YYYY-MM-DD HH:mm WIB`.

### 4.2 Pemetaan Kolom Google Sheets (`src/google/sheets.ts`)
Pembacaan dan penulisan wajib memetakan kolom berdasarkan **nama header di baris 1** (bukan indeks statis). Baris selalu dicari dinamis berdasarkan ID.

* **Tab `CONTENTS`:**
  `CONTENT_ID`, `TITLE`, `CONTENT_TYPE`, `FORMAT`, `CREATED_AT`, `DRIVE_FOLDER_ID`, `CAPTION`, `STATUS`, `SCHEDULED_AT`, `APPROVED_AT`, `PUBLISHED_AT`, `INSTAGRAM_POST_ID`, `RETRY_COUNT`, `LAST_ERROR`
* **Tab `SCHEDULE_HISTORY`** (*append-only*, update hanya pada `SCHEDULE_STATUS`):
  `SCHEDULE_ID`, `CONTENT_ID`, `SCHEDULED_AT`, `SCHEDULE_TYPE`, `CREATED_AT`, `SCHEDULE_STATUS`
* **Tab `PUBLISHING_LOG`** (*append-only*, update hanya pada `FINISHED_AT`, `RESULT`, `ERROR_MESSAGE`, `CONTAINER_ID`, `INSTAGRAM_POST_ID`):
  `LOG_ID`, `CONTENT_ID`, `SCHEDULE_ID`, `ATTEMPT_NUMBER`, `STARTED_AT`, `FINISHED_AT`, `RESULT`, `ERROR_MESSAGE`, `CONTAINER_ID`, `INSTAGRAM_POST_ID`

---

## 5. Kontrak Interaksi Telegram (`src/bot/`)

### 5.1 Perintah
* `/draft` — Mengambil semua baris `CONTENTS` dengan `STATUS === 'DRAFT'`, menampilkan daftar tombol untuk memilih konten.
* `/tanggal <YYYY-MM-DD>` — Mencari baris `CONTENTS` yang `CREATED_AT`-nya cocok dengan tanggal WIB tersebut (menampilkan status masing-masing konten).

### 5.2 Format `callback_data` (Wajib ≤ 64 byte)
Gunakan pola `<aksi>:<content_id>` (panjang maksimal ~25 byte, aman di bawah batas 64 byte Telegram):

| `callback_data` | Aksi |
| --- | --- |
| `pv:<CONTENT_ID>` | Pratinjau konten (`SINGLE_POST` 1 foto; `CAROUSEL` 1 album berurutan; caption + tombol aksi di pesan terpisah). Tidak mengubah status. |
| `ed:<CONTENT_ID>` | Masuk `chat_state = AWAITING_CAPTION`, bot meminta teks caption baru. |
| `ap:<CONTENT_ID>` | Setujui konten (`DRAFT` → `APPROVED`, isi `APPROVED_AT`, pindah folder ke `APPROVED/<CONTENT_ID>`, tampilkan tombol **Jadwalkan**). |
| `sc:<CONTENT_ID>` | Masuk `chat_state = AWAITING_SCHEDULE_ORIGINAL`, bot meminta input jadwal format `YYYY-MM-DD HH:mm` WIB (sertakan contoh *tap-to-copy*). |
| `rt_ask:<CONTENT_ID>` | Menampilkan `LAST_ERROR` dan tombol konfirmasi **Penyebab Sudah Ditangani** (`rt_ok:<CONTENT_ID>`). |
| `rt_ok:<CONTENT_ID>` | Menampilkan pilihan Retry: **Sekarang** (`rt_now:<CONTENT_ID>`) atau **Jadwal Baru** (`rt_new:<CONTENT_ID>`). |
| `rt_now:<CONTENT_ID>` | Eksekusi Retry Sekarang (waktu saat klik, `SCHEDULE_TYPE=RETRY`, `RETRY_COUNT+1`, pindah `FAILED` → `APPROVED`, masuk ujung antrean). |
| `rt_new:<CONTENT_ID>` | Masuk `chat_state = AWAITING_SCHEDULE_RETRY`, meminta input `YYYY-MM-DD HH:mm` WIB. |
| `ms_now:<CONTENT_ID>` | Jadwal Terlewat → Sekarang (jadwal lama `SUPERSEDED`, job lama `CANCELLED`, buat jadwal baru `RESCHEDULE` waktu saat klik, `RETRY_COUNT` tetap). |
| `ms_new:<CONTENT_ID>` | Jadwal Terlewat → masuk `chat_state = AWAITING_SCHEDULE_RESCHEDULE`, meminta input `YYYY-MM-DD HH:mm` WIB. |

### 5.3 Validasi Input Jadwal Telegram
* Regex wajib: `/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/` (contoh: `2026-12-22 19:00`).
* Diparse sebagai zona `Asia/Jakarta` (`+07:00`).
* Wajib lebih besar dari waktu sekarang (`run_at > NOW()`). Jika tidak valid atau sudah lewat, bot meminta input ulang tanpa menghapus `chat_state`.

---

## 6. Kontrak HTTP Server & Media Sementara (`src/media/server.ts`)

### 6.1 `GET /health`
* Mengecek koneksi Postgres (`SELECT 1`).
* **200 OK:** `{ "status": "ok", "db": "up", "dryRun": true, "timestamp": "2026-12-22T00:19:00+07:00" }`
* **503 Service Unavailable:** `{ "status": "error", "db": "down" }`

### 6.2 `GET /media/:token`
* Mencari `:token` di tabel `media` dengan syarat `expires_at > NOW()`.
* Jika tidak ditemukan / kedaluwarsa → `404 Not Found`.
* Jika valid → stream file dengan header `Content-Type: image/jpeg` dan `Cache-Control: private, max-age=300`.
* Token dibuat menggunakan `crypto.randomBytes(32).toString('hex')`, berlaku 24 jam.

---

## 7. Kontrak Instagram Graph API (`src/instagram/`)

Menggunakan **Instagram API with Unified Login** (berbasis *Facebook Login for Business*, tanpa wajib Facebook Page).

Base URL: `https://graph.facebook.com/${IG_API_VERSION}`

0. **Verifikasi Akun / Ambil `IG_USER_ID`:** `GET /me/assigned_instagram_accounts?fields=id,username,name,account_type`
1. **Cek Kuota:** `GET /${IG_USER_ID}/content_publishing_limit?fields=config,quota_usage`
   * Jika `quota_usage >= config.quota_total`, gagalkan job dengan error jelas tanpa membuat container.
2. **Buat Container:**
   * `SINGLE_POST`: `POST /${IG_USER_ID}/media` dengan `image_url`, `caption`.
   * `CAROUSEL` (child): `POST /${IG_USER_ID}/media` dengan `image_url`, `is_carousel_item=true` untuk setiap slide berurutan.
   * `CAROUSEL` (parent): `POST /${IG_USER_ID}/media` dengan `media_type=CAROUSEL`, `children=<comma_separated_child_ids>`, `caption`.
3. **Polling Status Container:** `GET /${containerId}?fields=status_code,status`
   * Interval `IG_CONTAINER_POLL_SECONDS` (10s), batas `IG_CONTAINER_TIMEOUT_SECONDS` (300s).
   * `FINISHED` → lanjut.
   * `ERROR` atau `EXPIRED` → **fail-fast** segera (hentikan polling, catat error).
4. **Publikasi:** `POST /${IG_USER_ID}/media_publish` dengan `creation_id=${containerId}`.
   * Wajib simpan `publish_attempted_at = NOW()` ke Postgres **sebelum** request dikirim.
   * Jika `DRY_RUN=true`, lewati request HTTP ini dan kembalikan ID simulasi `DRY_RUN_<timestamp>`.
5. **Verifikasi `UNCERTAIN`:**
   * Cek `GET /${containerId}?fields=status_code` dan `GET /${IG_USER_ID}/media?fields=id,caption,timestamp&limit=5`.
   * Lakukan hingga 3 percobaan (jeda 30 detik, 60 detik, 120 detik). Jika terkonfirmasi terbit → selesaikan sebagai `PUBLISHED`; jika tetap tidak pasti → kirim notifikasi manual ke Telegram.
6. **Penyimpanan & Pemantauan Token (SUAT):**
   * Token dari Unified Login adalah **Business Integration System User Access Token (SUAT)** (`EAA...`), bukan *long-lived Instagram User token* 60 hari (`IG...`).
   * Saat startup, baca token dari tabel `tokens` (`id='instagram_primary'`). Hanya pakai `IG_ACCESS_TOKEN` dari `.env` jika tabel kosong (enkripsi AES-256-GCM sebelum disimpan).
   * Endpoint lama `graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` **tidak berlaku** untuk token SUAT. Sebagai gantinya, jadwalkan cek validitas harian (`GET /me/assigned_instagram_accounts`) dan kirim notifikasi Telegram segera jika token invalid/dicabut agar operator melakukan rotasi manual.

---

## 8. Kontrak Validasi Aset (`src/media/validator.ts`)

1. Ambil daftar file dari `DRIVE_FOLDER_ID` (abaikan subfolder atau file tersembunyi).
2. Filter dan cocokkan nama file dengan regex ketat `/^slide-(\d+)\.jpg$/i`. Jika ada file lain yang tidak sesuai atau nomor tidak berurutan mulai dari 1 tanpa lompat (`1, 2, ..., N`), gagalkan validasi.
3. Urutkan berdasarkan angka `parseInt(match[1], 10)` secara menaik.
4. Periksa jumlah sesuai `CONTENTS.FORMAT`:
   * `SINGLE_POST` → wajib tepat 1 file.
   * `CAROUSEL` → wajib 2 hingga 10 file.
5. Untuk setiap file yang diunduh:
   * Ukuran file `<= 8 * 1024 * 1024` (8 MB).
   * Baca metadata via `sharp(filePath).metadata()`:
     * `format === 'jpeg'`
     * `width >= 320`
     * Rasio `width / height` dalam rentang `0.8 * 0.99` sampai `0.8 * 1.01` (`0.792` – `0.808`).
6. Caption tidak kosong (`.trim().length > 0`) dan panjang `<= 2200` karakter.

---

## 9. Rencana Eksekusi Bertahap (Checklist Agent)

| Tahap | Target Implementasi | Uji Wajib |
| --- | --- | --- |
| **Tahap 1** | Setup TypeScript, `config.ts`, `db/client.ts` + `001_init.sql`, Fastify `/health`, kerangka `grammY` + middleware `ALLOWED_TELEGRAM_IDS`. | Deploy ke Altare, `/health` 200 OK, bot merespons hanya User ID terdaftar selama 24–48 jam. |
| **Tahap 2** | `google/auth.ts`, `google/sheets.ts` (akses per header), `google/drive.ts` (baca folder & pindah *flat* antar status). | Test integrasi baca/tulis 3 tab Sheets dan pindah folder `DRAFT` → `APPROVED` → `PUBLISHED` / `FAILED`. |
| **Tahap 3** | `media/` (downloader, validator `sharp`, endpoint `/media/:token`, cleanup 1 GiB), `bot/` (seluruh perintah & tombol), `queue/` (`scheduler.ts`, `worker.ts`, `recovery.ts`). | Alur penuh dengan `DRY_RUN=true`: approve, ubah caption, jadwal, validasi gagal, retry, jadwal terlewat, dan simulasi restart saat `RUNNING`. |
| **Tahap 4** | `instagram/` (`container.ts`, `publish.ts`, `token.ts`, `verify.ts`). | Uji di akun Instagram percobaan: `SINGLE_POST` dan `CAROUSEL` terbit tanpa duplikasi. |
| **Tahap 5** | Serah terima produksi. | Persetujuan eksplisit pengguna sebelum `DRY_RUN=false` pada akun CLDZ. |