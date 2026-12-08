# FarDesk

Remote desktop ringan berbasis browser. Kendalikan PC/laptop lain dari jarak jauh
memakai kode akses, mirip AnyDesk/TeamViewer, tanpa perlu membuka port di PC tujuan.

- **Server** — Node.js + WebSocket, menyajikan halaman web dan meneruskan frame/kontrol.
- **Agent** — berjalan di PC tujuan (Windows), menangkap layar dan menyuntikkan mouse/keyboard.
- **Viewer** — halaman web di browser mana pun; cukup masukkan 6 digit kode akses.

Agent selalu menghubungi server (koneksi keluar), jadi PC tujuan tidak perlu port masuk
atau port forwarding.

---

## Fitur

- Kode akses 6 digit (acak per sesi atau **tetap** lewat `agent.conf`), dengan persetujuan
  manual di PC tujuan atau **password** untuk masuk tanpa persetujuan.
- Kontrol mouse (gerak, klik kiri/tengah/kanan, scroll) dan keyboard penuh.
- Keyboard mendukung karakter Unicode (huruf, angka, simbol) dan pintasan Ctrl/Alt/Shift/Win.
- Kirim teks sekaligus lewat dialog "Kirim teks" (berguna untuk password panjang).
- Pilihan kualitas: **Cepat** (8 fps / 1280px), **Seimbang** (12 fps / 1600px), **Tajam** (18 fps / 1920px).
- Statistik langsung: fps, bitrate, resolusi, latensi, dan durasi sesi.
- Simpan gambar layar (snapshot), mode layar penuh, dan tombol lepas kontrol.
- Mode **hanya lihat**, password opsional, dan `--yes` untuk auto-approve.
- **Paket agent .zip** siap unduh dari website, lengkap dengan installer Windows satu-klik.
- Batas percobaan kode per IP dan batas waktu persetujuan 60 detik.

---

## Kebutuhan

| Bagian | Kebutuhan |
| --- | --- |
| Server | Windows/Linux/macOS, **Node.js 18+** |
| Agent | **Windows 10/11**, Node.js 18+, .NET Framework 4.x (sudah bawaan Windows) |
| Viewer | Browser modern (Chrome, Edge, Firefox, Safari) |

Engine C# (`agent/engine.cs`) dikompilasi otomatis **sekali** memakai `csc.exe` bawaan
Windows menjadi `agent/bin/FarDeskEngine.exe`. Tidak perlu Visual Studio atau compiler tambahan.

---

## Menjalankan server

```bash
npm install
npm start
```

Secara default server berjalan di `http://localhost:3000` dan mendengarkan semua antarmuka
jaringan. Terminal akan menampilkan alamat LAN, misalnya `http://192.168.1.10:3000`.

Variabel lingkungan opsional:

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `3000` | Port server |
| `BIND` | `0.0.0.0` | Alamat bind, misal `127.0.0.1` untuk lokal saja |

```powershell
# contoh PowerShell
$env:PORT=8080; npm start
```

---

## Memasang agent di PC tujuan

### Cara termudah: unduh paket dari website

1. Jalankan server, lalu buka `http://IP-SERVER:3000` dari PC tujuan.
2. Klik **Unduh paket agent (.zip)** di bagian "PC tujuan", atau buka langsung
   `http://IP-SERVER:3000/download/fardesk-agent.zip`.
3. Ekstrak ZIP di mana saja — tidak perlu memilih folder khusus. Lokasi umum:
   `Downloads\fardesk-agent` atau `D:\FarDesk`.
4. Klik dua kali `install-agent.bat` di folder hasil ekstrak.
   - Installer **menyalin semua file ke folder permanen** `%LOCALAPPDATA%\FarDesk`
     (misalnya `C:\Users\NamaAnda\AppData\Local\FarDesk`).
   - Alamat server sudah terisi otomatis dari `server.txt`; tekan Enter jika benar.
   - Installer meminta **kode akses tetap 6 digit** dan **password** pilihan Anda.
     Keduanya disimpan di `agent.conf`, sehingga kode tidak berubah setiap agent menyala.
   - Jika Node.js belum ada, installer menawarkan pemasangan otomatis via `winget`.
   - Installer membuat shortcut di Desktop dan menanyakan autostart saat Windows menyala.
5. Agent berjalan dan menampilkan kode akses tetap. Buka tautan cepat yang tercetak,
   atau masukkan kode + password di browser.
6. Folder hasil ekstrak ZIP sudah tidak dipakai dan boleh dihapus. Selanjutnya cukup
   jalankan shortcut **FarDesk Agent** di Desktop.

Paket sudah menyertakan dependensi `ws`, jadi tidak perlu `npm install`. Node.js 18+ tetap
diperlukan. ZIP dibuat langsung oleh server sehingga isinya selalu sama dengan versi terbaru.

### Kode tetap + password (tanpa persetujuan di PC tujuan)

Secara bawaan setiap koneksi harus disetujui dengan mengetik `y` di terminal agent. Untuk
menghilangkan persetujuan itu, gunakan kode tetap dan password:

```ini
# agent.conf (satu folder dengan agent.js)
code=123456
password=rahasia123
```

- Agent selalu memakai kode `123456`; kode tidak diacak lagi.
- Viewer yang mengirim password `rahasia123` **langsung tersambung** tanpa pertanyaan.
- Jika password salah/kosong, permintaan tetap ditanyakan di terminal (pengaman).
- Agent mencetak tautan cepat berisi kode + password, misalnya:
  `http://192.168.1.10:3000/#code=123456&password=rahasia123`
  Buka tautan itu, lalu tekan **Hubungkan**.

Nilai di `agent.conf` bisa ditimpa argumen CLI. Password adalah satu-satunya penghalang,
jadi gunakan password yang kuat dan jangan bagikan tautan cepat ke orang tak dikenal.

### Dari folder proyek

Salin folder proyek ke PC tujuan (atau clone), lalu di folder proyek:

```bash
npm install
npm run agent -- --server http://192.168.1.10:3000
```

Ganti `192.168.1.10` dengan IP PC yang menjalankan server. Jika agent dan server di PC yang
sama, gunakan `http://localhost:3000`.

### Opsi agent

```text
--server <url>     Alamat server FarDesk (default http://localhost:3000)
--name <teks>      Nama PC yang tampil di viewer
--code <angka>     Pakai kode tetap (6 digit)
--password <teks>  Setujui otomatis jika viewer mengirim password ini
--yes              Setujui otomatis setiap koneksi (gunakan hati-hati)
--view-only        Hanya berbagi layar, mouse/keyboard dinonaktifkan
--verbose          Tampilkan log engine
--help             Tampilkan bantuan
```

Contoh:

```bash
npm run agent -- --server http://192.168.1.10:3000 --name "Laptop Kantor"
npm run agent -- --server http://192.168.1.10:3000 --view-only
npm run agent -- --server http://192.168.1.10:3000 --password "rahasia123"
```

---

## Cara pakai

1. Jalankan server (`npm start`).
2. Jalankan agent di PC tujuan. Terminal menampilkan **KODE AKSES** 6 digit.
3. Buka alamat server di browser (dari PC lain di jaringan yang sama).
4. Masukkan kode akses, tekan **Hubungkan**.
5. Di terminal PC tujuan muncul permintaan koneksi. Ketik `y` lalu Enter.
6. Layar PC tujuan muncul di browser. Mouse dan keyboard langsung mengontrol PC tersebut.

Tips saat mengontrol:

- **Ctrl + Alt + Shift + Q** melepas kontrol; klik tombol **Keyboard** untuk mengaktifkan lagi.
- **Esc** tidak dipakai untuk keluar agar tombol Esc tetap bisa dikirim ke PC tujuan.
- Gunakan **Layar penuh** untuk pengalaman seperti remote desktop biasa.
- Tombol **Kirim teks** mengirim teks ke kolom yang sedang aktif di PC tujuan.

---

## Keamanan

- Secara bawaan setiap sesi memakai kode acak dan harus disetujui pemilik PC tujuan.
- Dengan kode tetap + password di `agent.conf`, viewer yang mengirim password benar langsung
  tersambung tanpa persetujuan.
- Tanpa persetujuan atau password yang benar, tidak ada frame layar yang dikirim.
- Permintaan persetujuan kedaluwarsa dalam **60 detik**.
- Percobaan kode dibatasi **12 kali per menit per alamat IP**.
- Hanya satu viewer per PC pada satu waktu.
- `--password` membandingkan password dengan perbandingan waktu-konstan (timing-safe).
- `--view-only` membuat agent mengabaikan seluruh input dari viewer.

### Untuk pemakaian lewat internet

Jangan mengekspos server HTTP polos ke internet. Gunakan **HTTPS/WSS** melalui reverse proxy
atau tunnel (Caddy, Nginx, Cloudflare Tunnel, Tailscale, dsb.). Contoh Nginx:

```nginx
server {
  listen 443 ssl;
  server_name remote.contoh.com;

  ssl_certificate     /path/fullchain.pem;
  ssl_certificate_key /path/privkey.pem;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
  }
}
```

Saat halaman dibuka lewat HTTPS, viewer otomatis memakai `wss://`. Agent juga harus diarahkan
ke alamat HTTPS tersebut, misalnya:

```bash
npm run agent -- --server https://remote.contoh.com
```

> **Peringatan:** kode akses bukan pengganti autentikasi kuat. Gunakan hanya dengan orang yang
> Anda percaya, dan jangan bagikan kode ke orang tak dikenal. Siapa pun yang memegang kode dan
> disetujui dapat mengendalikan PC tersebut.

---

## Struktur proyek

```text
remote-pc/
├─ server.js              # server Express + hub WebSocket + endpoint ZIP agent
├─ lib/zip.js             # pembuat paket ZIP tanpa dependency tambahan
├─ package.json
├─ public/
│  ├─ index.html          # landing page + UI viewer + tombol unduh
│  ├─ css/style.css
│  ├─ js/app.js           # logika koneksi, render frame, input
│  └─ favicon.svg
└─ agent/
   ├─ agent.js            # CLI agent: koneksi WS, persetujuan, relay
   ├─ engine.js           # kompilasi otomatis engine C#
   ├─ engine.cs           # capture layar + injeksi input (SendInput)
   ├─ start-agent.bat     # peluncur untuk Windows
   ├─ install-agent.bat   # installer: dependensi, shortcut, autostart
   ├─ package.json        # manifest agent (dependensi ws)
   ├─ BACA-SAYA.txt       # panduan singkat di dalam paket ZIP
   └─ bin/FarDeskEngine.exe (dibuat otomatis)
```

### Alur data

```text
[PC tujuan] agent + engine C#
      │  frame JPEG (biner) + meta
      ▼
[Server] kode akses, persetujuan, relay
      │  frame JPEG (biner)
      ▼
[Browser] viewer: canvas + input
      │  move / btn / wheel / key / text
      └──────────────► agent ──► engine ──► Windows
```

---

## Troubleshooting

**Kode tidak ditemukan.**
Pastikan agent masih berjalan dan kode yang dimasukkan sama. Kode acak berganti setiap agent
dijalankan ulang; kode tetap di `agent.conf` tidak berubah. Jika server dimulai ulang, agent
akan menyambung lagi (kode tetap tetap sama).

**Agent tidak bisa menyambung ke server.**
Periksa alamat `--server`, pastikan server berjalan, dan Windows Firewall mengizinkan port
server (misalnya 3000) pada PC server. Di PC tujuan tidak perlu membuka port.

**Layar hitam atau tidak ada gambar.**
Layar Windows yang terkunci, layar UAC (secure desktop), atau mode sleep tidak dapat ditangkap.
Buka kunci PC tujuan dan pastikan sesi Windows aktif.

**Windows Defender memblokir atau menghapus engine.**
`engine.cs` dikompilasi menjadi `FarDeskEngine.exe` di `agent/bin/`. Jika antivirus menandainya,
tambahkan folder proyek (atau `agent/bin`) ke pengecualian. Kode sumber lengkap tersedia di
`agent/engine.cs` untuk diperiksa.

**Gambar patah-patah.**
Turunkan kualitas ke **Cepat**, atau periksa jaringan. Frame otomatis dibuang jika antrean
viewer terlalu besar agar tidak menumpuk.

**Tombol tidak berfungsi setelah pindah jendela.**
Klik area layar remote untuk memberi fokus, lalu aktifkan kembali Keyboard bila kontrol sempat
dilepas.

**Port 3000 dipakai aplikasi lain.**
Set `PORT` lain, misalnya `$env:PORT=8080; npm start`.

---

## Batasan saat ini

- Hanya **monitor utama** yang dibagikan (belum ada pemilihan monitor).
- Belum ada transfer file, audio, atau sinkronisasi clipboard otomatis.
- Tidak dapat mengirim **Ctrl+Alt+Del** atau berinteraksi dengan layar UAC yang aman.
- Kualitas disesuaikan untuk jaringan lokal; untuk internet gunakan kualitas **Cepat/Seimbang**.
- Kode akses disimpan di memori server; memulai ulang server akan memutus sesi. Kode acak
  dibuat ulang, sedangkan kode tetap di `agent.conf` tidak berubah.
- Belum ada akun/persistent login: keamanan bergantung pada kode + password/persetujuan
  pemilik PC.

---

## Lisensi

Proyek pribadi. Gunakan dengan bijak dan hanya pada perangkat yang Anda miliki atau yang
Anda beri izin untuk diakses.
