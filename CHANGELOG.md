# Changelog — ARA 406 Ponte

## 1.0.0 — 2026-12-14

- Lançamento inicial (construção local, família ARA 4xx de ferramentas dev locais/privadas).
- Codemods em TypeScript com tipos apagáveis no Node 24, zero dependências de runtime.
- Regras embutidas: `require-para-import`, `var-para-const`, `console-para-logger`,
  `renomear-api` (mapa configurável) e `custom` (regex via JSON).
- Dry-run por padrão com diff unificado antes de qualquer escrita.
- `apply` só com `--apply` explícito e backup em `.ara406-backup/` (ou `.bak`).
- Web local em `127.0.0.1:4060` (tema ponte/andaime) e API JSON com
  200/400/404/405; `POST /api/apply` exige `confirmacao: "APLICAR"`.
- 57 testes com `node:test`, gráfico SVG gerado e demo determinística.
