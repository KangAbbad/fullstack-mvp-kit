# Architecture Decision Records (ADR)

Dokumen di direktori ini mencatat keputusan arsitektur tingkat monorepo pada `fullstack-mvp`, mencakup distribusi plugin Antigravity, CLI scaffolding, serta sinkronisasi infrastruktur antar proyek turunan. Keputusan runtime aplikasi template dicatat secara terpisah di repositori `fullstack-mvp-template`.

## Kapan ADR Monorepo Perlu Dibuat?

Buat ADR baru di sini saat mengambil keputusan yang berdampak pada struktur monorepo, tooling CLI (`bin/cli.mjs`), distribusi plugin (`plugin/`), atau pipeline rilis.

## Cara Menambahkan ADR

1. Salin [0000-template.md](./0000-template.md) dengan nomor urut berikutnya (`0004-judul-singkat.md`).
2. Isi setiap bagian secara ringkas dan berbasis prinsip tanpa filler.
3. Daftarkan ADR baru pada tabel indeks di bawah ini.

## Indeks ADR

| No                                                            | Judul                                                            | Status                                                                               | Tanggal    |
| ------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------- |
| [0000](./0000-template.md)                                    | Template ADR                                                     | Template                                                                             | 2026-12-05 |
| [0001](./0001-isolated-multi-editor-plugin-and-sync-infra.md) | Distribusi Plugin Multi-Editor Terisolasi Murni dan `sync-infra` | Superseded in part by [0002](./0002-antigravity-only-plugin-distribution.md)         | 2026-12-05 |
| [0002](./0002-antigravity-only-plugin-distribution.md)        | Distribusi Plugin Khusus Antigravity (`plugin/`)                 | Accepted                                                                             | 2026-12-05 |
| [0003](./0003-split-kit-and-template.md)                      | Pemisahan `fullstack-mvp-kit` dan `fullstack-mvp-template`       | Accepted                                                                             | 2026-12-12 |
| [0004](./0004-strangler-ratchet-sealed-verifier-and-jev-shadow.md) | Strangler-Ratchet, Sealed Verifier, and Jev Shadow Evaluator  | Accepted                                                                             | 2026-12-31 |
| [0005](./0005-setup-wizard-mcp-app-and-plugin-data-secrets.md)     | Setup Wizard MCP App and Plugin-Data Secret Store             | Accepted                                                                             | 2026-12-31 |
| [0006](./0006-allow-external-browser-mcp-and-tooling.md)           | Allow External Browser MCPs, Plugins, and Tooling             | Accepted                                                                             | 2027-01-02 |
