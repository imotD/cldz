# SETUP_MANUAL.md — Panduan Konfigurasi Manual (Untuk Pemilik Proyek)

Dokumen ini berisi langkah-langkah manual yang perlu kamu siapkan di luar kode untuk mengisi seluruh nilai `.env` dan menghubungkan layanan eksternal (Google, Telegram, Instagram, Altare, dan GitHub).

---

## 1. Telegram Bot (`TELEGRAM_BOT_TOKEN` & `ALLOWED_TELEGRAM_IDS`)

1. Buka Telegram, cari **`@BotFather`**, lalu kirim perintah `/newbot`.
2. Ikuti instruksi nama dan username bot hingga kamu mendapatkan **HTTP API Token** → simpan sebagai `TELEGRAM_BOT_TOKEN`.
3. Untuk mendapatkan **User ID Telegram** kamu sendiri:
   * Cari bot **`@userinfobot`** di Telegram, kirim `/start`.
   * Salin angka `Id` (contoh: `123456789`) → simpan sebagai `ALLOWED_TELEGRAM_IDS`. Jika ada lebih dari satu admin, pisahkan dengan koma (`123456789,987654321`).

---

## 2. Google Cloud Service Account (`GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`)

1. Buka [Google Cloud Console](https://console.cloud.google.com/) dan buat **Project baru** (misal: `cldz-ig-automation`).
2. Di menu **APIs & Services → Library**, cari dan klik **Enable** untuk dua API berikut:
   * **Google Drive API**
   * **Google Sheets API**
3. Di menu **IAM & Admin → Service Accounts**, klik **Create Service Account**:
   * Isi nama (misal: `cldz-bot`), klik **Create and Continue** → **Done**.
   * Catat alamat email Service Account yang terbentuk (format: `cldz-bot@<project-id>.iam.gserviceaccount.com`).
4. Klik Service Account yang baru dibuat → buka tab **Keys** → **Add Key → Create new key** → pilih **JSON** → file `.json` akan terunduh.
5. Ubah isi file JSON tersebut menjadi **Base64 satu baris** (simpan hasilnya sebagai `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64`):
   * **Linux / macOS:** `base64 -w 0 service-account.json` (macOS: `base64 -i service-account.json | tr -d '\n'`)
   * **Windows PowerShell:** `[Convert]::ToBase64String([IO.File]::ReadAllBytes("service-account.json"))`
6. Simpan file `.json` asli di tempat aman pribadi (jangan pernah di-upload ke GitHub).

---

## 3. Google Drive & Google Sheets (`SHEET_ID` & `DRIVE_*_FOLDER_ID`)

1. Buat struktur folder di Google Drive pribadi kamu:
   ```text
   CLDZ/
   ├── BRAND_ASSETS/
   ├── CONTENT/
   │   ├── DRAFT/
   │   ├── APPROVED/
   │   ├── PUBLISHED/
   │   └── FAILED/
   └── CLDZ_Content_Manager (Google Sheets)
   ```
2. **Bagikan folder `CLDZ/`:** Klik kanan folder `CLDZ` → **Share** → masukkan **email Service Account** dari Langkah 2 → set hak akses sebagai **Editor** → klik **Share**.
3. **Ambil ID Folder:** Buka masing-masing folder (`APPROVED`, `PUBLISHED`, `FAILED`) di browser, lalu salin ID di bagian akhir URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`):
   * `DRIVE_APPROVED_FOLDER_ID`
   * `DRIVE_PUBLISHED_FOLDER_ID`
   * `DRIVE_FAILED_FOLDER_ID`
4. **Siapkan Google Sheets (`CLDZ_Content_Manager`):**
   * Salin ID dari URL (`https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit`) → simpan sebagai `SHEET_ID`.
   * Buat 4 tab dengan nama persis: `README`, `CONTENTS`, `SCHEDULE_HISTORY`, `PUBLISHING_LOG`.
   * Isi **baris ke-1 (header)** pada 3 tab operasional secara persis:
     * **`CONTENTS`:** `CONTENT_ID`, `TITLE`, `CONTENT_TYPE`, `FORMAT`, `CREATED_AT`, `DRIVE_FOLDER_ID`, `CAPTION`, `STATUS`, `SCHEDULED_AT`, `APPROVED_AT`, `PUBLISHED_AT`, `INSTAGRAM_POST_ID`, `RETRY_COUNT`, `LAST_ERROR`
     * **`SCHEDULE_HISTORY`:** `SCHEDULE_ID`, `CONTENT_ID`, `SCHEDULED_AT`, `SCHEDULE_TYPE`, `CREATED_AT`, `SCHEDULE_STATUS`
     * **`PUBLISHING_LOG`:** `LOG_ID`, `CONTENT_ID`, `SCHEDULE_ID`, `ATTEMPT_NUMBER`, `STARTED_AT`, `FINISHED_AT`, `RESULT`, `ERROR_MESSAGE`, `CONTAINER_ID`, `INSTAGRAM_POST_ID`

---

## 4. Instagram Graph API (`IG_USER_ID`, `IG_ACCESS_TOKEN`, `IG_APP_SECRET`)

Proyek ini menggunakan **Instagram API with Unified Login** (berbasis *Facebook Login for Business*, tanpa wajib Facebook Page, host `https://graph.facebook.com/v22.0`).

1. Pastikan akun Instagram (akun percobaan untuk Tahap 4, lalu akun CLDZ untuk Tahap 5) sudah bertipe **Professional (Creator atau Business)**.
2. Buka [Meta for Developers](https://developers.facebook.com/) → **My Apps → Create App** → pilih use case **Kelola pesan & konten di Instagram** (*Manage messaging & content on Instagram*).
3. Di menu **App Settings → Basic**, salin **App Secret** → simpan sebagai `IG_APP_SECRET`.
4. Di pengaturan **Instagram API with Unified Login** (*Facebook Login for Business*):
   * Pastikan izin (*permissions*) berikut aktif: `instagram_basic` dan `instagram_content_publish`.
   * Generate **Business Integration System User Access Token (SUAT)** (diawali `EAA...`) → simpan sebagai `IG_ACCESS_TOKEN`.
   * Ambil **Instagram User ID** dari `GET https://graph.facebook.com/v22.0/me/assigned_instagram_accounts?fields=id,username,name&access_token=<IG_ACCESS_TOKEN>` → simpan nilai `id` sebagai `IG_USER_ID`.

---

## 5. Generate Kunci Enkripsi Token (`TOKEN_ENCRYPTION_KEY`)

Jalankan salah satu perintah berikut di terminal untuk membuat kunci acak 32 byte (64 karakter hex):
* **Node.js:** `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
* **OpenSSL:** `openssl rand -hex 32`

Simpan hasilnya sebagai `TOKEN_ENCRYPTION_KEY`. *(Jangan diubah setelah aplikasi berjalan agar token di Postgres tetap bisa didekripsi.)*

---

## 6. Hosting Altare & PostgreSQL (`DATABASE_URL` & `PUBLIC_BASE_URL`)

1. Login ke dashboard **Altare**, buat **1 App (Node.js 22)** dan **1 Database PostgreSQL**.
2. Salin connection string Postgres → simpan sebagai `DATABASE_URL`.
3. Hubungkan domain kamu ke App Altare dan pastikan **SSL/HTTPS aktif** → simpan URL utamanya tanpa garis miring di akhir (contoh: `https://cldz.domainkamu.com`) sebagai `PUBLIC_BASE_URL`.
4. Masukkan seluruh variabel `.env` dari `CLDZ_SPEC_v1.0.md` Bagian 2 ke menu **Environment Variables** di Altare. Pastikan `DRY_RUN=true` selama masa pengujian Tahap 1–4.

---

## 7. Setup GitHub CLI (Agar Agent Bisa Bikin & Baca PR Otomatis)

Jika kamu menjalankan *coding agent* di mesin lokal/VM:
1. Install GitHub CLI (`gh`) jika belum ada.
2. Jalankan `gh auth login` dan pilih akun GitHub pemilik repo privat CLDZ.
3. Setelah login, agent dapat menjalankan `gh pr create` dan membaca komentar review kamu lewat `gh pr view`.

---

## 8. Checklist Operasional Tambahan (Wajib Cek Sebelum Mulai)

- [ ] **Branch Protection di GitHub (`main`):** Buka *Settings → Branches* di repo GitHub, tambahkan aturan untuk `main`, lalu aktifkan **Require a pull request before merging**. Ini memastikan agent secara teknis tidak bisa *push* langsung ke `main`.
- [ ] **Drive & Sheets Khusus Uji Coba (Staging):** Buat 1 folder Drive uji dan 1 file `CLDZ_Content_Manager_TEST` (salinan 4 tab + header yang persis sama) untuk pengujian Tahap 2 & 3 agar data produksi tetap bersih.
- [ ] **Akun Instagram Percobaan (Tahap 4):** Siapkan 1 akun IG *dummy* bertipe Creator/Business dan daftarkan sebagai *Tester* di Meta App (selama di *Development Mode*, tidak perlu melewati *Meta App Review*) agar uji publikasi nyata tidak menyentuh akun asli CLDZ.
- [ ] **Monitor Eksternal untuk `/health`:** Pasang pemantau gratis (misalnya UptimeRobot) untuk *ping* `https://<domain>/health` setiap 5 menit. Jika VPS Altare mati atau *sleep*, kamu langsung mendapat peringatan meski bot Telegram sedang tidak aktif.
- [ ] **Kunci Format Input di Sisi Hulu (Gemini):** Pastikan alur/prompt pembuatan konten di Gemini selalu menghasilkan format yang sesuai validasi bot (nama file `slide-1.jpg` berurutan, format `.jpg`, rasio 4:5, dan 8 kolom awal di Sheets terisi lengkap) agar tidak sering berakhir `FAILED`.