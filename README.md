<p align="center"><img src="logo.svg" width="140" alt="Logo do ARA 406 Ponte: elevação da ponte em linhas brancas sobre cópia heliográfica azul, com cota do vão"></p>

# ARA 406 Ponte

**Da margem velha à nova, sem molhar os pés.**

![Demo do ARA 406 Ponte: a prancha heliográfica desenha a treliça, o código legado entra no Detalhe A e o diff surge no Detalhe B](demo.gif)

Codemods e migração de APIs **100% locais**: a Ponte lê o seu código legado,
mostra o **diff unificado antes de tocar em qualquer arquivo** (dry-run é o
padrão) e só atravessa — escreve — quando você confirma explicitamente, com
backup do original. Sem rede, sem conta, sem mandar código para a nuvem.

Família ARA 4xx: ferramentas de dev locais e privadas, um especialista por número.

![Interface web do ARA 406 Ponte: prancha heliográfica azul com elevação cotada da ponte, Detalhe A (margem velha), Detalhe B (margem nova) e carimbo de folha](print.png)

## O que ela faz

| Regra | Antes | Depois |
|---|---|---|
| `require-para-import` | `const fs = require('node:fs');` | `import fs from 'node:fs';` |
| `var-para-const` | `var total = 10;` | `const total = 10;` (reatribuído vira `let`) |
| `console-para-logger` | `console.log('oi');` | `logger.info('oi');` (+ import do logger) |
| `renomear-api` | `buscarDadosV1(id);` | `buscarDados(id);` (mapa configurável) |
| `custom` | `TODO_LEGADO: revisar` | `TODO: revisar` (regex via JSON) |

Detalhes de cada regra:

- **require → import** cobre default, desestruturação (`const { join } = require(...)`,
  com apelido virando `as`), propriedade (`require('node:fs').readFileSync`) e
  require solto de efeito colateral. Require dinâmico no meio de uma expressão
  **não** é tocado.
- **var → const/let** só mexe em declarações simples de um nome: sem
  reatribuição vira `const`; reatribuído (`=`, `+=`, `++`), sem valor inicial
  ou em `for (...)` vira `let`. `var a = 1, b = 2;` fica como está — segurança
  antes de pressa.
- **console → logger** mapeia `log→info`, `warn→warn`, `error→error`,
  `debug→debug` e insere `import { logger } from "./logger.js";` depois dos
  imports do topo, só se ainda não houver um `logger` no arquivo.
- **renomear API** usa o mapa embutido (`buscarDadosV1→buscarDados`,
  `criarClienteLegado→criarCliente`, `enviarEmailAntigo→enviarEmail`,
  `obterUsuarioAntigo→obterUsuario`) ou o seu, via config. Só identificador inteiro.
- **custom** é buscar/substituir com regex vinda de JSON, com grupos `$1`, `$&` etc.

## Valores reais do exemplo embutido

A demo roda sobre dois arquivos legados embutidos (`src/legado.js` e
`src/util.js`, também em `exemplos/legado.js`):

- **17 ocorrências** em **2/2 arquivos alterados**, **+19 −17 linhas**;
- por regra: require→import **3**, var→const/let **5**, console→logger **5**,
  renomear-api **4**, custom **0** (sem config);
- rodar a Ponte de novo sobre o resultado encontra **0 ocorrências**
  (a travessia é idempotente no exemplo — há teste disso).

![Gráfico de ocorrências por regra no exemplo embutido, em prancha heliográfica com barras hachuradas e cota](grafico.svg)

## Como rodar

Requer **Node 24** (tipos apagáveis do TypeScript, `--experimental-strip-types`).
Zero dependências: não há `npm install`.

```sh
./bin/ara406 demo                      # exemplo embutido + diff (dry-run)
./bin/ara406 plan ./meu-projeto        # diff unificado, não escreve nada
./bin/ara406 plan ./meu-projeto var-para-const
./bin/ara406 plan ./meu-projeto --json
./bin/ara406 apply ./meu-projeto --apply            # escreve, com backup
./bin/ara406 apply ./meu-projeto --apply --backup bak
./bin/ara406 serve                     # web em http://127.0.0.1:4060
./bin/ara406 grafico                   # regenera grafico.svg
./bin/ara406 help
```

`apply` **sem** `--apply` mostra o plano, recusa e sai com código 2 — nada é
escrito. Com `--apply`, o original vai para `.ara406-backup/` espelhando os
caminhos relativos (ou vira `arquivo.js.bak` com `--backup bak`) antes da escrita.

### Configuração (JSON)

```sh
./bin/ara406 plan ./meu-projeto --config exemplos/ponte.config.json
```

```json
{"renomear": {"buscarDadosV1": "buscarDados"},
 "custom": {"nome": "limpar-marcador", "buscar": "TODO_LEGADO", "substituir": "TODO"},
 "loggerImport": "import { logger } from \"./logger.js\";"}
```

A varredura de pasta considera `.js .mjs .cjs .jsx .ts .tsx` até 512 KiB por
arquivo e ignora `node_modules`, `.git`, `dist`, `coverage`, pastas ocultas e
a própria `.ara406-backup`.

## Interface web

`./bin/ara406 serve` sobe a prancha em **http://127.0.0.1:4060** — só localhost.
A interface é uma **prancha heliográfica de projeto de ponte**: cópia azul com
grade fina, linhas brancas, moldura dupla com marcas de registro e escala
gráfica 1:406. No topo, a **elevação da ponte** (cabeceiras hachuradas das
margens velha e nova, treliça, tabuleiro, pilares e leito do rio) traz
**cotas vivas** — o vão livre mostra as ocorrências do último plano e a cota
vertical, as linhas +/−. As regras viram um **quadro de especificações**
(ESP-01…ESP-05), o código legado entra no **Detalhe A** e o diff no
**Detalhe B**, separados pela cota vertical da travessia; embaixo ficam a
memória de cálculo, as notas gerais, o carimbo "DRY-RUN POR PADRÃO" e o
carimbo da folha (folha 406-A, escala, revisão). Dá para ligar e desligar
regras, carregar o exemplo, planejar (dry-run), copiar o resultado e aplicar
no código colado digitando `APLICAR` na confirmação.

## API JSON

| Rota | Método | O que faz |
|---|---|---|
| `/` | GET | interface web |
| `/api/saude` | GET | `{ok, servico, host, porta}` |
| `/api/regras` | GET | as 5 regras com descrição e exemplos |
| `/api/exemplo` | GET | arquivos do exemplo + plano calculado |
| `/api/plan` | POST | dry-run: `{codigo}` ou `{arquivos:[{caminho,codigo}]}` ou `{pasta}`, com `regra`/`regras` e `config` opcionais |
| `/api/apply` | POST | igual ao plan, mas exige `confirmacao: "APLICAR"`; com `pasta`, escreve com backup; sem pasta, devolve o código transformado sem escrever em disco |
| `/grafico.svg` | GET | gráfico gerado do exemplo |

Erros seguem o combinado: **400** para JSON inválido, entrada faltando, regra
desconhecida, regex inválida ou apply sem confirmação; **404** para rota
desconhecida; **405** para método errado.

```sh
curl -s localhost:4060/api/plan -H 'content-type: application/json' \
  -d '{"codigo":"var x = 1;\nconsole.log(x);\n"}'
```

## Privacidade

Tudo roda na sua máquina: o servidor escuta só em `127.0.0.1:4060`, nenhuma
regra faz rede, não há telemetria nem dependência para baixar. Seu código só
sai do disco se você mandar — e mesmo assim, com backup.

## Testes

```sh
make test        # ou: node --experimental-strip-types --test tests/ponte.test.ts
make demo
make grafico     # regenera grafico.svg (conferido byte a byte no CI)
```

**57 testes** com `node:test`, sem dependências: cada regra (incluindo os casos
que ela se recusa a tocar), diff unificado com hunks, plano da pasta ignorando
`node_modules`, aplicar com/sem confirmação e backups, CLI e a API HTTP inteira
(200/400/404/405) num servidor efêmero em localhost.

## Estrutura

```
ara406/
├── bin/ara406              lançador (sh → node --experimental-strip-types)
├── src/
│   ├── ponte.ts            regras, diff, plano, aplicar, demo, gráfico
│   ├── server.ts           web 127.0.0.1:4060 + API JSON
│   └── cli.ts              demo/plan/apply/serve/grafico/help
├── tests/ponte.test.ts     57 testes (node:test)
├── exemplos/               legado.js + ponte.config.json
├── demo.gif · print.png    assets 820×460
├── logo.svg · grafico.svg  logo e gráfico gerado
├── Makefile · package.json · CHANGELOG.md · LICENSE
└── .github/workflows/ci.yml
```

TypeScript com **tipos apagáveis** (sem `enum`, `namespace` ou propriedades de
parâmetro): o Node 24 executa os `.ts` direto, sem build e sem `node_modules`.

## Limitações (honestas)

- As regras são **textuais**, não um parser AST: um `var` ou `console.log`
  dentro de string/comentário pode ser transformado. É por isso que o diff
  vem antes — revise a travessia.
- `var` com vários declaradores e require dinâmico ficam intocados de propósito.
- A análise de reatribuição do `var` é por arquivo e por nome, sem escopo:
  um homônimo em outra função pode rebaixar um `const` para `let` (seguro,
  só menos bonito).
- A regra `custom` executa a sua regex como veio: regex patológica pode
  demorar; há teto de tamanho do padrão e dos arquivos.
- Não resolve imports nem cria o `logger.js` para você — ela aponta a margem,
  quem constrói o logger é o seu projeto.

## Licença

MIT © 2026 allyxzs — veja [LICENSE](LICENSE).
