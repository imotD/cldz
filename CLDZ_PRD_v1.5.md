# Dokumen Kebutuhan Produk (PRD)

# Otomatisasi Publikasi Instagram CLDZ

**Versi:** 1.5  
**Tanggal pembaruan:** 21 Desember 2026  
**Zona waktu:** Asia/Jakarta (WIB)  
**Status:** Dokumen kebutuhan produk

---

# 1. Gambaran Umum

## 1.1 Tujuan

Membangun sistem otomatisasi publikasi konten Instagram CLDZ dengan memanfaatkan:

- Google Gemini untuk membuat konten.
- Google Drive untuk menyimpan aset konten.
- Google Sheets untuk mengelola metadata, status, jadwal, dan riwayat.
- Telegram Bot sebagai antarmuka operasional.
- Instagram Graph API untuk menerbitkan konten.
- VPS sebagai server yang menjalankan sistem otomatisasi.

Sistem bertujuan mengurangi pekerjaan manual dalam proses publikasi tanpa mengambil alih proses editorial dan keputusan pengguna.

## 1.2 Prinsip Utama

1. Pengguna tetap bertanggung jawab atas kualitas, kebenaran, dan persetujuan konten.
2. Gemini bertugas membuat konten berdasarkan instruksi dan materi yang diberikan.
3. Telegram Bot hanya bertugas sebagai asisten operasional, bukan editor atau penilai kualitas konten.
4. Google Drive menjadi penyimpanan permanen aset.
5. Google Sheets menjadi sumber kebenaran utama seluruh metadata dan status konten.
6. Bot hanya boleh menerbitkan konten yang memenuhi seluruh persyaratan dan telah disetujui pengguna.
7. Seluruh publikasi diproses secara berurutan, satu per satu.
8. Sistem harus mampu memulihkan proses setelah VPS mengalami restart atau gangguan.

---

# 2. Ruang Lingkup Sistem

## 2.1 Termasuk dalam Ruang Lingkup

- Pembuatan konten menggunakan Gemini.
- Penyimpanan aset ke Google Drive.
- Pencatatan metadata ke Google Sheets.
- Daftar dan pencarian konten melalui Telegram.
- Pratinjau konten melalui Telegram.
- Persetujuan konten melalui Telegram.
- Perubahan caption melalui Telegram.
- Pengaturan jadwal publikasi.
- Antrean publikasi otomatis.
- Validasi metadata dan aset sebelum publikasi.
- Publikasi melalui Instagram Graph API.
- Pencatatan riwayat publikasi.
- Penanganan kegagalan dan percobaan ulang.
- Notifikasi operasional.
- Pemulihan proses setelah VPS mengalami gangguan.

## 2.2 Tidak Termasuk dalam Ruang Lingkup

- AI untuk menilai kebenaran atau kualitas editorial konten.
- AI untuk mengubah desain gambar.
- Pengeditan visual otomatis.
- Pembuatan konten secara otomatis oleh Telegram Bot.
- Fitur penolakan konten.
- Fitur pembatalan konten.
- Fitur pengarsipan konten.
- Fitur penghapusan konten melalui Telegram Bot.

Fitur yang tidak termasuk dalam ruang lingkup ini tidak boleh dianggap sebagai fitur yang sudah tersedia.

---

# 3. Peran dan Tanggung Jawab

## 3.1 Google Gemini

Gemini bertanggung jawab untuk:

- Membuat konten berdasarkan instruksi pengguna.
- Menentukan jenis konten.
- Menentukan format konten.
- Membuat gambar.
- Membuat caption.
- Membuat identitas konten unik.
- Menyimpan aset ke Google Drive.
- Mencatat metadata konten ke Google Sheets.
- Menetapkan status awal konten menjadi `DRAFT`.

Gemini tidak bertanggung jawab atas proses publikasi Instagram.

## 3.2 Pengguna

Pengguna bertanggung jawab untuk:

- Memeriksa konten.
- Melakukan pemeriksaan fakta.
- Memeriksa kualitas visual.
- Meminta revisi kepada Gemini.
- Menentukan apakah konten layak diterbitkan.
- Memberikan persetujuan.
- Mengatur jadwal publikasi melalui Telegram Bot.
- Memperbaiki aset apabila validasi gagal.

## 3.3 Telegram Bot

Telegram Bot bertanggung jawab untuk:

- Menampilkan daftar konten `DRAFT`.
- Mencari konten berdasarkan tanggal pembuatan.
- Menampilkan pratinjau.
- Menerima persetujuan pengguna.
- Mengubah caption apabila diminta.
- Mengatur jadwal publikasi.
- Mengelola antrean.
- Melakukan validasi teknis.
- Menjalankan publikasi Instagram.
- Mencatat hasil dan riwayat.
- Menangani percobaan ulang.
- Mengirim notifikasi.
- Memulihkan pekerjaan setelah gangguan server.

Telegram Bot tidak boleh mengambil keputusan editorial.

---

# 4. Arsitektur dan Infrastruktur

## 4.1 Komponen Sistem

|Komponen|Fungsi|
|---|---|
|Google Gemini|Pembuatan konten|
|Google Drive|Penyimpanan permanen aset|
|Google Sheets|Basis data metadata dan status|
|Telegram Bot|Antarmuka operasional|
|VPS|Menjalankan aplikasi dan antrean|
|Instagram Graph API|Publikasi konten|
|Domain dan SSL|Menyediakan URL HTTPS untuk media sementara|

## 4.2 Infrastruktur VPS

Spesifikasi awal yang digunakan:

|Komponen|Spesifikasi|
|---|---|
|Runtime|Node.js 22|
|RAM|4 GiB|
|CPU|125% (setara 1,25 vCPU)|
|Penyimpanan|15 GiB|
|Slot aplikasi|1|
|Domain|Disediakan pengguna|
|SSL|HTTPS aktif|

Penyimpanan VPS hanya digunakan untuk kebutuhan operasional sementara, bukan sebagai penyimpanan permanen konten.

Karena hanya tersedia 1 slot aplikasi, Telegram Bot, scheduler, antrean, dan endpoint media sementara dijalankan dalam satu aplikasi.

## 4.3 Zona Waktu

Seluruh jadwal dan pencatatan waktu menggunakan:

`Asia/Jakarta`

Sistem harus konsisten dalam membaca, menyimpan, dan menampilkan waktu agar tidak terjadi kesalahan jadwal.

---

# 5. Pengelolaan Google Drive

## 5.1 Struktur Folder

Struktur Google Drive utama:

```
CLDZ/
├── BRAND_ASSETS/
├── CONTENT/
│   ├── DRAFT/
│   ├── APPROVED/
│   ├── PUBLISHED/
│   └── FAILED/
└── CLDZ_Content_Manager (Google Sheets)
```

Folder `PUBLISHING` tidak dibuat karena `PUBLISHING` merupakan status operasional sementara.

## 5.2 Pengelompokan Konten

Setiap konten memiliki folder sendiri berdasarkan `CONTENT_ID`.

Folder di dalam `DRAFT` dikelompokkan berdasarkan tanggal pembuatan konten, bukan tanggal publikasi.

Contoh di `DRAFT`:

```
CONTENT/
└── DRAFT/
    └── 2026-12-21/
        ├── CLDZ-001/
        │   ├── slide-1.jpg
        │   ├── slide-2.jpg
        │   └── slide-3.jpg
        │
        └── CLDZ-002/
            └── slide-1.jpg
```

Saat folder konten dipindahkan oleh Bot ke `APPROVED`, `PUBLISHED`, atau `FAILED`, folder `<CONTENT_ID>` diletakkan langsung di bawah folder status tujuan tanpa subfolder tanggal (contoh: `CONTENT/APPROVED/CLDZ-001/`).

Gemini bertanggung jawab membuat folder di `DRAFT` dan menyimpan aset.

## 5.3 Pengelolaan Aset

Ketentuan aset:

- Semua gambar wajib berformat `.jpg`.
- Rasio gambar wajib 4:5.
- Ukuran yang disarankan adalah 1080 × 1350 piksel.
- Nama file harus berurutan, seperti `slide-1.jpg`, `slide-2.jpg`, dan seterusnya.
- Penentuan urutan gambar harus berdasarkan nomor pada nama file, bukan urutan hasil pembacaan Google Drive.
- Format berlaku untuk `SINGLE_POST` dan seluruh slide `CAROUSEL`.
- Jumlah gambar carousel maksimal 10.

Bot harus memeriksa ekstensi, dimensi, rasio, keterbacaan, dan kelengkapan gambar.

Apabila aset tidak memenuhi persyaratan:

1. Proses publikasi dibatalkan.
2. Status konten di Google Sheets diubah menjadi `FAILED`.
3. `LAST_ERROR` diisi dengan penyebab kegagalan.
4. Folder konten dipindahkan ke `FAILED` apabila akses Google Drive memungkinkan.
5. Bot mengirim notifikasi kepada pengguna.
6. Pengguna memperbaiki aset melalui Gemini.

Bot tidak boleh melakukan konversi, pemotongan, atau desain ulang gambar secara otomatis.

## 5.4 Akses Folder

Google Sheets menyimpan `DRIVE_FOLDER_ID` sebagai referensi folder konten.

Bot wajib menggunakan ID tersebut untuk mengakses folder terkait.

Bot tidak boleh melakukan pemindaian seluruh Google Drive untuk mencari aset.

---

# 6. Jenis dan Format Konten

## 6.1 Jenis Konten

Sistem mendukung:

- `NEWS`
- `TEXT_OPINION`

## 6.2 Format Konten

Sistem mendukung:

- `SINGLE_POST`
- `CAROUSEL`

`TEXT_OPINION` dapat menggunakan format `SINGLE_POST` maupun `CAROUSEL`.

## 6.3 Identitas Konten

Satu `CONTENT_ID` hanya mewakili satu konten dengan satu format.

Jika satu topik dibuat dalam dua format berbeda, masing-masing harus memiliki `CONTENT_ID` tersendiri.

Contoh:

```
CLDZ-001 → NEWS / SINGLE_POST
CLDZ-002 → NEWS / CAROUSEL
```

Gemini menentukan `CONTENT_TYPE` dan `FORMAT`, kemudian mencatatnya di Google Sheets.

Bot wajib mengikuti nilai tersebut dan tidak boleh menyimpulkan format berdasarkan jumlah gambar.

---

# 7. Pengelolaan Google Sheets

## 7.1 Nama File

`CLDZ_Content_Manager`

File ditempatkan di folder utama `CLDZ/`.

## 7.2 Struktur Tab

Google Sheets memiliki empat tab:

1. `README`
2. `CONTENTS`
3. `SCHEDULE_HISTORY`
4. `PUBLISHING_LOG`

## 7.3 Tab CONTENTS

Satu baris mewakili satu konten.

|Kolom|Keterangan|Pengelola|
|---|---|---|
|`CONTENT_ID`|Identitas unik konten|Gemini|
|`TITLE`|Judul konten|Gemini|
|`CONTENT_TYPE`|Jenis konten|Gemini|
|`FORMAT`|Format konten|Gemini|
|`CREATED_AT`|Waktu pembuatan|Gemini|
|`DRIVE_FOLDER_ID`|ID folder konten|Gemini|
|`CAPTION`|Caption Instagram|Gemini / Bot|
|`STATUS`|Status konten|Gemini / Bot|
|`SCHEDULED_AT`|Jadwal publikasi aktif|Bot|
|`APPROVED_AT`|Waktu persetujuan|Bot|
|`PUBLISHED_AT`|Waktu publikasi berhasil|Bot|
|`INSTAGRAM_POST_ID`|ID posting Instagram|Bot|
|`RETRY_COUNT`|Jumlah percobaan ulang|Bot|
|`LAST_ERROR`|Kesalahan terakhir|Bot|

### Kepemilikan Data

Gemini mengisi delapan kolom pertama, termasuk status awal `DRAFT`.

Telegram Bot mengelola kolom operasional sesuai tindakan pengguna dan hasil proses publikasi.

Pengguna mengatur persetujuan dan jadwal melalui Telegram, bukan dengan mengubah data operasional secara manual di Google Sheets.

## 7.4 Tab SCHEDULE_HISTORY

Satu baris mewakili satu catatan jadwal.

|Kolom|Keterangan|
|---|---|
|`SCHEDULE_ID`|Identitas unik jadwal|
|`CONTENT_ID`|Identitas konten|
|`SCHEDULED_AT`|Waktu jadwal|
|`SCHEDULE_TYPE`|Jenis jadwal|
|`CREATED_AT`|Waktu pembuatan jadwal|
|`SCHEDULE_STATUS`|Status jadwal|

Nilai `SCHEDULE_TYPE`:

- `ORIGINAL`
- `RETRY`
- `RESCHEDULE`

Nilai `SCHEDULE_STATUS`:

- `PENDING`
- `COMPLETED`
- `FAILED`
- `SUPERSEDED`

Setiap perubahan jadwal harus membuat catatan baru.

Catatan jadwal lama tidak boleh ditimpa atau dihapus.

`CONTENTS.SCHEDULED_AT` selalu menyimpan jadwal aktif.

## 7.5 Tab PUBLISHING_LOG

Satu baris mewakili satu percobaan publikasi.

|Kolom|Keterangan|
|---|---|
|`LOG_ID`|Identitas unik log|
|`CONTENT_ID`|Identitas konten|
|`SCHEDULE_ID`|Identitas jadwal|
|`ATTEMPT_NUMBER`|Nomor percobaan|
|`STARTED_AT`|Waktu proses dimulai|
|`FINISHED_AT`|Waktu proses selesai|
|`RESULT`|Hasil percobaan|
|`ERROR_MESSAGE`|Detail kesalahan|
|`CONTAINER_ID`|ID container Instagram|
|`INSTAGRAM_POST_ID`|ID posting Instagram|

Nilai `RESULT`:

- `SUCCESS`
- `FAILED`
- `UNCERTAIN`

Setiap percobaan wajib dicatat sebagai baris baru.

Riwayat percobaan sebelumnya tidak boleh ditimpa.

`UNCERTAIN` digunakan ketika hasil publikasi belum dapat dipastikan, misalnya terjadi timeout setelah permintaan publikasi dikirim.

Dalam kondisi tersebut, Bot wajib melakukan verifikasi sebelum mencoba menerbitkan ulang.

---

# 8. Alur Pengelolaan Konten

## 8.1 Daftar Konten Telegram

Daftar utama Telegram hanya menampilkan konten dengan status `DRAFT`.

Bot tidak menampilkan seluruh status dalam daftar utama.

Pengguna dapat meminta pencarian konten berdasarkan tanggal pembuatan.

## 8.2 Pratinjau Konten

Pratinjau tidak mengubah status konten.

Ketentuan:

**SINGLE_POST**

- Menampilkan satu gambar.

**CAROUSEL**

- Mengirim seluruh gambar sebagai satu album Telegram.
- Urutan gambar harus sesuai nomor file.
- Maksimal 10 gambar.

Caption dikirim sebagai pesan terpisah.

Pratinjau Telegram merupakan gambaran konten, bukan simulasi persis tampilan carousel Instagram.

## 8.3 Persetujuan Konten

Ketika pengguna menyetujui konten:

1. Bot mencatat `APPROVED_AT`.
2. Bot mengubah `STATUS` menjadi `APPROVED`.
3. Folder konten dipindahkan dari `DRAFT` ke `APPROVED` (langsung di bawah `APPROVED/<CONTENT_ID>`).
4. Konten siap dijadwalkan.

Persetujuan dan penjadwalan merupakan dua tindakan berbeda.

Konten dapat berstatus `APPROVED` meskipun belum memiliki jadwal publikasi.

## 8.4 Perubahan Caption

Bot hanya boleh mengubah caption atas permintaan pengguna.

Perubahan caption tidak boleh mengubah gambar atau aset visual.

Setelah perubahan, Bot memperbarui `CONTENTS.CAPTION`.

---

# 9. Status dan Siklus Hidup Konten

## 9.1 Daftar Status

|Status|Keterangan|
|---|---|
|`DRAFT`|Konten dibuat dan menunggu persetujuan|
|`APPROVED`|Konten telah disetujui dan dapat dijadwalkan|
|`PUBLISHING`|Proses publikasi sedang berjalan|
|`PUBLISHED`|Publikasi berhasil dikonfirmasi|
|`FAILED`|Proses publikasi gagal atau dibatalkan karena kegagalan validasi|

## 9.2 Transisi Status

Alur utama:

```
DRAFT
  │
  ▼
APPROVED
  │
  ▼
PUBLISHING
  │
  ├── Berhasil ──────► PUBLISHED
  │
  └── Gagal ────────► FAILED
```

Persetujuan tidak otomatis membuat konten masuk antrean.

Konten baru masuk antrean setelah pengguna mengatur `SCHEDULED_AT`.

## 9.3 Perpindahan Folder

|Perubahan Status|Perpindahan Folder|
|---|---|
|DRAFT → APPROVED|`DRAFT/<YYYY-MM-DD>/<CONTENT_ID>` → `APPROVED/<CONTENT_ID>`|
|APPROVED → PUBLISHING|Tetap di `APPROVED/<CONTENT_ID>` selama proses berjalan|
|PUBLISHING → PUBLISHED|`APPROVED/<CONTENT_ID>` → `PUBLISHED/<CONTENT_ID>`|
|PUBLISHING → FAILED|`APPROVED/<CONTENT_ID>` → `FAILED/<CONTENT_ID>`|
|FAILED → APPROVED (Retry dijadwalkan)|`FAILED/<CONTENT_ID>` → `APPROVED/<CONTENT_ID>`|

`PUBLISHING` merupakan status operasional sementara dan tidak membutuhkan folder khusus.

Jika perpindahan folder gagal, Bot harus mencatat kesalahan dan memberikan notifikasi tanpa menghilangkan informasi lokasi aset.

## 9.4 Kegagalan Validasi

Validasi merupakan bagian dari proses publikasi.

Jika publikasi dibatalkan karena validasi gagal, status konten wajib menjadi `FAILED`.

Ketentuan ini berlaku untuk kegagalan validasi metadata, akses aset, format gambar, dimensi, rasio, jumlah gambar, maupun kelengkapan media.

Ketika validasi gagal:

1. Bot menghentikan proses publikasi.
2. Bot tidak mengirim permintaan publikasi ke Instagram.
3. `CONTENTS.STATUS` diubah menjadi `FAILED`.
4. `CONTENTS.LAST_ERROR` diisi dengan penyebab kegagalan.
5. Folder dipindahkan ke `FAILED` jika memungkinkan.
6. Hasil percobaan dicatat pada `PUBLISHING_LOG` dengan `RESULT=FAILED`.
7. Pengguna menerima notifikasi kegagalan.

Kegagalan validasi tidak boleh dibiarkan membuat konten tetap berstatus `APPROVED` seolah-olah siap diterbitkan.

---

# 10. Proses Publikasi Instagram

## 10.1 Pemeriksaan Ketika Jadwal Tiba

Ketika waktu publikasi tiba, Bot wajib membaca ulang data konten dari Google Sheets.

Bot hanya boleh memproses konten apabila:

- Baris konten masih tersedia.
- `STATUS` masih `APPROVED`.
- `SCHEDULED_AT` sesuai dengan jadwal pekerjaan yang sedang diproses.
- Data penting masih lengkap.
- Folder dan aset masih dapat diakses.

**Pemeriksaan status `APPROVED` merupakan persyaratan wajib, bukan pemeriksaan opsional.**

Jika status bukan `APPROVED`:

1. Pekerjaan antrean dibatalkan.
2. Bot tidak mengubah konten menjadi `PUBLISHING`.
3. Bot tidak mengirim permintaan ke Instagram.
4. Bot mencatat alasan pembatalan secara operasional.

Dengan demikian, konten yang masih memiliki pekerjaan antrean lama tetapi statusnya sudah berubah tidak akan diterbitkan.

## 10.2 Pemeriksaan dan Penguncian Pekerjaan

Setelah pemeriksaan jadwal berhasil:

1. Bot memastikan tidak ada pekerjaan publikasi lain yang sedang berjalan.
2. Bot mengambil pekerjaan tersebut untuk diproses.
3. Bot mengubah `STATUS` menjadi `PUBLISHING`.
4. Bot mencatat waktu mulai percobaan di `PUBLISHING_LOG`.
5. Bot menjalankan validasi metadata dan aset.

Bot harus memastikan tidak ada dua proses yang menerbitkan konten yang sama secara bersamaan.

## 10.3 Validasi Sebelum Publikasi

Bot wajib memeriksa:

- Keberadaan baris konten di Google Sheets.
- Status konten.
- Kesesuaian jadwal aktif.
- Keberadaan folder Google Drive.
- Keberadaan seluruh gambar.
- Format `.jpg`.
- Rasio gambar 4:5.
- Kelengkapan dan urutan gambar.
- Jumlah slide carousel.
- Caption.
- Kesiapan konfigurasi Instagram.

Jika validasi gagal, ikuti ketentuan pada Bagian 9.4.

## 10.4 Pemeriksaan Akhir Sebelum Mengirim ke Instagram

Sebelum mengirim permintaan publikasi ke Instagram Graph API, Bot wajib melakukan pemeriksaan akhir terhadap Google Sheets.

Bot harus memastikan:

- Baris konten masih tersedia dan tidak dihapus.
- `STATUS` masih `PUBLISHING`.
- Konten masih merupakan pekerjaan yang sedang diproses.
- Data dan aset yang diperlukan masih tersedia.

Jika baris konten sudah tidak tersedia, Bot wajib membatalkan publikasi.

Jika status tidak lagi `PUBLISHING`, Bot wajib menghentikan proses dan tidak menerbitkan konten.

Pemeriksaan ini melindungi sistem dari perubahan data yang terjadi ketika proses publikasi sedang berlangsung.

**Bot tidak boleh mengandalkan data antrean yang sudah lama dibaca sebagai dasar tunggal untuk menerbitkan konten.**

## 10.5 Publikasi SINGLE_POST

Alur:

1. Mengunduh gambar dari Google Drive ke penyimpanan sementara VPS.
2. Menyediakan gambar melalui URL HTTPS publik.
3. Membuat media container Instagram.
4. Memeriksa kesiapan container.
5. Mengirim permintaan publikasi.
6. Memastikan hasil publikasi.
7. Mencatat `INSTAGRAM_POST_ID` setelah keberhasilan terkonfirmasi.
8. Mengubah status menjadi `PUBLISHED`.
9. Memperbarui `PUBLISHED_AT`.
10. Memindahkan folder ke `PUBLISHED`.

## 10.6 Publikasi CAROUSEL

Alur:

1. Mengunduh seluruh gambar dari Google Drive.
2. Mengurutkan gambar berdasarkan nomor nama file.
3. Membuat child container untuk setiap gambar dengan `is_carousel_item=true`.
4. Membuat parent carousel container.
5. Memeriksa kesiapan container.
6. Mengirim permintaan publikasi.
7. Memastikan hasil publikasi.
8. Mencatat `INSTAGRAM_POST_ID` setelah keberhasilan terkonfirmasi.
9. Mengubah status menjadi `PUBLISHED`.
10. Memperbarui `PUBLISHED_AT`.
11. Memindahkan folder ke `PUBLISHED`.

---

# 11. Pengelolaan Antrean dan Jadwal

## 11.1 Antrean Publikasi

Publikasi dilakukan secara berurutan, satu konten pada satu waktu.

Jika beberapa konten memiliki jadwal yang sama, Bot memprosesnya berdasarkan urutan antrean.

Bot tidak boleh menjalankan publikasi secara paralel.

## 11.2 Kegagalan Tidak Menghentikan Antrean

Jika satu konten gagal diterbitkan:

- Kegagalan tersebut dicatat.
- Pengguna menerima notifikasi.
- Konten tersebut tidak boleh menghalangi seluruh antrean.
- Bot dapat melanjutkan konten lain yang sudah memenuhi persyaratan.

## 11.3 Pemeriksaan Ulang Google Sheets

Saat jadwal tiba, Bot harus membaca data terbaru dari Google Sheets sebelum memproses konten.

Bot tidak boleh langsung menerbitkan pekerjaan hanya berdasarkan data yang sebelumnya disimpan dalam antrean.

Jika konten dihapus dari Google Sheets, pekerjaan terkait wajib dibatalkan.

Jika status konten bukan `APPROVED`, pekerjaan juga wajib dibatalkan.

## 11.4 Jadwal Terlewat Ketika VPS Mati

Jika VPS mati ketika jadwal publikasi seharusnya berjalan:

1. Setelah VPS aktif kembali, Bot memeriksa jadwal yang terlewat.
2. Bot memeriksa status terbaru konten di Google Sheets.
3. Bot tidak otomatis menerbitkan seluruh konten yang terlewat.
4. Bot mengirim notifikasi kepada pengguna.
5. Pengguna dapat memilih `Sekarang` atau `Jadwal Baru`.
6. Setelah pengguna memilih, Bot menandai jadwal lama di `SCHEDULE_HISTORY` menjadi `SUPERSEDED`, membuat catatan jadwal baru dengan `SCHEDULE_TYPE = RESCHEDULE`, dan memperbarui `CONTENTS.SCHEDULED_AT` (dengan waktu saat tombol ditekan untuk `Sekarang`, atau waktu baru untuk `Jadwal Baru`).
7. Karena belum terjadi percobaan publikasi yang gagal, `RETRY_COUNT` tidak bertambah.

Konten yang tidak lagi memenuhi persyaratan tidak boleh dimasukkan kembali ke antrean publikasi.

---

# 12. Pengelolaan Retry

## 12.1 Prinsip Retry

Retry digunakan ketika publikasi gagal dan pengguna ingin mencoba kembali.

Retry tidak boleh mengganggu publikasi yang sedang berjalan.

Setiap percobaan ulang merupakan pekerjaan baru dan wajib memiliki catatan baru di `PUBLISHING_LOG`.

## 12.2 Pilihan Retry

Telegram Bot menyediakan dua pilihan:

### A. Sekarang

- Bot membuat catatan baru di `SCHEDULE_HISTORY` dengan `SCHEDULE_TYPE = RETRY` menggunakan waktu saat tombol dipilih.
- `CONTENTS.SCHEDULED_AT` diperbarui dengan waktu tersebut.
- Pekerjaan baru dimasukkan ke ujung antrean.
- Publikasi dilakukan ketika tiba giliran berikutnya.
- Tidak boleh memotong antrean.
- Tidak boleh mengganggu pekerjaan yang sedang berjalan.
- Tidak berarti langsung mengirim permintaan ke Instagram.

### B. Jadwal Baru

- Bot meminta tanggal dan waktu baru.
- Bot membuat catatan baru di `SCHEDULE_HISTORY` dengan `SCHEDULE_TYPE = RETRY`.
- `CONTENTS.SCHEDULED_AT` diperbarui dengan jadwal aktif yang baru.
- Jadwal lama tetap disimpan dalam riwayat.

Tidak ada aturan otomatis untuk menggunakan kembali jadwal awal setelah publikasi gagal.

## 12.3 Pemeriksaan Penyebab Kegagalan

Sebelum Retry dilakukan, Bot harus mempertimbangkan jenis kegagalan:

|Jenis Kegagalan|Penanganan|
|---|---|
|Gangguan jaringan atau server Meta|Retry setelah layanan tersedia|
|Masalah akses atau unduhan media|Perbaiki akses terlebih dahulu|
|Token kedaluwarsa atau izin tidak sesuai|Perbaiki konfigurasi terlebih dahulu|
|Format atau validasi media gagal|Pengguna memperbaiki aset melalui Gemini|
|Hasil publikasi tidak pasti|Verifikasi Instagram terlebih dahulu|

Bot tidak boleh melakukan Retry secara membabi buta ketika penyebab kegagalan belum ditangani.

## 12.4 Retry dengan Hasil UNCERTAIN

Jika hasil publikasi `UNCERTAIN`:

1. Bot tidak langsung mengirim ulang permintaan publikasi.
2. Bot melakukan pemeriksaan terhadap Instagram untuk memastikan apakah konten sudah berhasil diterbitkan.
3. Jika publikasi sudah berhasil, Bot memperbarui data menjadi `PUBLISHED`.
4. Jika publikasi dipastikan belum berhasil, Retry dapat dilakukan setelah penyebabnya ditangani.
5. Jika hasil belum dapat dipastikan, Bot mempertahankan status ketidakpastian dan meminta penanganan lebih lanjut.

Tujuannya adalah mencegah publikasi ganda.

## 12.5 Pencatatan Retry

Setiap Retry wajib:

- Membuat catatan percobaan baru.
- Menambah `RETRY_COUNT`.
- Memperbarui `LAST_ERROR` jika terjadi kesalahan baru.
- Menjaga riwayat jadwal sebelumnya.
- Menjaga riwayat percobaan sebelumnya.
- Menggunakan `ATTEMPT_NUMBER` yang berurutan.

Ketika Retry diterima dan dijadwalkan, konten harus kembali memenuhi persyaratan status `APPROVED` agar dapat melewati pemeriksaan antrean.

Pekerjaan Retry tidak boleh langsung memublikasikan konten tanpa melalui pemeriksaan status dan validasi yang sama dengan publikasi biasa.

---

# 13. Notifikasi Telegram

Bot harus mengirim notifikasi untuk peristiwa penting.

## 13.1 Notifikasi Persetujuan

Memberikan informasi bahwa konten telah disetujui.

## 13.2 Notifikasi Jadwal

Memberikan informasi bahwa jadwal publikasi berhasil dibuat atau diperbarui.

## 13.3 Notifikasi Publikasi Berhasil

Memuat:

- `CONTENT_ID`
- Judul konten
- Waktu publikasi
- `INSTAGRAM_POST_ID`

## 13.4 Notifikasi Publikasi Gagal

Memuat:

- `CONTENT_ID`
- Jadwal awal
- Penyebab kegagalan jika tersedia
- Status terakhir
- Informasi tindakan selanjutnya

## 13.5 Notifikasi Jadwal Terlewat

Memuat:

- `CONTENT_ID`
- Jadwal yang terlewat
- Status konten saat ini
- Pilihan `Sekarang` atau `Jadwal Baru`

## 13.6 Notifikasi Validasi Gagal

Memuat:

- `CONTENT_ID`
- Jenis validasi yang gagal
- Detail kesalahan
- Informasi bahwa status telah berubah menjadi `FAILED`
- Arahan untuk memperbaiki aset melalui Gemini

---

# 14. Integrasi Instagram Graph API

## 14.1 Persyaratan Akun

Sistem membutuhkan:

- Akun Instagram Professional (Business atau Creator).
- Meta App.
- Instagram Account ID.
- Access Token yang valid.
- Permission yang dibutuhkan oleh Instagram Graph API.

## 14.2 Pengelolaan Container

Sistem harus mencatat `CONTAINER_ID` untuk membantu penelusuran proses publikasi dan pemulihan ketika terjadi gangguan.

Container dapat digunakan untuk membantu memeriksa status pemrosesan media.

## 14.3 Keberhasilan Publikasi

`INSTAGRAM_POST_ID` hanya boleh diisi setelah publikasi berhasil dikonfirmasi.

Bot tidak boleh menganggap publikasi berhasil hanya karena permintaan pembuatan container diterima.

Jika hasil permintaan publikasi tidak pasti, gunakan penanganan `UNCERTAIN`.

---

# 15. Pengelolaan Media Sementara di VPS

## 15.1 Tujuan

Google Drive tetap menjadi penyimpanan permanen.

VPS hanya menyimpan gambar sementara agar Instagram dapat mengambil media melalui URL HTTPS publik.

## 15.2 Alur Media Sementara

1. Bot mengunduh gambar dari Google Drive.
2. Bot menyimpan gambar sementara di VPS.
3. Bot menyediakan URL HTTPS publik.
4. Instagram mengambil media melalui URL tersebut.
5. Bot memeriksa bukti pemrosesan media yang tersedia.
6. Media sementara dihapus setelah aman untuk dihapus.

## 15.3 Keamanan URL

- URL harus menggunakan HTTPS.
- URL tidak boleh mudah ditebak.
- Akses media harus dibatasi sesuai kebutuhan.
- URL harus tetap dapat diakses sampai Instagram selesai mengambil atau memproses media.

## 15.4 Penghapusan Media

Bot tidak boleh menghapus media sementara hanya karena permintaan API diterima.

Penghapusan dilakukan setelah terdapat bukti yang cukup bahwa media telah diambil atau diproses, dengan margin keamanan yang memadai.

Jika hasil publikasi `UNCERTAIN`, media sementara harus dipertahankan sampai proses verifikasi selesai.

## 15.5 Pembersihan dan Kapasitas

Sistem harus:

- Membersihkan file sementara yang sudah tidak diperlukan.
- Membersihkan file sisa akibat kegagalan atau restart.
- Memantau penggunaan penyimpanan VPS.
- Membatasi kapasitas penyimpanan sementara.
- Mencegah penyimpanan sementara memenuhi seluruh kapasitas disk.

Kapasitas disk yang tersedia adalah 15 GiB, digunakan bersama oleh aplikasi, dependensi, log, dan media sementara. Batas operasional media sementara perlu ditentukan berdasarkan hasil pengujian.

---

# 16. Keamanan Sistem

## 16.1 Pembatasan Akses Telegram

Ini merupakan persyaratan keamanan utama.

Bot hanya boleh menerima perintah dari Telegram User ID yang telah diizinkan.

Ketentuan:

1. Setiap perintah harus memeriksa Telegram User ID pengirim.
2. Hanya User ID yang terdaftar dalam daftar izin yang dapat menggunakan Bot.
3. Pengguna yang tidak terdaftar tidak boleh menjalankan perintah apa pun.
4. Pengguna yang tidak berwenang tidak boleh menyetujui konten.
5. Pengguna yang tidak berwenang tidak boleh mengubah caption atau jadwal.
6. Pengguna yang tidak berwenang tidak boleh menjalankan publikasi atau Retry.
7. Pemeriksaan akses harus dilakukan pada setiap perintah, bukan hanya saat memulai percakapan.

Mengetahui username atau menemukan Bot tidak boleh memberikan hak akses.

## 16.2 Pengelolaan Kredensial

Seluruh kredensial harus disimpan melalui environment variable atau mekanisme penyimpanan rahasia yang aman.

Contoh kredensial:

- Telegram Bot Token.
- Google Service Account Credentials.
- Instagram Access Token.
- Instagram Account ID.
- Meta App Secret.
- Konfigurasi sensitif lainnya.

Kredensial tidak boleh disimpan di:

- Google Sheets.
- Source code.
- Repository publik.
- Pesan Telegram.
- Log aplikasi.

## 16.3 Perlindungan Data

- Batasi hak akses Google Drive dan Google Sheets sesuai kebutuhan.
- Jangan mencatat access token ke log.
- Jangan mengirim kredensial melalui notifikasi.
- Batasi akses ke endpoint media sementara.
- Pastikan konfigurasi server tidak mengekspos informasi sensitif.

---

# 17. Pemulihan Sistem dan Ketahanan Operasional

## 17.1 Pemulihan Setelah VPS Restart

Ketika VPS kembali aktif, sistem harus:

1. Memeriksa pekerjaan yang belum selesai.
2. Membaca ulang status konten dari Google Sheets.
3. Memeriksa jadwal yang terlewat.
4. Memeriksa catatan publikasi terakhir.
5. Mengidentifikasi konten yang tertinggal pada status `PUBLISHING`.
6. Melakukan verifikasi sebelum melanjutkan atau mengulang publikasi.

## 17.2 Penanganan Status PUBLISHING

Konten yang tertinggal pada status `PUBLISHING` tidak boleh langsung diterbitkan ulang.

Bot harus memeriksa `PUBLISHING_LOG` dan informasi container yang tersedia.

Kemungkinan penanganan:

- Jika publikasi sudah berhasil, perbarui menjadi `PUBLISHED`.
- Jika publikasi dipastikan gagal, ubah menjadi `FAILED`.
- Jika hasil tidak dapat dipastikan, gunakan `UNCERTAIN` dan lakukan verifikasi.

Tujuannya mencegah publikasi ganda setelah VPS mengalami gangguan.

## 17.3 Pemeriksaan Konten yang Dihapus

Sebelum publikasi, Bot wajib membaca ulang baris konten di Google Sheets.

Jika baris sudah dihapus, Bot wajib membatalkan pekerjaan.

Bot tidak boleh menerbitkan konten hanya berdasarkan data lama yang masih tersimpan di memori atau antrean.

## 17.4 Pemulihan Antrean

Setelah restart, antrean harus dibangun kembali berdasarkan data terbaru Google Sheets dan riwayat jadwal.

Bot tidak boleh menganggap semua pekerjaan lama masih valid.

Setiap pekerjaan harus melewati pemeriksaan status dan jadwal sebelum diproses.

---

# 18. Pengujian dan Peluncuran

## 18.1 Lingkungan Pengujian

Sebelum publikasi ke akun Instagram asli, sistem harus melalui pengujian.

Pengujian mencakup:

- Pembuatan konten.
- Pembacaan Google Sheets.
- Akses Google Drive.
- Pratinjau Telegram.
- Persetujuan.
- Penjadwalan.
- Antrean.
- Validasi gambar.
- Pembuatan container.
- Penanganan kegagalan.
- Retry.
- Pemulihan setelah restart.
- Pemeriksaan status sebelum publikasi.
- Pembatasan akses Telegram.

## 18.2 Larangan Publikasi Tanpa Persetujuan

Sistem tidak boleh melakukan publikasi ke akun Instagram asli sebelum:

1. Pengujian sistem selesai.
2. Pengguna memeriksa hasil pengujian.
3. Pengguna memberikan persetujuan eksplisit untuk mulai menggunakan akun Instagram asli.

Tidak boleh ada publikasi nyata secara otomatis hanya karena konfigurasi API sudah tersedia.

---

# 19. Persyaratan Nonfungsional

## 19.1 Keandalan

- Sistem harus mampu pulih setelah restart.
- Riwayat tidak boleh hilang akibat percobaan ulang.
- Antrean tidak boleh menyebabkan publikasi ganda.
- Status Google Sheets harus menjadi acuan utama.

## 19.2 Konsistensi Data

- `CONTENT_ID` harus unik.
- `SCHEDULE_ID` harus unik.
- `LOG_ID` harus unik.
- Riwayat jadwal tidak boleh ditimpa.
- Riwayat publikasi tidak boleh ditimpa.
- Status harus diperbarui sesuai hasil proses sebenarnya.

## 19.3 Pengelolaan Kesalahan

- Setiap kegagalan harus memiliki informasi yang dapat ditelusuri.
- `LAST_ERROR` harus diperbarui sesuai kesalahan terakhir.
- Kegagalan validasi harus menghasilkan status `FAILED`.
- Hasil publikasi yang tidak pasti harus ditangani sebagai `UNCERTAIN`.

## 19.4 Efisiensi Penyimpanan

- Google Drive menjadi penyimpanan permanen.
- VPS hanya menyimpan media sementara.
- Sistem harus membersihkan file yang tidak lagi diperlukan.
- Penggunaan penyimpanan harus dipantau.

---

# 20. Kriteria Penerimaan

Sistem dinyatakan memenuhi kebutuhan apabila seluruh kriteria berikut berhasil diuji.

## 20.1 Pengelolaan Konten

- Gemini dapat membuat konten dan metadata.
- Konten memiliki `CONTENT_ID` unik.
- Konten tersimpan pada folder berdasarkan tanggal pembuatan di `DRAFT`.
- Bot dapat membaca folder menggunakan `DRIVE_FOLDER_ID`.
- Daftar utama Telegram hanya menampilkan `DRAFT`.
- Bot dapat menampilkan pratinjau SINGLE_POST.
- Bot dapat menampilkan pratinjau CAROUSEL sesuai urutan gambar.
- Pratinjau tidak mengubah status.
- Pengguna dapat menyetujui konten.
- Persetujuan mengubah status menjadi `APPROVED`.
- Pengguna dapat mengubah caption melalui Telegram.
- Persetujuan dan penjadwalan merupakan tindakan terpisah.

## 20.2 Validasi

- Bot memeriksa format JPG.
- Bot memeriksa rasio gambar 4:5.
- Bot memeriksa dimensi dan keterbacaan gambar.
- Bot memeriksa kelengkapan gambar.
- Bot memeriksa jumlah maksimal 10 gambar carousel.
- Bot mengurutkan gambar berdasarkan nama file.
- Jika validasi gagal, publikasi dibatalkan.
- Jika validasi gagal, `CONTENTS.STATUS` berubah menjadi `FAILED`.
- Jika validasi gagal, `LAST_ERROR` diisi.
- Jika validasi gagal, notifikasi dikirim kepada pengguna.
- Bot tidak mengubah desain atau mengonversi gambar secara otomatis.

## 20.3 Jadwal dan Antrean

- Pengguna dapat mengatur jadwal melalui Telegram.
- Bot mencatat jadwal ke `SCHEDULE_HISTORY`.
- Bot memproses publikasi secara berurutan.
- Bot tidak menjalankan publikasi secara paralel.
- Saat jadwal tiba, Bot membaca ulang Google Sheets.
- Hanya konten dengan status `APPROVED` yang boleh diproses.
- Jika status bukan `APPROVED`, pekerjaan antrean dibatalkan.
- Bot tidak mengubah status yang tidak sesuai menjadi `PUBLISHING`.
- Bot memeriksa ulang keberadaan baris konten.
- Bot membatalkan pekerjaan jika konten telah dihapus dari Google Sheets.
- Sebelum mengirim permintaan ke Instagram, Bot memastikan status masih `PUBLISHING`.
- Bot tidak menerbitkan konten berdasarkan data antrean lama saja.
- Kegagalan satu konten tidak menghentikan seluruh antrean.
- Jadwal terlewat setelah VPS mati tidak langsung diterbitkan otomatis.

## 20.4 Publikasi

- Bot dapat menerbitkan SINGLE_POST.
- Bot dapat menerbitkan CAROUSEL.
- Bot memeriksa kesiapan container.
- Bot mencatat `CONTAINER_ID`.
- Bot hanya mencatat `INSTAGRAM_POST_ID` setelah publikasi berhasil dikonfirmasi.
- Bot memperbarui `PUBLISHED_AT`.
- Bot mengubah status menjadi `PUBLISHED`.
- Bot memindahkan folder ke `PUBLISHED`.

## 20.5 Retry dan Riwayat

- Bot menyediakan pilihan Retry `Sekarang`.
- Bot menyediakan pilihan Retry `Jadwal Baru`.
- Retry `Sekarang` tetap mengikuti antrean.
- Retry tidak mengganggu pekerjaan yang sedang berjalan.
- Jadwal baru dicatat sebagai `RETRY`.
- Jadwal lama tetap tersimpan.
- Setiap percobaan dicatat di `PUBLISHING_LOG`.
- `RETRY_COUNT` bertambah sesuai jumlah percobaan ulang.
- Bot memeriksa penyebab kegagalan sebelum Retry.
- Bot tidak langsung Retry ketika hasil publikasi `UNCERTAIN`.
- Bot melakukan verifikasi untuk mencegah publikasi ganda.

## 20.6 Pemulihan Sistem

- Sistem dapat berjalan kembali setelah VPS restart.
- Sistem dapat mengidentifikasi pekerjaan yang tertinggal pada `PUBLISHING`.
- Sistem memeriksa riwayat publikasi sebelum melanjutkan.
- Sistem tidak menerbitkan ulang konten yang sudah berhasil.
- Sistem menangani hasil publikasi `UNCERTAIN`.
- Sistem memeriksa jadwal yang terlewat.
- Sistem meminta keputusan pengguna untuk jadwal terlewat.
- Sistem membatalkan pekerjaan untuk konten yang sudah dihapus.

## 20.7 Keamanan

- Bot hanya menerima Telegram User ID yang diizinkan.
- Pengguna tidak berwenang tidak dapat menjalankan perintah.
- Kredensial disimpan di environment atau penyimpanan rahasia.
- Kredensial tidak disimpan di Google Sheets.
- Kredensial tidak ditulis ke log.
- Publikasi ke akun Instagram asli tidak dilakukan sebelum persetujuan eksplisit pengguna.

---

# 21. Keputusan Teknis yang Masih Perlu Ditetapkan

Beberapa detail implementasi belum ditentukan secara final dan harus diputuskan sebelum atau selama pembangunan:

1. Mekanisme penyimpanan antrean dan penguncian pekerjaan agar tidak terjadi publikasi bersamaan.
2. Batas waktu dan interval pemeriksaan kesiapan container Instagram.
3. Batas kapasitas penyimpanan sementara di VPS.
4. Mekanisme verifikasi publikasi ketika hasil API `UNCERTAIN`.
5. Detail mekanisme penyimpanan rahasia dan konfigurasi server.
6. Strategi pencatatan dan pemulihan pekerjaan yang tertinggal setelah VPS restart.
7. Memastikan penyimpanan server bersifat persisten sehingga data antrean tidak hilang saat aplikasi restart atau di-deploy ulang.

Keputusan teknis tersebut tidak boleh mengubah prinsip dan kebutuhan produk yang sudah disepakati dalam dokumen ini.

---

# 22. Prinsip Akhir

1. Google Drive adalah penyimpanan permanen aset.
2. Google Sheets adalah sumber kebenaran utama data dan status.
3. Telegram Bot adalah asisten operasional, bukan editor konten.
4. Pengguna memegang kendali penuh atas persetujuan dan jadwal.
5. Publikasi hanya dilakukan terhadap konten yang lolos seluruh pemeriksaan.
6. Status `APPROVED` wajib diperiksa ulang ketika jadwal tiba.
7. Status `PUBLISHING` wajib diperiksa kembali sebelum permintaan dikirim ke Instagram.
8. Kegagalan validasi wajib mengubah status menjadi `FAILED`.
9. Setiap percobaan publikasi wajib memiliki riwayat.
10. Retry tidak boleh mengganggu antrean atau menghasilkan publikasi ganda.
11. Sistem harus mampu pulih setelah VPS mengalami gangguan.
12. Tidak boleh ada publikasi ke akun Instagram asli sebelum pengguna memberikan persetujuan eksplisit.

**Dokumen ini menjadi acuan utama pembangunan Otomatisasi Publikasi Instagram CLDZ. Seluruh persyaratan yang tercantum harus dipertahankan dalam implementasi. Perubahan berikutnya harus memperbarui dokumen tanpa menghilangkan persyaratan lama yang masih berlaku.**