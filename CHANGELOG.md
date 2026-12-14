# Changelog — ARA 406 Ponte

## Redesenho de interface — 2026-12-14

- Nova identidade visual: **prancha heliográfica de projeto de ponte** (cópia
  azul com grade fina, linhas brancas, moldura dupla com marcas de registro,
  escala gráfica 1:406), substituindo o tema ponte/andaime em papel e madeira.
- Elevação da ponte em SVG com cabeceiras hachuradas (margens velha/nova),
  treliça, tabuleiro, pilares, leito do rio e **cotas vivas** do plano
  (vão livre = ocorrências; cota vertical = linhas +/−).
- Regras como quadro de especificações (ESP-01…ESP-05); código e diff como
  Detalhe A/B separados pela cota da travessia; memória de cálculo, notas
  gerais, carimbo "DRY-RUN POR PADRÃO" e carimbo da folha (406-A, rev. B).
- `grafico.svg` e `logo.svg` na mesma identidade (barras hachuradas cotadas,
  carimbo de folha); `demo.gif`/`print.png` regenerados (820×460).
- Núcleo TypeScript, CLI (`plan`/`apply`), API JSON, testes e valores
  preservados — mudou só a apresentação.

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
