// Testes do ARA 406 Ponte — node:test, sem dependências.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EXEMPLO, REGRAS, aplicarPlano, demoTexto, diffUnificado, gerarGraficoSvg,
  normalizarRegras, planejarArquivos, planejarPasta, transformar, validarConfig,
} from "../src/ponte.ts";
import { criarServidor } from "../src/server.ts";
import { analisarArgs, main } from "../src/cli.ts";
import type { AddressInfo } from "node:net";

function codigo(texto: string, regras?: string[], config?: object): string {
  return transformar(texto, { regras: regras as never, config: config as never }).codigo;
}

// --- require → import ---
test("require simples vira import default", () => {
  assert.equal(codigo("const fs = require('node:fs');\n", ["require-para-import"]), "import fs from 'node:fs';\n");
});
test("require com aspas duplas preserva aspas", () => {
  assert.equal(codigo('const path = require("node:path");\n', ["require-para-import"]), 'import path from "node:path";\n');
});
test("require desestruturado vira import nomeado", () => {
  assert.equal(codigo("const { join, resolve } = require('node:path');\n", ["require-para-import"]),
    "import { join, resolve } from 'node:path';\n");
});
test("desestruturação com apelido vira as", () => {
  assert.equal(codigo("const { join: juntar } = require('node:path');\n", ["require-para-import"]),
    "import { join as juntar } from 'node:path';\n");
});
test("require com propriedade vira import nomeado", () => {
  assert.equal(codigo("const readFileSync = require('node:fs').readFileSync;\n", ["require-para-import"]),
    "import { readFileSync } from 'node:fs';\n");
});
test("require com propriedade e apelido", () => {
  assert.equal(codigo("const ler = require('node:fs').readFileSync;\n", ["require-para-import"]),
    "import { readFileSync as ler } from 'node:fs';\n");
});
test("require solto vira import de efeito colateral", () => {
  assert.equal(codigo("require('./polyfill.js');\n", ["require-para-import"]), "import './polyfill.js';\n");
});
test("require dinâmico no meio da expressão não é tocado", () => {
  const antes = "const x = cond ? require('a') : null;\n";
  assert.equal(codigo(antes, ["require-para-import"]), antes);
});
test("indentação do require é preservada", () => {
  assert.equal(codigo("  const fs = require('node:fs');\n", ["require-para-import"]), "  import fs from 'node:fs';\n");
});

// --- var → const/let ---
test("var sem reatribuição vira const", () => {
  assert.equal(codigo("var total = 10;\nconsole.log(total);\n", ["var-para-const"]), "const total = 10;\nconsole.log(total);\n");
});
test("var reatribuído vira let", () => {
  assert.equal(codigo("var n = 0;\nn = n + 1;\n", ["var-para-const"]), "let n = 0;\nn = n + 1;\n");
});
test("var com += vira let", () => {
  assert.equal(codigo("var n = 0;\nn += 2;\n", ["var-para-const"]), "let n = 0;\nn += 2;\n");
});
test("var com ++ vira let", () => {
  assert.equal(codigo("var n = 0;\nn++;\n", ["var-para-const"]), "let n = 0;\nn++;\n");
});
test("var sem valor inicial vira let", () => {
  assert.equal(codigo("var apelido;\n", ["var-para-const"]), "let apelido;\n");
});
test("var em for vira let", () => {
  assert.equal(codigo("for (var i = 0; i < 3; i++) {}\n", ["var-para-const"]), "for (let i = 0; i < 3; i++) {}\n");
});
test("comparação == não conta como reatribuição", () => {
  assert.equal(codigo("var ok = true;\nif (ok == true) {}\n", ["var-para-const"]), "const ok = true;\nif (ok == true) {}\n");
});
test("var com vários declaradores não é tocado (segurança)", () => {
  const antes = "var a = 1, b = 2;\n";
  assert.equal(codigo(antes, ["var-para-const"]), antes);
});
test("let e const existentes não mudam", () => {
  const antes = "let a = 1;\nconst b = 2;\n";
  assert.equal(codigo(antes, ["var-para-const"]), antes);
});

// --- console → logger ---
test("console.log vira logger.info com import inserido", () => {
  assert.equal(codigo("console.log('oi');\n", ["console-para-logger"]),
    "import { logger } from \"./logger.js\";\nlogger.info('oi');\n");
});
test("console.warn/error/debug mapeiam direto", () => {
  const saida = codigo("console.warn(1);\nconsole.error(2);\nconsole.debug(3);\n", ["console-para-logger"]);
  assert.match(saida, /logger\.warn\(1\)/);
  assert.match(saida, /logger\.error\(2\)/);
  assert.match(saida, /logger\.debug\(3\)/);
});
test("logger já existente não ganha import duplicado", () => {
  const antes = "import { logger } from './log.js';\nconsole.log('oi');\n";
  assert.equal(codigo(antes, ["console-para-logger"]), "import { logger } from './log.js';\nlogger.info('oi');\n");
});
test("loggerImport configurável é usado", () => {
  const saida = codigo("console.log(1);\n", ["console-para-logger"], { loggerImport: "import logger from './meu-logger.js';" });
  assert.ok(saida.startsWith("import logger from './meu-logger.js';\n"));
});
test("sem console, nada muda nem importa", () => {
  assert.equal(codigo("const a = 1;\n", ["console-para-logger"]), "const a = 1;\n");
});
test("shebang fica na primeira linha", () => {
  const saida = codigo("#!/usr/bin/env node\nconsole.log(1);\n", ["console-para-logger"]);
  assert.ok(saida.startsWith("#!/usr/bin/env node\nimport { logger }"));
});

// --- renomear API ---
test("renomeia APIs do mapa padrão", () => {
  assert.equal(codigo("buscarDadosV1(1); criarClienteLegado(2);\n", ["renomear-api"]),
    "buscarDados(1); criarCliente(2);\n");
});
test("renomear só pega identificador inteiro", () => {
  assert.equal(codigo("buscarDadosV1Extra(1);\n", ["renomear-api"]), "buscarDadosV1Extra(1);\n");
});
test("mapa customizado substitui o padrão", () => {
  const saida = codigo("velho(1); buscarDadosV1(2);\n", ["renomear-api"], { renomear: { velho: "novo" } });
  assert.equal(saida, "novo(1); buscarDadosV1(2);\n");
});
test("renomear para o mesmo nome é ignorado", () => {
  assert.equal(codigo("foo(1);\n", ["renomear-api"], { renomear: { foo: "foo" } }), "foo(1);\n");
});

// --- regra custom ---
test("custom buscar/substituir simples", () => {
  assert.equal(codigo("// TODO_LEGADO revisar\n", ["custom"], { custom: { buscar: "TODO_LEGADO", substituir: "TODO" } }),
    "// TODO revisar\n");
});
test("custom com grupo de captura $1", () => {
  assert.equal(codigo("versao(1); versao(2);\n", ["custom"], { custom: { buscar: "versao\\((\\d+)\\)", substituir: "versaoAtual($1)" } }),
    "versaoAtual(1); versaoAtual(2);\n");
});
test("custom sem config não faz nada", () => {
  assert.equal(codigo("TODO_LEGADO\n", ["custom"]), "TODO_LEGADO\n");
});
test("custom com flag i", () => {
  assert.equal(codigo("Legado legado\n", ["custom"], { custom: { buscar: "legado", substituir: "novo", flags: "i" } }),
    "novo novo\n");
});
test("regex inválida é rejeitada na validação", () => {
  assert.throws(() => validarConfig({ custom: { buscar: "(", substituir: "x" } }), /regex válida/);
});
test("flags inválidas são rejeitadas", () => {
  assert.throws(() => validarConfig({ custom: { buscar: "a", substituir: "b", flags: "z" } }), /flags inválidas/);
});
test("renomear com identificador inválido é rejeitado", () => {
  assert.throws(() => validarConfig({ renomear: { "a-b": "c" } }), /inválido/);
});
test("config que não é objeto é rejeitada", () => {
  assert.throws(() => validarConfig("oi"), /objeto JSON/);
});

// --- pipeline / plano / diff ---
test("pipeline completo na ordem canônica", () => {
  const saida = codigo("var fs = require('node:fs');\nconsole.log(buscarDadosV1());\n");
  assert.match(saida, /import fs from 'node:fs';/);
  assert.match(saida, /logger\.info\(buscarDados\(\)\)/);
});
test("regra desconhecida lança erro", () => {
  assert.throws(() => normalizarRegras(["inventada"]), /regra desconhecida/);
});
test("normalizarRegras impõe ordem canônica", () => {
  assert.deepEqual(normalizarRegras(["custom", "var-para-const"]), ["var-para-const", "custom"]);
});
test("diff vazio quando nada muda", () => {
  assert.equal(diffUnificado("a\n", "a\n", "x.js"), "");
});
test("diff unificado tem cabeçalhos e hunk", () => {
  const d = diffUnificado("um\ndois\ntres", "um\nDOIS\ntres", "x.js");
  assert.match(d, /^--- a\/x\.js\n\+\+\+ b\/x\.js\n@@ -1,3 \+1,3 @@/);
  assert.match(d, /-dois\n\+DOIS/);
});
test("diff respeita contexto e separa hunks distantes", () => {
  const antes = Array.from({ length: 20 }, (_v, i) => `linha${i}`).join("\n") + "\n";
  const depois = antes.replace("linha1", "UM").replace("linha18", "DEZOITO");
  const d = diffUnificado(antes, depois, "x.js");
  assert.equal((d.match(/^@@/gm) ?? []).length, 2);
});
test("plano do exemplo: números reais", () => {
  const plano = planejarArquivos(EXEMPLO);
  assert.equal(plano.arquivosAnalisados, 2);
  assert.equal(plano.arquivosAlterados, 2);
  assert.equal(plano.ocorrenciasPorRegra["require-para-import"], 3);
  assert.equal(plano.ocorrenciasPorRegra["var-para-const"], 5);
  assert.equal(plano.ocorrenciasPorRegra["console-para-logger"], 5);
  assert.equal(plano.ocorrenciasPorRegra["renomear-api"], 4);
  assert.equal(plano.totalOcorrencias, 17);
  assert.ok(plano.linhasAdicionadas > 0 && plano.linhasRemovidas > 0);
});
test("demo é determinística e mostra diff", () => {
  assert.equal(demoTexto(), demoTexto());
  assert.match(demoTexto(), /--- a\/src\/legado\.js/);
  assert.match(demoTexto(), /dry-run/);
});
test("grafico.svg é determinístico e cita os totais", () => {
  const svg = gerarGraficoSvg();
  assert.equal(svg, gerarGraficoSvg());
  assert.match(svg, /<svg[^>]+width="820" height="460"/);
  assert.match(svg, /17 ocorrências/);
});
test("há 5 regras documentadas", () => {
  assert.equal(REGRAS.length, 5);
  for (const r of REGRAS) assert.ok(r.descricao.length > 20);
});

// --- pasta / aplicar ---
function pastaTemporaria(): string {
  const dir = mkdtempSync(join(tmpdir(), "ara406-"));
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules", "pacote"), { recursive: true });
  writeFileSync(join(dir, "src", "a.js"), "var x = 1;\nconsole.log(x);\n");
  writeFileSync(join(dir, "src", "b.txt"), "var y = 2;\n");
  writeFileSync(join(dir, "node_modules", "pacote", "c.js"), "var z = 3;\n");
  return dir;
}

test("planejarPasta ignora node_modules e extensões fora da lista", () => {
  const dir = pastaTemporaria();
  try {
    const plano = planejarPasta(dir);
    assert.equal(plano.arquivosAnalisados, 1);
    assert.ok(plano.arquivosIgnorados >= 2);
    assert.equal(plano.arquivos[0].caminho, join("src", "a.js"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("planejarPasta em pasta inexistente lança erro", () => {
  assert.throws(() => planejarPasta(join(tmpdir(), "ara406-nao-existe-xyz")), /pasta não encontrada/);
});
test("aplicar sem confirmação recusa e não escreve", () => {
  const dir = pastaTemporaria();
  try {
    const plano = planejarPasta(dir);
    assert.throws(() => aplicarPlano(plano, { confirmado: false, raiz: dir }), /confirmação explícita/);
    assert.equal(readFileSync(join(dir, "src", "a.js"), "utf8"), "var x = 1;\nconsole.log(x);\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("aplicar confirmado escreve e guarda backup em pasta", () => {
  const dir = pastaTemporaria();
  try {
    const plano = planejarPasta(dir);
    const r = aplicarPlano(plano, { confirmado: true, raiz: dir });
    assert.equal(r.aplicados.length, 1);
    assert.match(readFileSync(join(dir, "src", "a.js"), "utf8"), /const x = 1;/);
    assert.equal(readFileSync(join(dir, ".ara406-backup", "src", "a.js"), "utf8"), "var x = 1;\nconsole.log(x);\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("aplicar com backup .bak", () => {
  const dir = pastaTemporaria();
  try {
    const plano = planejarPasta(dir);
    aplicarPlano(plano, { confirmado: true, raiz: dir, backup: "bak" });
    assert.ok(existsSync(join(dir, "src", "a.js.bak")));
    assert.equal(readFileSync(join(dir, "src", "a.js.bak"), "utf8"), "var x = 1;\nconsole.log(x);\n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("segunda travessia não encontra mais nada (idempotente no exemplo)", () => {
  const plano = planejarArquivos(EXEMPLO);
  const deNovo = planejarArquivos(plano.arquivos.map((a) => ({ caminho: a.caminho, codigo: a.depois })));
  assert.equal(deNovo.totalOcorrencias, 0);
  assert.equal(deNovo.arquivosAlterados, 0);
});

// --- CLI ---
test("analisarArgs entende plan com regra posicional via main", () => {
  const args = analisarArgs(["plan", "pasta", "--regra", "var-para-const", "--json"]);
  assert.equal(args.comando, "plan");
  assert.deepEqual(args.posicionais, ["pasta"]);
  assert.deepEqual(args.regras, ["var-para-const"]);
  assert.equal(args.json, true);
});
test("analisarArgs rejeita opção desconhecida e backup inválido", () => {
  assert.throws(() => analisarArgs(["plan", "x", "--voar"]), /opção desconhecida/);
  assert.throws(() => analisarArgs(["apply", "x", "--backup", "nuvem"]), /--backup inválido/);
});
test("main help e demo retornam 0; comando inventado retorna 2", () => {
  assert.equal(main(["help"]), 0);
  assert.equal(main(["demo"]), 0);
  assert.equal(main(["atravessar-oceano"]), 2);
});
test("main apply sem --apply retorna 2 e não escreve", () => {
  const dir = pastaTemporaria();
  try {
    assert.equal(main(["apply", dir]), 2);
    assert.equal(readFileSync(join(dir, "src", "a.js"), "utf8"), "var x = 1;\nconsole.log(x);\n");
    assert.equal(main(["apply", dir, "--apply"]), 0);
    assert.match(readFileSync(join(dir, "src", "a.js"), "utf8"), /const x = 1;/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- API HTTP ---
test("API: saúde, regras, exemplo, plan, apply, 400/404/405", async () => {
  const servidor = criarServidor();
  await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  const porta = (servidor.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${porta}`;
  try {
    const saude = await fetch(`${base}/api/saude`);
    assert.equal(saude.status, 200);
    assert.equal((await saude.json()).ok, true);

    const regras = await fetch(`${base}/api/regras`);
    assert.equal((await regras.json()).regras.length, 5);

    const exemplo = await fetch(`${base}/api/exemplo`);
    assert.equal((await exemplo.json()).plano.totalOcorrencias, 17);

    const pagina = await fetch(`${base}/`);
    assert.equal(pagina.status, 200);
    assert.match(await pagina.text(), /ARA <span class="num">406<\/span> Ponte/);

    const plan = await fetch(`${base}/api/plan`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ codigo: "var x = 1;\nconsole.log(x);\n" }),
    });
    assert.equal(plan.status, 200);
    const corpoPlan = await plan.json();
    assert.equal(corpoPlan.dryRun, true);
    assert.match(corpoPlan.plano.arquivos[0].diff, /\+const x = 1;/);

    const applySemConfirmacao = await fetch(`${base}/api/apply`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ codigo: "var x = 1;\n" }),
    });
    assert.equal(applySemConfirmacao.status, 400);

    const apply = await fetch(`${base}/api/apply`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ codigo: "var x = 1;\n", confirmacao: "APLICAR" }),
    });
    assert.equal(apply.status, 200);
    assert.equal((await apply.json()).plano.arquivos[0].depois, "const x = 1;\n");

    const jsonRuim = await fetch(`${base}/api/plan`, { method: "POST", body: "{nao-json" });
    assert.equal(jsonRuim.status, 400);

    const semEntrada = await fetch(`${base}/api/plan`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    assert.equal(semEntrada.status, 400);

    const naoExiste = await fetch(`${base}/api/ponte-levadica`);
    assert.equal(naoExiste.status, 404);

    const metodoErrado = await fetch(`${base}/api/plan`);
    assert.equal(metodoErrado.status, 405);

    const grafico = await fetch(`${base}/grafico.svg`);
    assert.equal(grafico.status, 200);
    assert.match(await grafico.text(), /<svg/);
  } finally {
    servidor.close();
  }
});
