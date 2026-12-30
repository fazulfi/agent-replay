# Agent Replay — Rencana Implementasi

- Status: DRAFT untuk persetujuan
- Tanggal: 2026-12-30
- Pemilik: snsford
- Model kerja: solo entry, boleh memakai subagent swarm
- Kategori resmi: **Step Code Plugins**
- Tagline: **Workspace timeline and selective restore for Step 5 agents**
- Target: demo berjalan paling lambat 2027-01-06; submission sebelum hackathon
  berakhir 2027-01-08
- Gate lebih awal: repo publik dan formulir registrasi selesai sebelum
  2027-01-01 15:00 UTC

## 1. Ringkasan keputusan

1. Buat repo baru publik `fazulfi/agent-replay` memakai GitHub CLI lokal setelah
   rencana disetujui.
2. Nama produk: **Agent Replay**.
3. Bentuk produk: declarative plugin Step Code yang membundel local MCP server,
   skill, dan command.
4. Step 5 menjadi inti fitur: agent memanggil tool `replay_begin`,
   `replay_checkpoint`, `replay_diff`, dan `replay_restore` untuk membuat
   checkpoint, menjelaskan perubahan, dan memulihkan file.
5. Data lokal saja. Tidak ada akun, cloud sync, pembayaran, atau API berbayar
   saat plugin berjalan.
6. Stack: TypeScript/Node.js, official MCP TypeScript SDK, dan manifest plugin
   Step Code.
7. Penyimpanan: event log JSONL append-only + content-addressed blob + manifest
   snapshot, SHA-256, gzip, atomic rename.
8. UI: timeline web lokal yang responsif, dibuka manual melalui panel Browser
   Step Code dengan `Ctrl+T`; `oil-ui-pro` menjadi acuan akhir.
9. Differentiator: checkpoint multi-run yang dipicu agent Step 5, timeline diff,
   selective restore satu file, safety checkpoint, dan conflict detection. Bukan
   sekadar menyalin `/undo`.

## 2. Baseline dan bukti

### 2.1 Kondisi awal

- Workspace
  `C:/Users/faizz/Documents/StepCode/tasks/7bf79739-7a1d-4af0-8d62-7471fe2011a1`
  kosong sebelum `PLAN.md` dibuat dan bukan repo Git.
- Karena ini repo baru, `origin/main`, DB produksi, job produksi, halaman
  produksi, data pelanggan, dan plan lama belum ada. Semua angka produksi lama
  adalah **N/A**, bukan nol.
- GitHub CLI sudah terautentikasi sebagai `fazulfi`; token tidak dicatat atau
  ditampilkan ulang.
- Versi lingkungan saat audit: Step Code `1.1.3`, Node.js `v24.14.1`, Windows.

### 2.2 Bukti resmi Step Code

- Step Code tersedia sebagai desktop app dan CLI; desktop memiliki panel kanan
  Changes, Files, Terminal, Browser, Context, dan Subagents. Sumber:
  <https://platform.stepfun.ai/docs/en/step-code/overview> dan
  <https://platform.stepfun.ai/docs/en/step-code/desktop/usage>.
- Plugin deklaratif memakai `step.plugin.json`; field mencakup `id`, `name`,
  `description`, `version`, `entry`, `skills`, `agents`, `commands`,
  `mcpServers`, dan `provision`. Dokumentasi menyatakan `entry` dicatat tetapi
  tidak dimuat, dan Step Code tidak memiliki file-based Hooks. Sumber:
  <https://platform.stepfun.ai/docs/en/step-code/customization/plugins>.
- Format plugin deklaratif tidak boleh diasumsikan menjalankan entry script
  arbitrer. Sumber:
  `plugins/extension-creators/skills/stepcode-plugin-creator/references/plugin-format.md:3,17,24`.
- MCP server lokal dapat dideklarasikan melalui `mcpServers`; setelah install,
  Step Code perlu restart dan `/mcp` digunakan untuk memeriksa capability.
  Sumber: <https://platform.stepfun.ai/docs/en/step-code/customization/plugins>.
- Step Code sudah memiliki `/undo`: hanya membatalkan turn terbaru; rollback
  file hanya untuk operasi `edit`/`write` yang terlacak; seluruh rollback
  ditolak jika target berubah, terhapus, atau ada write yang tidak terlacak.
  Sumber: <https://platform.stepfun.ai/docs/en/step-code/desktop/usage>.
- Contoh resmi `git-checkpoint.ts` membuat stash pada `turn_start` dan
  menawarkan restore saat fork. Sumber:
  `packages/coding-agent/examples/extensions/git-checkpoint.ts:4,20,22,29,44`.
- Extension TypeScript resmi memang memiliki lifecycle event, tetapi rencana ini
  **tidak** bergantung pada extension entry karena declarative plugin tidak
  memuatnya. Sumber: `packages/coding-agent/docs/extensions.md:5,70,825,885`.

### 2.3 Bukti MCP dan standar

- MCP TypeScript SDK resmi mendukung server lokal dan tool yang dapat dipanggil
  model. Sumber: <https://github.com/modelcontextprotocol/typescript-sdk> dan
  <https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html>.
- Cursor memiliki checkpoint di timeline agent untuk preview dan restore file.
  Sumber: <https://cursor.com/docs/agent/overview>.
- VS Code Timeline menampilkan commit dan local save per file. Sumber:
  <https://code.visualstudio.com/docs/sourcecontrol/history>.
- Git reflog mencatat perubahan ref dan berguna untuk recovery. Sumber:
  <https://git-scm.com/docs/git-reflog>.
- Path traversal dan symlink attack wajib dianggap ancaman. Sumber: OWASP
  <https://community.owasp.org/attacks/Path_Traversal>,
  <https://hunting.owasp.org/payloads/symbolic-link-attacks/>, dan CWE-59
  <https://cwe.mitre.org/data/definitions/59.html>.
- SHA-256 mengacu pada NIST FIPS 180-4. Sumber:
  <https://csrc.nist.gov/pubs/fips/180-4/upd1/final>.
- Secret wajib dilindungi dan tidak ditulis ke log/export. Sumber: OWASP Secrets
  Management
  <https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html>.

### 2.4 Bukti hackathon

- Post resmi StepFun menyebut acara 29 Des 2026–8 Jan 2027, solo atau tim 2–3,
  tiga kategori, hingga 100 builder, dan hadiah utama. Sumber:
  <https://x.com/StepFun_ai/status/2137937378379723165>.
- Formulir registrasi resmi menutup 1 Jan 2027 15:00 UTC, meminta URL repo
  GitHub, dan menyebut hasil yang terlihat pengguna paling lambat 6 Jan. Sumber:
  <https://forms.gle/6SVdmZxVhqxyui4b6>.
- Formulir dan panduan resmi menyebut Step 5 harus menjadi kekuatan fitur AI
  inti. Karena itu Agent Replay tidak boleh menjadi perekam pasif; agent Step 5
  harus aktif memakai tool plugin.
- Panduan resmi mencantumkan bobot juri: user value 30, completeness 30,
  kontribusi Step 5 25, dan workflow Step Code 15. Video maksimal 3 menit,
  narasi atau caption Inggris, dan harus menunjukkan dua input serta plugin
  berjalan di Step Code. Sumber: `StepUp-Guide-Dec29-v2.pdf` halaman 4–5.
- Link demo YouTube wajib ada di dekat bagian atas README repo terdaftar paling
  lambat 2027-01-06 15:00 UTC. Repo dan video harus tetap dapat dibuka sampai
  2027-01-08 15:00 UTC. Tidak ada email submission.

## 3. Masalah yang diselesaikan

Agent coding dapat mengubah banyak file dalam satu task. `/undo` bawaan hanya
menangani turn terbaru dan operasi file tertentu. Belum ada alur kerja Step Code
yang memberi agent Step 5 cara untuk:

1. Membuat checkpoint sebelum task berisiko.
2. Membuat checkpoint setelah task selesai.
3. Menampilkan timeline perubahan antar checkpoint.
4. Menjelaskan diff kepada pengguna.
5. Memulihkan satu file secara selektif tanpa membatalkan seluruh percakapan.
6. Menyimpan safety checkpoint sebelum restore dan menolak file yang berubah
   eksternal.

Agent Replay mengisi gap tersebut melalui MCP tool yang dipanggil Step 5, bukan
dengan mengklaim semua produk lain tidak memiliki timeline.

## 4. MVP dan batas scope

### 4.1 Thin slice wajib

1. Declarative plugin `agent-replay` terpasang lewat mekanisme plugin Step Code.
2. Local MCP server menyediakan tool `replay_begin`, `replay_checkpoint`,
   `replay_status`, `replay_diff`, `replay_restore`, dan `replay_open`.
3. Skill mengajarkan Step 5 kapan memanggil tool dan cara menjelaskan hasilnya.
4. Command `/replay` meminta Step 5 membuka timeline melalui `replay_open`.
5. Snapshot incremental workspace pada checkpoint eksplisit.
6. Timeline multi-checkpoint dengan daftar file dan ringkasan.
7. Diff preview satu file teks.
8. Selective restore satu file dengan safety checkpoint dan conflict detection.
9. Default exclude path sensitif; file yang terdeteksi sensitif tidak dipersist
   dan ditandai non-restorable.
10. UI web lokal sederhana, responsif, dan aman.
11. Repo demo deterministik dan video 60–90 detik.
12. Satu E2E nyata di Step Code dari instalasi package final.

### 4.2 Fitur yang ditunda

- Multi-file restore.
- Export JSON/Markdown.
- Security status screen.
- Mode demo khusus di dalam produk.
- Restore binary.
- Migrasi schema yang kompleks.
- Cloud sync, akun, pembayaran, marketplace publication, dan remote SSH.

### 4.3 Target terukur

Target berikut adalah acceptance criteria, bukan angka produksi saat ini:

- Demo inti selesai dalam 90 detik.
- Snapshot incremental p95 ≤ 500 ms untuk repo demo 1.000 file dengan total ≤ 10
  MB.
- Restore satu file demo selesai ≤ 2 detik.
- Timeline pertama tampil ≤ 2 detik pada lokal.
- 0 secret tersimpan di blob, diff, log, UI, export, screenshot, atau video pada
  test fixture.
- 0 critical/high finding pada review keamanan sebelum submit.
- Screenshot nyata desktop dan mobile tersedia untuk semua state utama.

## 5. Arsitektur

### 5.1 Bentuk package

```text
agent-replay/
  step.plugin.json
  package.json
  server/
    index.mjs
    tools.mjs
    snapshot.mjs
    blob-store.mjs
    restore.mjs
    security.mjs
    web-server.mjs
  skills/
    agent-replay/
      SKILL.md
  commands/
    replay.md
  demo/
  tests/
  docs/
```

`step.plugin.json` mendeklarasikan `mcpServers`, `skills`, dan `commands`.
`package.json` dipakai untuk development/test, tetapi artefak final harus
self-contained: bundle server dan MCP SDK menjadi satu file `.mjs` tanpa
`node_modules`. Rencana tidak menggunakan `entry` sebagai entry script aktif.

Artefak submission adalah ZIP berisi satu root plugin, file server bundel,
manifest, skill, command, README, dan `SHA256SUMS`. Versi dicatat pada manifest
dan checksum diverifikasi sebelum E2E clean import.

### 5.2 Tool MCP

1. `replay_begin` — wajib `sessionId` dan `idempotencyKey`, mulai run ID,
   snapshot sebelum, kembalikan run ID.
2. `replay_checkpoint` — wajib `runId` dan `idempotencyKey`, snapshot sesudah,
   hitung delta, tutup run.
3. `replay_status` — ringkasan timeline dan status keamanan.
4. `replay_diff` — diff sebelum/sesudah untuk satu file.
5. `replay_restore` — preflight, safety checkpoint, apply, verify, hasil.
6. `replay_open` — mulai web server localhost dan kembalikan URL plus one-time
   code.

### 5.3 Peran Step 5

- Sebelum task multi-file atau berisiko, Step 5 memanggil `replay_begin`.
- Sesudah task, Step 5 memanggil `replay_checkpoint`.
- Saat pengguna meminta penjelasan, Step 5 memanggil `replay_status` dan
  `replay_diff`, lalu merangkum perubahan dengan bahasanya sendiri.
- Saat pengguna meminta rollback, Step 5 memanggil `replay_restore` hanya
  setelah pengguna mengonfirmasi tindakan.
- Demo harus menunjukkan tool call Step 5 yang nyata; inilah memenuhi syarat
  “Step 5 powers core AI feature”.

### 5.4 Penyimpanan

Default data dir di luar workspace:
`path.join(os.homedir(), ".agent-replay", workspaceHash)`. Path di-resolve
dengan `realpath` dan containment check; jika workspace adalah home directory
atau data dir masih berada di dalam workspace, gunakan fallback di temp dir atau
gagal tertutup.

- `events.jsonl` — event append-only.
- `blobs/<sha256>.gz` — isi file non-sensitif.
- `manifests/<snapshot-id>.json` — path, hash, ukuran, tipe, mode.
- `safety/<checkpoint-id>/` — safety checkpoint sebelum restore.
- `config.json` — retention, exclude, limit.
- Schema version eksplisit; upgrade kecil melalui migrasi idempoten.

Data dir tidak boleh berada di dalam workspace dan tidak boleh mengikuti
symlink. Karena MCP dan agent berjalan sebagai user Windows yang sama,
permission file tidak dianggap sebagai batas keamanan. Threat model MVP
melindungi dari korupsi, edit tidak sengaja, truncation, dan rollback ke state
lama; bukan dari proses jahat yang memiliki hak user Windows yang sama dan akses
shell penuh.

Audit store memakai hash-chain, MAC, sequence monotonik, dan signed head anchor.
Anchor disimpan melalui Windows Credential Manager/DPAPI di luar data dir dan
workspace. Startup dan preflight restore menolak sequence di bawah anchor,
truncation, atau chain yang tidak valid. Jika broker tidak tersedia, checkpoint
gagal tertutup. Klaim “tidak dapat dimanipulasi agent” tidak digunakan.

Blob, manifest, dan event dienkripsi at-rest dengan key yang dilindungi OS. Jika
enkripsi tidak tersedia, checkpoint gagal tertutup. Path, hash, dan metadata
file yang terdeteksi sensitif tidak dipersist.

### 5.5 Keamanan dan safety invariants

1. Semua path dinormalisasi dan wajib berada di dalam workspace.
2. Symlink, junction, reparse point, hardlink, ADS, UNC, dan tipe path Windows
   yang tidak didukung diperlakukan fail-closed.
3. File sensitif atau path sensitif default-exclude; jika konten terdeteksi
   sensitif, file ditandai non-restorable dan blob tidak ditulis.
4. Restore tidak boleh menghapus file asli sebelum safety checkpoint selesai dan
   terverifikasi.
5. Restore satu file memakai journal berfase
   `prepared → backup verified → swapped → verified → committed`, `fsync`,
   revalidasi sebelum apply, dan recovery saat startup. Operasi bersifat
   idempoten; partial state dilaporkan dengan jelas.
6. File yang berubah di luar Agent Replay setelah checkpoint menyebabkan restore
   ditolak secara default.
7. Event, manifest, dan blob diverifikasi hash; korupsi menggagalkan operasi
   secara tertutup.
8. Server web bind ke `127.0.0.1`, memakai one-time code acak minimal 128 bit
   melalui URL fragment, TTL singkat, single-use, rate limit, lalu cookie
   `HttpOnly`, `SameSite=Strict` dengan idle/absolute timeout. Server mati
   otomatis setelah idle.
9. Server memvalidasi `Host` dan `Origin`, memakai CSP ketat,
   `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, dan tidak memuat
   asset pihak ketiga.
10. Restore hanya melalui POST, memerlukan CSRF token dan custom header, serta
    mencegah double-submit. MVP tidak menyediakan force restore; konflik selalu
    memerlukan checkpoint baru dan konfirmasi ulang.
11. Diff di-escape sebagai teks; tidak ada rendering HTML dari isi file.
12. Limit ukuran file, jumlah file, retention, dan ukuran response wajib dapat
    dikonfigurasi.
13. Plugin tidak mengirim data ke internet; dependency dan host telemetry diuji
    terpisah.
14. Run memiliki `sessionId`, `runId`, sequence atomik, idempotency key,
    workspace mutex, dan TTL. Run yatim ditutup sebagai `aborted` saat startup.

## 6. UI/UX

### 6.1 Arah visual

- Domain workspace developer tool, bukan landing page.
- Ringkas, padat, kontras tinggi, hierarki jelas.
- Tema light/dark mengikuti Step Code; warna status konsisten.
- Timeline di kiri, diff di kanan, detail/restore di bawah atau drawer.
- Motion halus hanya untuk membuka panel dan perubahan state; hormati
  `prefers-reduced-motion`.
- `oil-ui-pro` menjadi penentu akhir; skill UI lain hanya pendukung.

### 6.2 Layar

1. **Timeline** — daftar checkpoint, status, jumlah file, waktu, ringkasan.
2. **Diff** — before/after satu file, garis berubah, tombol restore.
3. **Restore confirmation** — path exact, jenis operasi, konsekuensi, lokasi
   safety checkpoint, dan status konflik. MVP tidak menyediakan force restore.
4. **Empty/error state** — belum ada checkpoint, blob korup, file berubah
   eksternal, server gagal.

### 6.3 Aksesibilitas dan state

- Dialog memakai `role="dialog"`, `aria-modal="true"`, accessible name dan
  description, focus trap, initial focus, return focus, keyboard navigation,
  Escape, dan status `aria-live`.
- Tombol restore nonaktif saat processing dan tidak dapat submit ganda.
- State wajib: loading, ready, restoring, success, partial failure, conflict,
  redacted, empty, dan error.
- Konten file selalu di-escape; tidak ada HTML/asset dari file yang dirender.

### 6.4 Wajib screenshot nyata

Ambil dan audit screenshot pada:

- Panel Browser Step Code pada lebar nyata desktop, bukan hanya standalone page.
- Desktop 1440×900: timeline, diff, restore confirmation, empty, error.
- Narrow viewport 390×844 di browser desktop: timeline, diff, restore
  confirmation. Ini bukan klaim screenshot perangkat mobile fisik.
- Light dan dark.
- State conflict, redacted, success, dan partial failure.
- Bukti interaksi keyboard plus review visual independen.
- Semua screenshot disimpan di `docs/evidence/ui/`.

Karena API untuk membuka Browser panel tidak terbukti, `/replay` menampilkan URL
dan instruksi `Ctrl+T`; jangan mengklaim otomatis membuka panel.

## 7. Test dan bukti runtime

### 7.1 Red tests wajib lebih dulu

1. Restore menolak path traversal.
2. Restore menolak symlink/junction/reparse-point escape.
3. Restore menolak ADS, UNC, hardlink, dan tipe path Windows yang tidak
   didukung.
4. Restore tidak menghapus file asli jika safety checkpoint gagal.
5. Restore menolak file yang berubah eksternal.
6. Restore dua kali menghasilkan state akhir sama dan tidak merusak blob.
7. Crash di setiap tahap journal dapat dipulihkan atau dilaporkan parsial dengan
   state yang jelas.
8. Blob atau manifest korup menggagalkan restore.
9. Secret tidak tersimpan di blob, diff, log, UI, export, screenshot, video,
   atau crash dump.
10. Checkpoint paralel memiliki run ID, sequence, dan relasi yang benar.
11. Data store di luar workspace tidak ikut ter-scan; edit tidak sengaja,
    truncation, dan rollback ke chain lama yang valid terdeteksi. Test tidak
    mengklaim perlindungan dari shell jahat dengan hak user yang sama.
12. Server menolak XSS, CSRF, Origin spoof, Host/DNS rebinding, dan token
    leakage.

### 7.2 Matriks E2E

P0 wajib untuk Definition of Done:

- Install bersih dari ZIP final tanpa `node_modules`, restart Step Code, cek
  `/mcp`.
- Prompt multi-tool: Step 5 memanggil `replay_begin` dan `replay_checkpoint`.
- Shell/untracked write dibuktikan lewat checkpoint eksplisit.
- Edit eksternal setelah checkpoint: restore ditolak.
- Restore satu file: hasil dan hash diverifikasi.
- Bandingkan `/undo`, git-checkpoint resmi, dan Agent Replay pada skenario yang
  sama.
- UI P0: panel desktop, narrow viewport, keyboard, dan state conflict/success.

P1 jika waktu tersedia:

- Restart, resume, fork, new session, dan dua proses.
- Network spy menyeluruh.
- Full UI state matrix, reduced motion, dan kontras.

### 7.3 Bukti yang harus diserahkan

- Command persis, environment, versi Step Code/Node/OS, commit SHA, exit code,
  dan output nyata.
- Screenshot nyata panel Step Code dan narrow viewport.
- Video demo 60–90 detik.
- Daftar check yang belum bisa dijalankan dan alasannya.

## 8. Migrasi, retensi, dan kompatibilitas

- Tidak ada DB produksi atau migrasi data lama.
- Storage lokal memakai schema version dan backup sebelum migrasi.
- Plugin gagal aman bila data dir berasal dari versi yang lebih baru.
- Default retention: 7 hari atau 50 checkpoint, mana yang lebih dulu; blob hanya
  dihapus jika tidak direferensikan manifest/safety checkpoint. GC menghapus
  event, manifest, dan blob secara transaksional dan mem-pin active run/safety.
- Disk penuh menggagalkan checkpoint dengan pesan jelas; tidak menghapus data
  lama diam-diam.
- Uninstall tidak menghapus data pengguna tanpa konfirmasi eksplisit.
- First-run notice menjelaskan data yang direkam, lokasi penyimpanan, retensi,
  dan kontrol disable/delete. Snapshot pertama hanya berjalan setelah opt-in
  pengguna; kontrol delete menghapus workspace store secara eksplisit.

## 9. Urutan rilis dan jadwal

1. **2026-12-30** — buat repo publik, simpan plan/megaprompt, submit formulir
   sebelum cutoff, verifikasi dan simpan receipt registrasi, spike MCP dan
   plugin manifest.
2. **2026-12-31** — MCP tools, snapshot, blob store, path security, secret
   exclusion.
3. **2027-01-01** — diff, restore satu file, safety checkpoint, red tests
   destructive; 1 Jan hanya contingency sebelum 15:00 UTC bila receipt 30 Des
   belum lengkap.
4. **2027-01-02** — web timeline dan diff viewer.
5. **2027-01-03** — integrasi Step Code, screenshot panel desktop/mobile,
   perbaikan UI.
6. **2027-01-04** — adversarial security review dan fault injection.
7. **2027-01-05** — video, README, instalasi, submission draft, checklist akhir.
8. **2027-01-06** — freeze fitur dan kirim hasil yang terlihat pengguna.
9. **2027-01-07–08** — buffer hanya untuk bug blocker; tidak menambah fitur.

## 10. Pengaman tenggat dan biaya

- Plugin runtime tidak memakai API berbayar.
- Tidak menambah dependency, cloud service, atau akun berbayar tanpa
  persetujuan.
- Budget pengendalian build: maksimal 300.000 token total termasuk cadangan
  50.000 token untuk demo dan blocker. Rata-rata maksimal 37.500 token/hari;
  peak day boleh lebih tinggi, tetapi hard stop total tetap berlaku. Ini batas
  pengendalian, bukan estimasi konsumsi.
- Jika budget terlampaui, hentikan workflow besar dan lanjut dengan tool
  terarah; catat gap dan jangan mengorbankan test destructive.
- Jika spike MCP/plugin gagal pada 2026-12-30, pivot ke prototype yang jujur dan
  konfirmasi eligibility sebelum submission; jangan mengklaim plugin berjalan.
- MVP tidak memiliki jalur uang. Jika pembayaran ditambahkan setelah hackathon,
  red test ledger, idempotency, webhook, refund, dan race condition wajib dibuat
  lebih dulu.

## 11. Risiko dan mitigasi

1. **Eligibility plugin/MCP belum dikonfirmasi** — tanya penyelenggara lewat
   Discord sebelum cutoff; simpan jawaban.
2. **API plugin berubah** — spike dua jam pertama dan pin versi Step Code yang
   diuji.
3. **Snapshot terlalu lambat** — incremental hash, exclude default, limit, dan
   benchmark fixture tetap.
4. **Shell writes tidak terdeteksi otomatis** — checkpoint eksplisit adalah
   source of truth; watcher best-effort dan boleh dipotong.
5. **Restore merusak kerja pengguna** — safety checkpoint, conflict detection,
   journal, `fsync`, konfirmasi, dan atomic apply per file.
6. **Secret bocor** — exclude path, deteksi konten, non-restorable marker, test
   menyeluruh, dan review sebelum publish.
7. **Scope membengkak** — thin slice dan cut list tegas; freeze 6 Jan.
8. **Demo gagal live** — repo demo deterministik, video cadangan, mode offline.
9. **Dinilai duplikat `/undo`** — demo perbandingan pada checkpoint lama,
   selective file restore, safety checkpoint, conflict rejection, dan integrasi
   tool Step 5.

## 12. Definition of Done

- Repo publik tersedia dan README menjelaskan masalah, instalasi, demo, dan
  batasan.
- Formulir registrasi tersubmit sebelum 2027-01-01 15:00 UTC dan receipt
  disimpan.
- Plugin terpasang dan MCP tools terlihat di Step Code nyata.
- Demo 90 detik menunjukkan Step 5 memanggil tool, membuat checkpoint,
  menjelaskan diff, dan memulihkan file.
- Semua red tests destructive hijau.
- Screenshot panel desktop dan narrow viewport light/dark tersedia dan direview.
- Tidak ada secret, token, atau data privat di repo, log, atau evidence.
- Plan, megaprompt, dan build queue tersimpan di repo.
- Submission hackathon dikirim sebelum tenggat resmi yang terkonfirmasi.

## 13. Megaprompt eksekusi

```text
Bangun Agent Replay di repo fazulfi/agent-replay sebagai declarative plugin
Step Code dengan local MCP server, skill, dan command. Plugin harus
benar-benar terpasang dan tools-nya dipanggil Step 5, bukan mockup.

Konteks:
- Solo entry snsford; subagent swarm boleh dipakai.
- Demo paling lambat 6 Jan 2027; submission sebelum 8 Jan 2027.
- Registrasi ditutup 1 Jan 2027 15:00 UTC.
- Stack TypeScript/Node.js, official MCP TypeScript SDK, dan step.plugin.json.
- Data lokal saja; tanpa cloud, akun, atau pembayaran.

Tugas:
1. Baca plan ini dan dokumentasi resmi Step Code/MCP yang dirujuk.
2. Buat step.plugin.json dengan mcpServers, skills, dan commands;
   jangan mengandalkan entry script.
3. Implementasikan MCP tools replay_begin, replay_checkpoint,
   replay_status, replay_diff, replay_restore, dan replay_open.
4. Implementasikan snapshot incremental, CAS blob SHA-256, enkripsi at-rest,
   secret exclusion, path/symlink/junction guard, tamper-evident audit store,
   journal berfase, fsync, safety checkpoint, dan conflict detection.
5. Buat skill yang membuat Step 5 memakai tools untuk checkpoint,
   menjelaskan diff, dan restore setelah konfirmasi.
6. Buat command /replay dan web timeline lokal yang responsif dan aman.
7. Tulis red tests untuk seluruh destructive path sebelum implementasi restore.
8. Bundle server dan SDK menjadi satu .mjs self-contained, buat ZIP final dan
   SHA256SUMS, lalu install bersih tanpa node_modules dan jalankan E2E nyata.
9. Ambil screenshot panel Step Code desktop 1440x900 dan narrow viewport 390x844
   untuk semua state utama.
10. Review keamanan dan UI dengan subagent read-only; perbaiki temuan blocker.
11. Buat repo demo, video 60-90 detik, README, evidence, dan docs/BUILD_QUEUE.md.

Wajib:
- Jangan mengarang API Step Code; pakai dokumentasi resmi.
- Jangan menyimpan secret.
- Jangan mengirim data ke internet.
- Jangan menambah fitur di luar thin slice.
- Laporkan command, output nyata, screenshot, dan check yang belum bisa dijalankan.

Selesai jika plugin terpasang di Step Code, Step 5 memakai tools, demo
berhasil, seluruh red tests hijau, dan evidence runtime lengkap.
```

## 14. Sumber

- Post resmi StepUp Hackathon:
  <https://x.com/StepFun_ai/status/2137937378379723165>
- Form registrasi: <https://forms.gle/6SVdmZxVhqxyui4b6>
- Step Code overview: <https://platform.stepfun.ai/docs/en/step-code/overview>
- Plugins and packages:
  <https://platform.stepfun.ai/docs/en/step-code/customization/plugins>
- Desktop usage dan `/undo`:
  <https://platform.stepfun.ai/docs/en/step-code/desktop/usage>
- Permissions:
  <https://platform.stepfun.ai/docs/en/step-code/guides/permissions>
- Extensions:
  <https://github.com/stepfun-ai/Step-Code/blob/main/packages/coding-agent/docs/extensions.md>
- Packages:
  <https://github.com/stepfun-ai/Step-Code/blob/main/packages/coding-agent/docs/packages.md>
- Git checkpoint example:
  <https://github.com/stepfun-ai/Step-Code/blob/main/packages/coding-agent/examples/extensions/git-checkpoint.ts>
- Plugin format:
  <https://github.com/stepfun-ai/Step-Code/blob/main/plugins/extension-creators/skills/stepcode-plugin-creator/references/plugin-format.md>
- MCP TypeScript SDK: <https://github.com/modelcontextprotocol/typescript-sdk>
- MCP tools: <https://ts.sdk.modelcontextprotocol.io/v2/servers/tools.html>
- Cursor checkpoints: <https://cursor.com/docs/agent/overview>
- VS Code Timeline: <https://code.visualstudio.com/docs/sourcecontrol/history>
- Git reflog: <https://git-scm.com/docs/git-reflog>
- OWASP path traversal: <https://community.owasp.org/attacks/Path_Traversal>
- CWE-59: <https://cwe.mitre.org/data/definitions/59.html>
- NIST FIPS 180-4: <https://csrc.nist.gov/pubs/fips/180-4/upd1/final>
- OWASP Secrets Management:
  <https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html>
