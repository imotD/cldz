# TASKS.md — Checklist Implementasi CLDZ

Kerjakan berurutan per tahap. **1 Tahap = 1 Branch = 1 Pull Request ke `main`.**
Jangan lanjut ke tahap berikutnya sebelum PR tahap sebelumnya disetujui dan di-merge pengguna.

---

## Tahap 1 — Infrastruktur Dasar, Database, & Kerangka Bot
**Branch:** `feat/tahap-1-infrastruktur`  
**Rujukan bacaan:** `CLDZ_SPEC_v1.0.md` Bagian 2 (Env), Bagian 3 (Skema SQL), Bagian 6.1 (`/health`).

- [x] Inisialisasi proyek Node.js 22 + TypeScript (`strict: true`), `package.json`, `tsconfig.json`, `.gitignore`, dan `.env.example`.
- [x] Buat `src/config.ts` untuk validasi *fail-fast* seluruh environment variable.
- [x] Buat logger JSON terstruktur dengan *redaction* otomatis untuk token/secret.
- [x] Buat `src/db/client.ts` (driver `pg`) + runner migrasi SQL polos + `src/db/migrations/001_init.sql` (`schema_migrations`, `jobs`, `tokens`, `chat_state`, `media`, *partial unique index*).
- [x] Buat server `Fastify` dengan endpoint `GET /health` (cek koneksi Postgres & status `dryRun`).
- [x] Buat kerangka bot `grammY` (`TELEGRAM_MODE=polling|webhook`) + middleware keamanan `ALLOWED_TELEGRAM_IDS`.
- [x] Buat `src/index.ts` (jalankan migrasi, Fastify, Bot, dan *graceful shutdown*).
- [x] Tambahkan unit test untuk `config.ts` dan middleware `ALLOWED_TELEGRAM_IDS`.

**Kriteria Lulus:** `typecheck`, `test`, `build` lulus; siap deploy ke Altare untuk uji `/health` dan uptime 24–48 jam.

---

## Tahap 2 — Integrasi Google Sheets & Google Drive
**Branch:** `feat/tahap-2-google-integration`  
**Rujukan bacaan:** `CLDZ_SPEC_v1.0.md` Bagian 4 (ID, Waktu, Sheets); `CLDZ_TDD_v1.1.md` Bagian 4.1 (Drive).

- [x] Buat `src/google/auth.ts` menggunakan Service Account (`GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`) terisolasi agar mudah diganti ke OAuth2 jika diperlukan.
- [x] Buat `src/google/sheets.ts`:
  - [x] Pemetaan kolom dinamis berdasarkan nama *header* baris 1 & pencarian baris berdasarkan ID.
  - [x] Helper baca/tulis `CONTENTS`, *append* + update status `SCHEDULE_HISTORY`, dan *append* + update hasil `PUBLISHING_LOG`.
  - [x] Helper format waktu ISO 8601 WIB (`+07:00`) dan generator ID (`SCH-<ULID>`, `LOG-<ULID>`).
- [x] Buat `src/google/drive.ts`:
  - [x] Ambil daftar file gambar langsung dari `DRIVE_FOLDER_ID` & unduh ke path lokal.
  - [x] Pindah folder `<CONTENT_ID>` secara *flat* ke `APPROVED/`, `PUBLISHED/`, atau `FAILED/` (hanya ganti `parent`, tanpa buat subfolder tanggal).
- [x] Tambahkan unit test untuk pemetaan header Sheets, format WIB, dan urutan file Drive.

**Kriteria Lulus:** `typecheck`, `test`, `build` lulus; siap uji integrasi nyata pada Sheets uji dan Drive pribadi.

---

## Tahap 3 — Media, Alur Bot Telegram, Antrean, & Pemulihan (`DRY_RUN=true`)
**Branch:** `feat/tahap-3-core-workflow`  
**Rujukan bacaan:** `CLDZ_SPEC_v1.0.md` Bagian 5 (Telegram), Bagian 6.2 (`/media/:token`), Bagian 8 (Validasi); `CLDZ_TDD_v1.1.md` Bagian 5 (Alur Kerja & Pemulihan).

- [x] Buat modul `src/media/`:
  - [x] `downloader.ts` — Unduh aset dari Drive dengan pengecekan batas `MEDIA_MAX_BYTES` (1 GiB).
  - [x] `validator.ts` — Validasi ketat (`slide-N.jpg` berurutan, `sharp` JPEG, lebar ≥320px, ukuran ≤8 MB, rasio 4:5 ±1%, jumlah sesuai `FORMAT`, caption 1–2200 karakter).
  - [x] `server.ts` — Endpoint `GET /media/:token` (token 32-byte hex, berlaku 24 jam).
  - [x] `cleanup.ts` — Bersihkan file selesai, kedaluwarsa, dan *orphan* saat startup (kecuali milik job `UNCERTAIN`).
- [x] Buat modul `src/bot/`:
  - [x] Perintah `/draft` dan `/tanggal <YYYY-MM-DD>`.
  - [x] Handler *callback* (`pv:`, `ed:`, `ap:`, `sc:`, `rt_ask:`, `rt_ok:`, `rt_now:`, `rt_new:`, `ms_now:`, `ms_new:`).
  - [x] Handler `chat_state` (ubah caption & input jadwal `YYYY-MM-DD HH:mm` WIB).
  - [x] Seluruh notifikasi operasional (persetujuan, jadwal, berhasil, gagal, validasi gagal, jadwal terlewat).
- [x] Buat modul `src/queue/`:
  - [x] `scheduler.ts` — Polling tiap 60 detik, deteksi jadwal terlewat (>10 menit saat app mati) → `WAITING_USER`.
  - [x] `worker.ts` — Eksekusi serial via `pg_try_advisory_lock(728391001)`, cek awal Sheets, kunci `PUBLISHING`, validasi, cek akhir Sheets, simulasi `DRY_RUN=true`.
  - [x] `recovery.ts` — Pemulihan startup untuk job `RUNNING`, `PENDING`, `PUBLISHING` tertinggal, dan rebuild antrean jika tabel `jobs` kosong.
- [x] Tambahkan unit test untuk `validator.ts`, parser jadwal WIB, logika `scheduler`/`recovery`, dan transisi status.

**Kriteria Lulus:** Alur penuh end-to-end berjalan mulus di Sheets uji dengan `DRY_RUN=true`.

---

## Tahap 4 — Integrasi Instagram Graph API
**Branch:** `feat/tahap-4-instagram-api`  
**Rujukan bacaan:** `CLDZ_SPEC_v1.0.md` Bagian 7 (Instagram Graph API).

- [x] Buat `src/instagram/token.ts` — Enkripsi AES-256-GCM di tabel `tokens` (prioritas Postgres saat startup, `IG_ACCESS_TOKEN` SUAT hanya *seed* awal), cek validitas harian via `GET /me/assigned_instagram_accounts` + notifikasi Telegram jika invalid.
- [x] Buat `src/instagram/container.ts` — Cek `content_publishing_limit`, buat container `SINGLE_POST` & `CAROUSEL`, simpan `CONTAINER_ID`, polling `status_code` tiap 10 detik maks 5 menit (*fail-fast* pada `ERROR`/`EXPIRED`).
- [x] Buat `src/instagram/publish.ts` — Simpan `publish_attempted_at` sebelum `media_publish`, hormati `DRY_RUN=true`.
- [x] Buat `src/instagram/verify.ts` — Verifikasi otomatis `UNCERTAIN` (3 percobaan bertahap cek container & media terbaru) tanpa pernah mengulang `media_publish`.
- [x] Sambungkan `src/instagram/` ke `src/queue/worker.ts` dan `src/queue/recovery.ts`.
- [x] Tambahkan unit test (*mock* HTTP) untuk polling container, enkripsi token, dan `UNCERTAIN`.

**Kriteria Lulus:** Uji publikasi nyata `SINGLE_POST` dan `CAROUSEL` di akun Instagram percobaan berhasil tanpa duplikasi.

---

## Tahap 5 — Persiapan Produksi (Akun CLDZ)
**Branch:** `feat/tahap-5-production-ready`  
**Rujukan bacaan:** `CLDZ_PRD_v1.5.md` Bagian 20 (Kriteria Penerimaan).

- [x] Verifikasi seluruh Kriteria Penerimaan pada PRD Bagian 20.
- [x] Buat `RUNBOOK.md` operasional (penanganan `UNCERTAIN`, restart, dan rotasi token).
- [x] Pastikan `DRY_RUN=true` tetap menjadi default di kode dan `.env.example`.