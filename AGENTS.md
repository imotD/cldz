# AGENTS.md — Panduan Kerja Coding Agent (CLDZ)

## 1. Ringkasan Sistem (Konteks Besar)

Sistem **Otomatisasi Publikasi Instagram CLDZ** berjalan dalam 1 aplikasi Node.js 22 (TypeScript) di Altare dengan arsitektur berikut:
* **Google Gemini** membuat konten (gambar 4:5 + caption), menyimpannya ke Google Drive (`DRAFT/YYYY-MM-DD/<CONTENT_ID>/`), dan mencatat metadata ke Google Sheets (`CLDZ_Content_Manager`).
* **Google Sheets** adalah **sumber kebenaran utama** (*source of truth*). **PostgreSQL** hanya menyimpan *state* operasional sementara (antrean, token terenkripsi, `chat_state`, peta media).
* **Telegram Bot (`grammY`)** bertugas sebagai asisten operasional (daftar `/draft`, `/tanggal`, pratinjau, ubah caption, setujui, jadwalkan, retry, jadwal terlewat) — **bukan** editor konten.
* **Scheduler & Worker** memproses publikasi secara **serial (1 konten/waktu)** via Postgres *advisory lock*, menyajikan media sementara via **Fastify HTTPS**, dan menerbitkan ke **Instagram Graph API** dengan perlindungan anti publikasi ganda (`UNCERTAIN`).

---

## 2. Aturan Hemat Token (Lazy Reading)

Untuk menghemat token dan menjaga fokus pada setiap sesi baru:
1. **Wajib dibaca di awal sesi:** Hanya file ini (`AGENTS.md`) dan tahap yang diminta di `TASKS.md`.
2. **Baca selektif:** Jangan membaca seluruh `CLDZ_PRD_v1.5.md`, `CLDZ_TDD_v1.1.md`, atau `CLDZ_SPEC_v1.0.md` sekaligus. Buka **hanya bab/bagian** yang dirujuk pada tahap aktif di `TASKS.md` (atau cari kata kunci tertentu jika ragu aturan bisnis).
3. **Cek progres repo:** Gunakan `git log -n 5 --oneline` dan daftar folder `src/` daripada memindai ulang seluruh *codebase*.
4. **Plan First:** Sebelum menulis kode di awal sesi, tulis **rencana singkat maksimal 5 poin** untuk dikonfirmasi pengguna.

---

## 3. Aturan Keras (Guardrails)

1. **Dilarang menambah fitur di luar PRD v1.5** (tidak ada penolakan, pembatalan konten, pengarsipan, penghapusan konten via bot, AI editorial, atau konversi/edit gambar otomatis).
2. **Mode aman default:** `DRY_RUN=true`. Dilarang memanggil `media_publish` sungguhan selama `DRY_RUN=true`.
3. **Anti publikasi ganda:** Wajib baca ulang Sheets sebelum proses (`STATUS === 'APPROVED'`) dan tepat sebelum `media_publish` (`STATUS === 'PUBLISHING'`). Dilarang mengulang `media_publish` otomatis saat *timeout*/tidak pasti (wajib `UNCERTAIN`).
4. **Stack wajib:** Node.js 22, TypeScript (`strict: true`), `grammY`, `Fastify`, `pg` (tanpa ORM berat), `googleapis`, `sharp` (baca metadata saja).
5. **Keamanan:** Semua *update* Telegram wajib melewati middleware `ALLOWED_TELEGRAM_IDS`. Kredensial dilarang masuk ke source code, log, Sheets, atau pesan Telegram.

---

## 4. Alur Git & Pull Request (WAJIB)

Agent **tidak boleh** *commit*/*push* langsung ke `main` dan **tidak boleh** *merge* PR sendiri.

1. **1 Tahap = 1 Branch = 1 PR.** Mulai dari `main` terbaru, buat branch sesuai nama di `TASKS.md`.
2. Sebelum membuat PR, wajib lulus: `npm run typecheck`, `npm test`, dan `npm run build`.
3. Centang item selesai di `TASKS.md`, *push* branch, lalu buka PR ke `main` via `gh pr create` (jika CLI tersedia) dengan isi: Ringkasan Perubahan, Checklist `TASKS.md`, Hasil Pengujian, dan Catatan Reviewer.
4. **Menangani Review PR:** Jika pengguna meminta cek komentar review, baca komentar lewat `gh pr view <nomor> --comments` / `gh api`, perbaiki di **branch PR yang sama**, jalankan ulang `typecheck` & `test`, lalu *push* ulang dan ringkas perbaikannya.