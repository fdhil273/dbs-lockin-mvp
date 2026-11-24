# Main_High_LockIn — Deskripsi (versi Indonesia, draf)

> Catatan: batas 250 kata di guidebook berlaku untuk versi **Inggris** yang dikumpulkan.
> Berkas ini versi Indonesia untuk kamu baca/periksa dulu; setelah disetujui baru diterjemahkan.

## Deskripsi Proyek

Pelajar dan tim kecil biasanya menumpuk tugas, catatan rapat, dan uang di lima aplikasi berbeda. Akibatnya bisa ditebak: keputusan rapat tidak pernah jadi tugas, tenggat terlupa, dan tak ada yang tahu siapa mengerjakan apa. LockIn menutup celah itu.

LockIn adalah aplikasi desktop Windows yang berdiri di atas satu gagasan: **bicara sekali, pekerjaan langsung tertata**. Pengguna menekan satu tombol pintas, lalu muncul pulau kecil yang selalu di atas jendela apa pun. Berbicara atau mengetik dengan bahasa Indonesia sehari-hari ("bayar tagihan internet 250rb, terus besok jam 9 rapat tim desain") langsung menghasilkan data nyata: tugas dengan kuadran Eisenhower, acara di kalender, dan pengeluaran lengkap dengan kategori serta akun — tanpa membuka satu menu pun.

Rapat ditangani dengan cara yang sama. LockIn merekam mikrofon, atau mikrofon ditambah suara peserta rapat online, lalu menghasilkan transkrip dan ringkasan yang otomatis masuk ke Catatan pada project yang tepat. Setiap tugas bisa ditugaskan ke anggota project, sehingga tim empat orang melihat siapa memegang apa — dalam tampilan kalender bulanan, mingguan, atau harian.

Modul keuangan kecil mencatat pemasukan dan pengeluaran per orang maupun per project: kategori, akun, grafik enam bulan, donut per kategori, target tabungan, dan pemindaian struk dari foto.

Semua bisa dipakai dalam antarmuka Indonesia maupun Inggris, dapat berjalan offline bila memakai model AI lokal, dan menyimpan preferensi tampilan di perangkat pengguna — sementara basis data hanya menyimpan data yang memang dibagi antar anggota tim.

## Penjelasan Penggunaan AI

LockIn memakai tiga komponen AI, masing-masing dipilih untuk satu tugas yang jelas.

1. **Ucapan menjadi teks.** Deepgram nova-3 menyalin ucapan bahasa Indonesia beserta tanda baca dan format angka. Dipakai untuk perintah cepat lewat mikrofon maupun untuk merekam rapat, termasuk gabungan mikrofon dan suara sistem saat rapat daring.

2. **Bahasa menjadi struktur.** Satu prompt tunggal (`lib/ai-prompt.ts`) mengubah teks bebas menjadi JSON ketat: tugas beserta kuadran Eisenhower, acara kalender, pengeluaran dengan kategori dan akun, target tabungan, dan catatan. Prompt itu menerima konteks langsung — daftar tugas terbuka, acara mendatang, nama project, saldo dan pengeluaran per kategori, serta anggota tim yang bisa ditugaskan — sehingga model menjawab berdasarkan data nyata, bukan menebak. Prompt yang sama dipakai oleh pulau (pill) dan halaman AI Agent, jadi perilakunya konsisten.

3. **Pilihan model.** Pengguna bisa memakai model daring (Gemini) atau server lokal yang kompatibel OpenAI seperti llama.cpp di laptopnya sendiri, untuk privasi dan demo tanpa internet.

Seluruh kode aplikasi, skema basis data, antarmuka, shell Electron, rancangan prompt, dan pengujian ditulis oleh tim siswa. Tidak ada model yang dilatih atau di-fine-tune oleh tim; AI dipakai sebagai layanan penalaran, bukan pembuat konten. Angka jawaban dihitung lewat query SQL di server lalu diberikan ke model sebagai fakta, karena pengujian awal menunjukkan model salah menghitung ketika diminta menghitung sendiri dari daftar.
