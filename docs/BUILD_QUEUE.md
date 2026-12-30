# Build Queue

- AR-001 — DONE: buat repo publik dan simpan plan/megaprompt.
- AR-002 — DONE: scaffold declarative plugin + MCP server.
- AR-003 — DONE: snapshot, blob store, enkripsi, audit chain.
- AR-004 — DONE: diff dan selective restore satu file.
- AR-005 — DONE: web timeline dan aksesibilitas.
- AR-006 — DONE: Step 5 skill dan command `/replay`.
- AR-007 — DONE: bundle ZIP + SHA256SUMS dan clean import.
- AR-008 — DONE: E2E, review keamanan/UI, dan bukti runtime.
- AR-009 — DONE: video YouTube tersedia di
  [NN6EhQJI5ww](https://youtu.be/NN6EhQJI5ww) dan link sudah dipasang di README.

## Urutan

1. Core storage dan security.
2. MCP tools.
3. Web UI.
4. Skill/command.
5. Tests dan review.
6. Package dan submission.

## Stop conditions

- Hentikan penambahan fitur jika red test destructive gagal.
- Jangan push secret atau data workspace nyata.
- Jangan klaim plugin berjalan sebelum clean import dan E2E lolos.
