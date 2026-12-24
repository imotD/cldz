# RUNBOOK.md — Panduan Operasional CLDZ Instagram Automation

Panduan operasional harian untuk layanan **Otomatisasi Publikasi Instagram CLDZ** yang berjalan di **Altare (Node.js 22 container)** + **Managed PostgreSQL** + **Cloudflare HTTPS**.

---

## 1. Arsitektur & Endpoint Produksi

| Komponen | Lokasi / Nilai |
| --- | --- |
| Aplikasi | Altare Node.js 22 container (`/home/container`, entry `dist/index.js`) |
| Port internal | Allocation port Altare (saat ini `27787`, disesuaikan di `PORT` `.env`) |
| Domain publik | `https://botmedia.harisiskatio.web.id` (Cloudflare Proxied → Origin Rule port `27787`, SSL `Flexible`) |
| Health check | `GET https://botmedia.harisiskatio.web.id/health` |
| Database | Altare Managed PostgreSQL (`DATABASE_URL`, gunakan `?sslmode=no-verify` atau CA cert) |
| Source of truth | Google Sheets (`CLDZ_Content_Manager`) |
| Penyimpanan aset | Google Drive (`DRAFT/`, `APPROVED/`, `PUBLISHED/`, `FAILED/`) |
| Instagram API | Unified Login (`https://graph.facebook.com/v22.0`, token SUAT `EAA...`) |

---

## 2. Startup Command & Pembaruan Kode

### Startup Command (Altare)
```bash
if [ ! -f /home/container/package.json ]; then git clone -b main "https://imotD:${ACCESS_TOKEN}@github.com/imotD/cldz.git" /tmp/cldz && cp -a /tmp/cldz/. /home/container/ && rm -rf /tmp/cldz; fi; if [[ -d .git ]] && [[ ${AUTO_UPDATE} == "1" ]]; then git pull; fi; /usr/local/bin/npm ci && /usr/local/bin/npm run build && /usr/local/bin/node --env-file=.env /home/container/dist/index.js
```

### Restart / Deploy Update Baru
1. Pastikan PR sudah di-merge ke `main`.
2. Pastikan `AUTO_UPDATE=1` dan `ACCESS_TOKEN` (Fine-grained PAT, *Contents: Read-only*) aktif di tab **Startup** Altare.
3. Klik **Restart** di console Altare (aman — *graceful shutdown* menutup bot, Fastify, dan pool Postgres dengan rapi).
4. Verifikasi setelah startup:
   ```bash
   curl https://botmedia.harisiskatio.web.id/health
   ```
   Respons normal: `{"status":"ok","db":"up","dryRun":true|false,"timestamp":"...+07:00"}`.

> **Catatan:** Jangan restart tepat di detik bot sedang mengirim `media_publish` saat `DRY_RUN=false`. Jika tetap terjadi, mekanisme `UNCERTAIN` akan mencegah publikasi ganda.

---

## 3. Penanganan Status `UNCERTAIN`

Status `UNCERTAIN` terjadi jika `media_publish` sudah dicoba (`publish_attempted_at` terisi) tetapi respons tidak pasti (timeout, putus koneksi, HTTP 5xx, atau aplikasi restart di tengah proses).

**Aturan keras:** Sistem **tidak pernah** mengulang `media_publish` secara otomatis.

### Langkah Penanganan Manual
1. **Tunggu verifikasi otomatis:** Bot mencoba memeriksa status container dan 5 media terbaru hingga 3 kali (jeda 30s, 60s, 120s).
2. Jika tetap tidak pasti, cek **akun Instagram CLDZ** secara manual:
   - **Kasus A — Postingan SUDAH terbit di Instagram:**
     1. Salin ID/URL postingan dari Instagram.
     2. Perbarui Google Sheets tab `CONTENTS`: `STATUS=PUBLISHED`, `PUBLISHED_AT`, `INSTAGRAM_POST_ID`, kosongkan `LAST_ERROR`.
     3. Perbarui `PUBLISHING_LOG` baris terkait: `RESULT=SUCCESS`, `FINISHED_AT`, `INSTAGRAM_POST_ID`.
     4. Perbarui `SCHEDULE_HISTORY`: `SCHEDULE_STATUS=COMPLETED`.
     5. Pindahkan folder konten di Drive ke `PUBLISHED/`.
     6. Perbarui tabel Postgres `jobs`: `UPDATE jobs SET state = 'DONE', post_id = '<POST_ID>', error = NULL, updated_at = NOW() WHERE content_id = '<CONTENT_ID>' AND state = 'UNCERTAIN';`.
   - **Kasus B — Postingan BELUM terbit di Instagram:**
     1. Perbarui `CONTENTS`: `STATUS=FAILED`, `LAST_ERROR=Dikonfirmasi manual belum terbit dari UNCERTAIN`.
     2. Perbarui `PUBLISHING_LOG`: `RESULT=FAILED`, `FINISHED_AT`, `ERROR_MESSAGE`.
     3. Perbarui `SCHEDULE_HISTORY`: `SCHEDULE_STATUS=FAILED`.
     4. Pindahkan folder konten di Drive ke `FAILED/`.
     5. Tandai job `FAILED` di Postgres: `UPDATE jobs SET state = 'FAILED', error = 'Manual confirmed not published', updated_at = NOW() WHERE content_id = '<CONTENT_ID>' AND state = 'UNCERTAIN';`.
     6. Lakukan **Retry** lewat bot Telegram (`/draft` atau tombol Retry pada notifikasi).

---

## 4. Rotasi Token Instagram SUAT (`IG_ACCESS_TOKEN`)

Token dari **Instagram API with Unified Login** adalah **Business Integration System User Access Token (SUAT)** (`EAA...`). Endpoint refresh lama `ig_refresh_token` tidak berlaku; sistem menjalankan pengecekan validitas harian via `GET /me/assigned_instagram_accounts` dan mengirim peringatan ke Telegram jika invalid.

> **Penting:** Saat startup, aplikasi **memprioritaskan token di tabel PostgreSQL `tokens` (`id='instagram_primary'`)**. Mengubah `IG_ACCESS_TOKEN` di `.env` saja **tidak** akan menimpa token lama yang sudah tersimpan di database!

### Prosedur Rotasi Token
1. Buat token SUAT baru di Meta for Developers → *Instagram API with Unified Login* (izin: `instagram_basic`, `instagram_content_publish`).
2. Pastikan token baru valid:
   ```bash
   curl -s "https://graph.facebook.com/v22.0/me/assigned_instagram_accounts?fields=id,username" \
     -H "Authorization: Bearer <TOKEN_BARU>"
   ```
3. Perbarui `IG_ACCESS_TOKEN` di `/home/container/.env` Altare.
4. Hapus baris token lama di PostgreSQL agar aplikasi melakukan *seed* ulang otomatis saat restart:
   ```sql
   DELETE FROM tokens WHERE id = 'instagram_primary';
   ```
5. **Restart** aplikasi di Altare → log harus menampilkan: `Token Instagram di-seed dari env IG_ACCESS_TOKEN ke PostgreSQL`.

> **Peringatan:** Jangan ubah `TOKEN_ENCRYPTION_KEY` setelah aplikasi berjalan. Jika terpaksa diganti, hapus baris `tokens` lalu restart agar di-seed ulang.

---

## 5. Berpindah dari `DRY_RUN=true` ke Produksi (`DRY_RUN=false`)

Lakukan hanya setelah **seluruh** poin ini lulus:
- [ ] Uji `/health` stabil (uptime 24–48 jam) dan monitor eksternal (mis. UptimeRobot) aktif setiap 5 menit.
- [ ] Uji penuh alur `/draft`, `/tanggal`, pratinjau, ubah caption, setujui, jadwalkan, retry, dan jadwal terlewat berhasil dengan `DRY_RUN=true`.
- [ ] Uji publikasi nyata `SINGLE_POST` dan `CAROUSEL` di akun percobaan berhasil tanpa duplikasi.
- [ ] Seluruh folder Google Drive (`DRAFT/`, `APPROVED/`, `PUBLISHED/`, `FAILED/`) dan Google Sheets produksi sudah siap & dibagikan ke Service Account sebagai Editor.
- [ ] `ALLOWED_TELEGRAM_IDS` hanya berisi akun admin yang berwenang.
- [ ] `IG_USER_ID` sudah mengarah ke akun produksi CLDZ (`17841402208810247`).

Setelah disetujui pengguna secara eksplisit:
1. Ubah `DRY_RUN=false` di `/home/container/.env` Altare.
2. **Restart** aplikasi.
3. Verifikasi `https://botmedia.harisiskatio.web.id/health` menampilkan `"dryRun":false`.
4. Pantau publikasi pertama dari awal sampai status `PUBLISHED` di Sheets, folder pindah ke `PUBLISHED/`, dan notifikasi Telegram masuk.

---

## 6. Pemantauan & Troubleshooting Cepat

| Gejala | Cek Cepat |
| --- | --- |
| `/health` mengembalikan `503` (`"db":"down"`) | Cek status database Postgres Altare dan `DATABASE_URL` (termasuk `sslmode=no-verify`). |
| `https://botmedia.harisiskatio.web.id/health` gagal konek | Cek Cloudflare Proxied ON, Origin Rule port `27787`, SSL mode `Flexible`, dan `PORT=27787` di `.env` Altare. |
| Notifikasi `Token Instagram Bermasalah` | Jalankan prosedur **Bagian 4 — Rotasi Token**. |
| Media gagal diambil Instagram | Pastikan `PUBLIC_BASE_URL=https://botmedia.harisiskatio.web.id` (tanpa `/` di akhir) dan dapat diakses publik via HTTPS. |
| Job terlewat setelah downtime | Cek Telegram untuk tombol **Sekarang** / **Jadwal Baru** (tidak langsung diterbitkan otomatis). |
| Ruang disk penuh | Cek folder `MEDIA_TEMP_DIR` (`./tmp/media`); restart aplikasi memicu pembersihan file *orphan* (kecuali milik job `UNCERTAIN`). |
