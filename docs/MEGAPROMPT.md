# Agent Replay Megaprompt

Bangun Agent Replay di repo `fazulfi/agent-replay` sebagai declarative plugin
Step Code dengan local MCP server, skill, dan command. Plugin harus benar-benar
terpasang dan tools-nya dipanggil Step 5, bukan mockup.

## Konteks

- Solo entry `snsford`; subagent swarm boleh dipakai.
- Demo paling lambat 6 Jan 2027; submission sebelum 8 Jan 2027.
- Registrasi ditutup 1 Jan 2027 15:00 UTC.
- Stack TypeScript/JavaScript Node.js, official MCP TypeScript SDK, dan
  `step.plugin.json`.
- Data lokal saja; tanpa cloud, akun, atau pembayaran.

## Tugas

1. Baca `PLAN.md` dan dokumentasi resmi Step Code/MCP yang dirujuk.
2. Buat `step.plugin.json` dengan `mcpServers`, `skills`, dan `commands`; jangan
   mengandalkan `entry` script.
3. Implementasikan MCP tools `replay_begin`, `replay_checkpoint`,
   `replay_status`, `replay_diff`, `replay_restore`, dan `replay_open`.
4. Implementasikan snapshot incremental, CAS blob SHA-256, enkripsi at-rest,
   secret exclusion, path/symlink/junction guard, tamper-evident audit store,
   journal berfase, `fsync`, safety checkpoint, dan conflict detection.
5. Buat skill yang membuat Step 5 memakai tools untuk checkpoint, menjelaskan
   diff, dan restore setelah konfirmasi.
6. Buat command `/replay` dan web timeline lokal yang responsif dan aman.
7. Tulis red tests untuk seluruh destructive path sebelum implementasi restore.
8. Bundle server dan SDK menjadi satu `.mjs` self-contained, buat ZIP final dan
   `SHA256SUMS`, lalu install bersih tanpa `node_modules` dan jalankan E2E
   nyata.
9. Ambil screenshot panel Step Code desktop 1440x900 dan narrow viewport 390x844
   untuk semua state utama.
10. Review keamanan dan UI dengan subagent read-only; perbaiki temuan blocker.
11. Buat repo demo, video 60-90 detik, README, evidence, dan
    `docs/BUILD_QUEUE.md`.

## Wajib

- Jangan mengarang API Step Code; pakai dokumentasi resmi.
- Jangan menyimpan secret.
- Jangan mengirim data ke internet.
- Jangan menambah fitur di luar thin slice.
- Laporkan command, output nyata, screenshot, dan check yang belum bisa
  dijalankan.

## Selesai jika

Plugin terpasang di Step Code, Step 5 memakai tools, demo berhasil, seluruh red
tests hijau, dan evidence runtime lengkap.
