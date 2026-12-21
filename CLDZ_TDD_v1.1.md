# Dokumen Desain Teknis (TDD)

# Otomatisasi Publikasi Instagram CLDZ

**Versi:** 1.1  
**Tanggal pembaruan:** 21 Desember 2026  
**Acuan:** PRD v1.5 (`CLDZ_PRD_v1.5.md`)  
**Zona waktu:** `Asia/Jakarta` (WIB)

---

## 1. Ringkasan Keputusan Teknis

Keputusan berikut menjawab seluruh poin terbuka pada PRD Bagian 21 tanpa mengubah prinsip atau menambah fitur di luar ruang lingkup PRD:

| Bagian | Keputusan |
| --- | --- |
| Hosting & VPS | Altare (Always Free): 1 slot aplikasi, 4 GiB RAM, 125% CPU, 15 GiB disk |
| Runtime & Bahasa | Node.js 22, TypeScript |
| Bot Telegram | `grammY` (default *long polling*, mendukung opsi *webhook* via `.env`) |
| Web Server | `Fastify` (endpoint media sementara HTTPS & `/health`) |
| Database & Antrean | PostgreSQL (Altare) menggunakan driver `pg` langsung & migrasi SQL polos (tanpa ORM berat) |
| Penguncian Serial | PostgreSQL *advisory lock* |
| Sumber Kebenaran | Google Sheets (`CLDZ_Content_Manager`) |
| Akses Google | Service Account (`googleapis`) dengan modul `auth.ts` terpisah (opsi *fallback* OAuth2 jika diperlukan) |
| Validasi Gambar | `sharp` (hanya membaca metadata dan integritas file, tidak memodifikasi gambar) |
| Instagram API | Instagram Graph API (`graph.instagram.com`), akun Professional |
| Polling Scheduler | Interval 60 detik, toleransi keterlambatan 10 menit |
| Polling Container IG | Interval 10 detik, batas waktu maksimal 5 menit (*fail-fast* pada `ERROR`/`EXPIRED`) |
| Batas Media Sementara | Maksimal 1 GiB di penyimpanan sementara VPS |

---

## 2. Arsitektur & Struktur Proyek

Karena hanya tersedia 1 slot aplikasi, seluruh komponen dijalankan dalam satu proses Node.js:

```text
Google Gemini ──► Google Drive (Aset Permanen) + Google Sheets (Source of Truth)
                                       ▲
                                       │
                     Aplikasi Node.js (1 App Altare)
                     ├── Telegram Bot (grammY)
                     ├── Scheduler (interval 60 detik)
                     ├── Worker (serial, 1 job/waktu via Postgres Advisory Lock)
                     └── Fastify HTTP Server ◄── Instagram mengambil media (HTTPS)
                           │                               ▲
                           ▼                               │
                     PostgreSQL (State)           Instagram Graph API
```

PostgreSQL hanya menyimpan status kerja operasional bot (antrean, token terenkripsi, *state* percakapan, peta media sementara). Apabila terjadi perbedaan data dengan Google Sheets, **Google Sheets selalu menjadi acuan utama**.

```text
src/
  index.ts          Inisialisasi server, bot, pemulihan startup, dan scheduler
  config.ts         Validasi environment variable
  bot/              Middleware akses, perintah, tombol inline, notifikasi
  google/           auth.ts, drive.ts (baca & pindah folder), sheets.ts (baca/tulis per header)
  instagram/        container.ts, publish.ts, token.ts, verify.ts
  queue/            scheduler.ts, worker.ts, recovery.ts
  media/            downloader.ts, validator.ts, server.ts, cleanup.ts
  db/               client.ts, migrations/ (SQL polos)
tests/
```

---

## 3. Desain Data

### 3.1 PostgreSQL

| Tabel | Kolom Utama | Fungsi |
| --- | --- | --- |
| `jobs` | `id`, `content_id`, `schedule_id`, `run_at`, `state`, `container_id`, `post_id`, `log_id`, `publish_attempted_at`, `error`, `created_at`, `updated_at` | Antrean dan pelacakan eksekusi job |
| `tokens` | `id`, `encrypted_token`, `expires_at`, `updated_at` | Penyimpanan token Instagram terenkripsi |
| `chat_state` | `user_id`, `action`, `content_id`, `payload`, `updated_at` | Menampung input lanjutan (ubah caption, input jadwal baru) |
| `media` | `token`, `job_id`, `file_path`, `expires_at`, `created_at` | Peta URL HTTPS sementara ke file lokal VPS |

**Aturan `jobs`:**
* State job: `PENDING`, `RUNNING`, `WAITING_USER`, `UNCERTAIN`, `DONE`, `FAILED`, `CANCELLED`.
* *Partial unique index* pada `content_id` untuk state aktif (`PENDING`, `RUNNING`, `WAITING_USER`, `UNCERTAIN`) agar satu konten tidak pernah memiliki lebih dari satu job aktif secara bersamaan.
* Semua kolom waktu disimpan sebagai `timestamptz` dan diformat ke `Asia/Jakarta` (`+07:00`) saat ditampilkan atau ditulis ke Sheets.

### 3.2 Google Sheets (`CLDZ_Content_Manager`)

Mengikuti 4 tab dan seluruh kolom pada PRD Bagian 7 (`README`, `CONTENTS`, `SCHEDULE_HISTORY`, `PUBLISHING_LOG`):
* Baris selalu dicari secara dinamis berdasarkan `CONTENT_ID` (atau `SCHEDULE_ID`/`LOG_ID`), tidak pernah mengandalkan nomor baris statis.
* Kolom selalu dipetakan berdasarkan nama *header* pada baris pertama, bukan indeks kolom.
* Format waktu menggunakan ISO 8601 zona WIB (contoh: `2026-12-21T21:30:00+07:00`).
* Tab `SCHEDULE_HISTORY` dan `PUBLISHING_LOG` bersifat *append-only* (hanya menambah baris baru; pembaruan hanya diizinkan pada kolom status/hasil di baris terkait setelah proses selesai, tidak pernah menimpa riwayat lama).

---

## 4. Integrasi Eksternal

### 4.1 Google Drive & Autentikasi

* Modul autentikasi dipisahkan di `src/google/auth.ts`. Implementasi awal menggunakan **Service Account** (tanpa *expired token*). Jika saat uji Tahap 2 ditemukan kendala izin pada Google Drive pribadi, hanya `auth.ts` yang perlu diganti ke **OAuth2 (refresh token)** tanpa mengubah logika bisnis lainnya.
* Folder utama `CLDZ/` dibagikan ke email Service Account dengan hak akses **Editor**.
* Bot mengakses aset konten langsung menggunakan `DRIVE_FOLDER_ID` dari tab `CONTENTS` (tidak memindai seluruh Drive).
* **Perpindahan folder (flat di folder tujuan):** Folder di `DRAFT/` tetap dikelompokkan per tanggal pembuatan oleh Gemini (`DRAFT/<YYYY-MM-DD>/<CONTENT_ID>/`). Saat dipindahkan oleh Bot ke `APPROVED/`, `PUBLISHED/`, atau `FAILED/`, folder `<CONTENT_ID>` diletakkan langsung di bawah folder status tujuan (`APPROVED/<CONTENT_ID>/`, `PUBLISHED/<CONTENT_ID>/`, `FAILED/<CONTENT_ID>/`).
* Dengan pola ini, Bot tidak perlu membuat folder baru di Google Drive, hanya mengganti `parent` folder `<CONTENT_ID>`. Jika pemindahan gagal, kesalahan dicatat dan dinotifikasikan tanpa menghapus `DRIVE_FOLDER_ID`.

### 4.2 Telegram Bot

* **Middleware Keamanan:** Setiap *update* (`message` dan `callback_query`) wajib diperiksa terhadap `ALLOWED_TELEGRAM_IDS`. Permintaan dari User ID tidak terdaftar langsung diabaikan tanpa respons operasional.
* **Perintah & Interaksi (sesuai ruang lingkup PRD):**
  * `/draft` — Menampilkan daftar konten berstatus `DRAFT`.
  * `/tanggal <YYYY-MM-DD>` — Mencari konten berdasarkan tanggal pembuatan (`CREATED_AT`).
  * **Tombol Inline pada konten:** Pratinjau (`SINGLE_POST` 1 foto; `CAROUSEL` 1 album sesuai urutan nomor file; caption dikirim sebagai pesan terpisah), Ubah Caption, Setujui (memindahkan ke `APPROVED` dan memunculkan tombol **Jadwalkan**), serta tombol **Sekarang** / **Jadwal Baru** pada notifikasi Retry dan Jadwal Terlewat.

### 4.3 Instagram Graph API

* Host: `graph.instagram.com` dengan izin `instagram_business_basic` dan `instagram_business_content_publish`.
* **Pengelolaan Token:** Pada saat *startup*, Bot **selalu memprioritaskan token dari tabel `tokens` di Postgres** jika tersedia; `IG_ACCESS_TOKEN` di *environment variable* hanya dipakai untuk inisialisasi pertama kali ketika tabel kosong. Token diperpanjang otomatis jika sisa masa berlaku kurang dari 14 hari; jika gagal, Bot mengirim notifikasi ke Telegram.
* **Alur Container & Publish:**
  1. Periksa kuota publikasi melalui endpoint `content_publishing_limit`.
  2. Buat container media (untuk `CAROUSEL`, buat *child container* `is_carousel_item=true` sesuai urutan file, lalu buat *parent container*).
  3. Simpan `CONTAINER_ID` ke Postgres dan `PUBLISHING_LOG` sebelum lanjut.
  4. Lakukan *polling* `status_code` setiap 10 detik (maksimal 5 menit). **Fail-fast:** hentikan *polling* segera jika `status_code` mengembalikan `ERROR` atau `EXPIRED` (baik pada *child* maupun *parent container*).
  5. Setelah `FINISHED`, lakukan pemeriksaan akhir ke Sheets, catat `publish_attempted_at` di Postgres, lalu panggil `media_publish` tepat satu kali.

---

## 5. Alur Kerja Inti

### 5.1 Scheduler & Jadwal Terlewat

* Setiap 60 detik, scheduler mengambil job `PENDING` yang `run_at <= NOW()` diurutkan dari yang paling lama.
* Job dianggap **terlewat** hanya jika `NOW() - run_at > LATE_TOLERANCE_MINUTES` (10 menit) **dan** keterlambatan terjadi karena aplikasi mati/tidak memproses (bukan karena sedang menunggu antrean worker yang sibuk).
* Job yang terlewat diubah menjadi `WAITING_USER`, dan Bot mengirim notifikasi Telegram dengan pilihan **Sekarang** atau **Jadwal Baru**.

### 5.2 Worker & Eksekusi Serial

1. **Penguncian:** Worker mengambil Postgres *advisory lock* global agar hanya 1 job yang berjalan di satu waktu (aman terhadap proses ganda saat *deploy* ulang).
2. **Pemeriksaan Awal Sheets (Wajib):** Baca ulang baris `CONTENT_ID` di `CONTENTS`. Lanjut hanya jika baris ada, `STATUS === 'APPROVED'`, dan `SCHEDULED_AT` cocok dengan jadwal job. Jika tidak cocok atau baris dihapus, ubah job menjadi `CANCELLED`, catat alasan operasional, dan hentikan.
3. **Kunci Status:** Ubah `CONTENTS.STATUS` menjadi `PUBLISHING` dan tambah baris baru di `PUBLISHING_LOG` (`STARTED_AT`, `ATTEMPT_NUMBER`).
4. **Unduh & Validasi Aset:** Unduh gambar dari `DRIVE_FOLDER_ID` ke penyimpanan sementara VPS dan jalankan seluruh aturan validasi (Bagian 5.3).
5. **Container Instagram:** Buat container dan tunggu hingga `FINISHED`.
6. **Pemeriksaan Akhir Sheets (Wajib):** Baca ulang `CONTENTS` sebelum memanggil `media_publish`. Pastikan baris masih ada dan `STATUS === 'PUBLISHING'`. Jika tidak, batalkan publikasi tanpa memanggil Instagram.
7. **Publikasi:** Simpan timestamp `publish_attempted_at` ke Postgres, lalu panggil `media_publish`.
8. **Penyelesaian:** Catat `INSTAGRAM_POST_ID`, `PUBLISHED_AT`, ubah `CONTENTS.STATUS` menjadi `PUBLISHED`, perbarui `PUBLISHING_LOG` (`RESULT=SUCCESS`) dan `SCHEDULE_HISTORY` (`SCHEDULE_STATUS=COMPLETED`), pindahkan folder Drive ke `PUBLISHED/<CONTENT_ID>`, hapus file sementara, dan kirim notifikasi berhasil.
   * *Catatan:* Jika kegagalan terjadi pada langkah pencatatan (langkah 8) setelah `INSTAGRAM_POST_ID` diterima, sistem hanya mengulang pencatatan/pemindahan folder—tidak pernah mengulang `media_publish`.

### 5.3 Validasi Sebelum Publikasi

Semua aturan berikut wajib lolos sebelum pembuatan container:

| Aspek | Aturan |
| --- | --- |
| Format File | Ekstensi `.jpg` dan *magic bytes* valid JPEG (via `sharp`) |
| Rasio | 4:5 dengan toleransi ±1% |
| Dimensi & Ukuran | Lebar minimal 320 px, ukuran file maksimal 8 MB (batas teknis IG API); 1080 × 1350 px disarankan |
| Jumlah & Format | Mengikuti `CONTENTS.FORMAT`: `SINGLE_POST` wajib 1 gambar; `CAROUSEL` wajib 2–10 gambar |
| Penamaan & Urutan | Wajib `slide-1.jpg`, `slide-2.jpg`, ..., berurutan tanpa nomor yang melompat |
| Caption | Tidak kosong, maksimal 2.200 karakter |

Jika validasi gagal: publikasi dibatalkan, `CONTENTS.STATUS` menjadi `FAILED`, `LAST_ERROR` diisi detail penyebab, `PUBLISHING_LOG` dicatat `FAILED`, `SCHEDULE_HISTORY` dicatat `FAILED`, folder dipindahkan ke `FAILED/<CONTENT_ID>` jika memungkinkan, file sementara dibersihkan, dan notifikasi dikirim ke Telegram.

### 5.4 Penjadwalan Ulang, Jadwal Terlewat, & Retry

Agar tidak melanggar *partial unique index* di Postgres dan menjaga riwayat di `SCHEDULE_HISTORY`, setiap penjadwalan ulang wajib menandai jadwal lama terlebih dahulu:

* **Jadwal Terlewat (`RESCHEDULE`):**
  1. Ubah baris `SCHEDULE_HISTORY` lama menjadi `SUPERSEDED` dan job Postgres lama (`WAITING_USER`) menjadi `CANCELLED`.
  2. Tentukan waktu target: waktu saat tombol ditekan (untuk **Sekarang**) atau waktu mendatang pilihan pengguna (untuk **Jadwal Baru**).
  3. Tambah baris baru di `SCHEDULE_HISTORY` dengan `SCHEDULE_TYPE = RESCHEDULE` dan `SCHEDULE_STATUS = PENDING`.
  4. Perbarui `CONTENTS.SCHEDULED_AT`. `RETRY_COUNT` **tidak bertambah**.
  5. Buat job baru di Postgres (`PENDING`) agar diproses sesuai urutan antrean.
* **Retry Konten `FAILED` (`RETRY`):**
  1. Bot menampilkan `LAST_ERROR` dan meminta konfirmasi pengguna bahwa penyebab kegagalan telah ditangani.
  2. Setelah dikonfirmasi, ubah `CONTENTS.STATUS` menjadi `APPROVED`, pindahkan folder `FAILED/<CONTENT_ID>` → `APPROVED/<CONTENT_ID>`, dan tambah `RETRY_COUNT` (+1).
  3. Tentukan waktu target: **waktu saat tombol ditekan** (untuk **Sekarang**) atau **waktu mendatang pilihan pengguna** (untuk **Jadwal Baru**).
  4. Tambah baris baru di `SCHEDULE_HISTORY` dengan `SCHEDULE_TYPE = RETRY` dan `SCHEDULE_STATUS = PENDING`, lalu perbarui `CONTENTS.SCHEDULED_AT`.
  5. Masukkan job baru ke ujung antrean Postgres (`PENDING`). Pilihan **Sekarang** tetap mengikuti antrean dan tidak memotong pekerjaan yang sedang berjalan.

### 5.5 Penanganan Hasil `UNCERTAIN`

Terjadi jika `publish_attempted_at` sudah tercatat namun respons `media_publish` mengalami *timeout* atau koneksi terputus:
1. Job diubah ke `UNCERTAIN`, `PUBLISHING_LOG.RESULT` diisi `UNCERTAIN`, `CONTENTS.STATUS` tetap `PUBLISHING`, dan file media sementara **dipertahankan**. Worker dibebaskan agar antrean konten lain tidak terhenti.
2. Proses verifikasi memeriksa status `CONTAINER_ID` dan daftar media terbaru akun Instagram secara berkala (3 kali dengan jeda bertahap).
3. Jika ditemukan sudah terbit (`PUBLISHED`), selesaikan seperti Langkah 8 Worker.
4. Jika tetap belum bisa dipastikan, kirim notifikasi ke pengguna untuk pemeriksaan manual di Instagram. Bot **tidak pernah** mengulang `media_publish` secara otomatis.

### 5.6 Pemulihan Setelah VPS Restart

Saat aplikasi menyala (`index.ts` sebelum scheduler aktif):
1. Bersihkan file media sementara yang yatim (*orphan*) di disk, kecuali yang terkait job `UNCERTAIN`.
2. Evaluasi job `RUNNING` yang tertinggal:
   * Jika `publish_attempted_at` kosong → tandai `FAILED` di Postgres & Sheets (siap di-Retry).
   * Jika `publish_attempted_at` terisi → ubah ke `UNCERTAIN` dan jalankan alur verifikasi (Bagian 5.5).
3. Cocokkan ulang semua job `PENDING` dengan Google Sheets; batalkan jika baris hilang atau status bukan `APPROVED`, dan tandai `WAITING_USER` jika sudah melewati toleransi keterlambatan (10 menit).
4. Jika tabel `jobs` kosong (misal setelah pemulihan database), bangun ulang antrean dari baris `CONTENTS` yang berstatus `APPROVED` dan memiliki `SCHEDULED_AT`, serta periksa baris berstatus `PUBLISHING` melalui `PUBLISHING_LOG` dan `CONTAINER_ID`.

---

## 6. Keamanan & Pengelolaan Media Sementara

* **URL Media Sementara:** Disajikan via Fastify pada `GET /media/:token` menggunakan token acak kriptografis (32-byte hex), HTTPS wajib aktif, berlaku maksimal 24 jam. File dihapus segera setelah publikasi terkonfirmasi `PUBLISHED` atau gagal definitif `FAILED` (ditahan jika `UNCERTAIN`).
* **Kapasitas Disk:** Total media sementara dibatasi `MEDIA_MAX_BYTES` (1 GiB). Sebelum mengunduh aset baru, Bot memeriksa ruang tersisa dan membersihkan file kedaluwarsa.
* **Kredensial:** Disimpan sepenuhnya melalui *environment variable* dan tabel `tokens` terenkripsi (AES-256-GCM menggunakan `TOKEN_ENCRYPTION_KEY`). Tidak pernah ditulis ke log, Sheets, pesan Telegram, atau repository.

```env
TELEGRAM_BOT_TOKEN=
TELEGRAM_MODE=polling
ALLOWED_TELEGRAM_IDS=
DATABASE_URL=
GOOGLE_SERVICE_ACCOUNT_JSON_BASE64=
SHEET_ID=
DRIVE_APPROVED_FOLDER_ID=
DRIVE_PUBLISHED_FOLDER_ID=
DRIVE_FAILED_FOLDER_ID=
IG_USER_ID=
IG_ACCESS_TOKEN=
IG_APP_SECRET=
TOKEN_ENCRYPTION_KEY=
PUBLIC_BASE_URL=
DRY_RUN=true
SCHEDULER_INTERVAL_SECONDS=60
LATE_TOLERANCE_MINUTES=10
MEDIA_MAX_BYTES=1073741824
```

---

## 7. Logging, Pengujian, & Peluncuran

* **Logging:** Log teknis berformat JSON terstruktur (dengan *redaction* otomatis untuk token/secret), rotasi harian dengan retensi 14 hari. Endpoint `GET /health` mengembalikan status aplikasi dan hasil ping PostgreSQL.
* **Mode Aman (`DRY_RUN=true`):** Menjalankan seluruh alur end-to-end (Sheets, Drive, validasi, antrean, hingga persiapan container) tanpa mengeksekusi `media_publish` ke Instagram. Publikasi ke akun Instagram asli CLDZ hanya diaktifkan setelah seluruh tahap uji lulus dan ada persetujuan eksplisit pengguna.

| Tahap | Ruang Lingkup Uji | Kriteria Lulus |
| --- | --- | --- |
| 1 | Infrastruktur Altare, Postgres, HTTPS, `/health` | Aplikasi dan bot berjalan stabil 24–48 jam tanpa *sleep* |
| 2 | Integrasi Google Drive & Sheets | Baca/tulis per header dan pindah folder flat (`DRAFT` → `APPROVED`/`PUBLISHED`/`FAILED`) berhasil |
| 3 | Alur Penuh (`DRY_RUN=true` di Sheets uji) | `/draft`, `/tanggal`, pratinjau, approve, ubah caption, jadwal, validasi gagal, retry, jadwal terlewat, dan simulasi restart berjalan sesuai PRD |
| 4 | Akun Instagram Percobaan | Publikasi `SINGLE_POST` dan `CAROUSEL` berhasil tanpa duplikasi |
| 5 | Produksi (Akun CLDZ) | Persetujuan eksplisit pengguna dan `DRY_RUN=false` |

---

## 8. Hal yang Perlu Diverifikasi di Awal (Tahap 1 & 2)

1. **Uptime Altare Always Free:** Memastikan aplikasi tidak masuk mode *idle/sleep* ketika tidak ada *traffic* HTTP masuk (jika *idle*, siapkan *ping* berkala ke `/health` atau aktifkan `TELEGRAM_MODE=webhook`).
2. **Izin Pindah Folder Service Account di Drive Pribadi:** Memastikan Service Account dapat mengganti `parent` folder `<CONTENT_ID>` antar folder status di Google Drive pribadi. Jika terkendala izin Drive pribadi, ganti `src/google/auth.ts` menggunakan OAuth2 refresh token akun pemilik Drive.