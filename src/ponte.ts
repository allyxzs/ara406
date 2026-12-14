// ARA 406 Ponte — codemods e migração de APIs, 100% local.
// TypeScript com tipos apagáveis (erasable): roda direto no Node 24
// com --experimental-strip-types, sem build e sem dependências.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

export type RegraId =
  | "require-para-import"
  | "var-para-const"
  | "console-para-logger"
  | "renomear-api"
  | "custom";

export interface RegraInfo {
  id: RegraId;
  nome: string;
  descricao: string;
  exemploAntes: string;
  exemploDepois: string;
}

export interface RegraCustom {
  nome?: string;
  buscar: string;
  substituir: string;
  flags?: string;
}

export interface ConfigPonte {
  renomear?: Record<string, string>;
  custom?: RegraCustom;
  loggerImport?: string;
}

export interface Opcoes {
  regras?: RegraId[];
  config?: ConfigPonte;
}

export interface ResultadoRegra {
  codigo: string;
  ocorrencias: number;
}

export interface ArquivoEntrada {
  caminho: string;
  codigo: string;
}

export interface ArquivoPlano {
  caminho: string;
  caminhoAbsoluto?: string;
  antes: string;
  depois: string;
  alterado: boolean;
  ocorrencias: Record<string, number>;
  diff: string;
}

export interface Plano {
  arquivos: ArquivoPlano[];
  arquivosAnalisados: number;
  arquivosAlterados: number;
  arquivosIgnorados: number;
  ocorrenciasPorRegra: Record<string, number>;
  totalOcorrencias: number;
  linhasAdicionadas: number;
  linhasRemovidas: number;
  regras: RegraId[];
}

export const REGRAS: RegraInfo[] = [
  {
    id: "require-para-import",
    nome: "require → import",
    descricao: "Converte const x = require('mod'), desestruturação, propriedade e require solto para import ESM.",
    exemploAntes: "const fs = require('node:fs');",
    exemploDepois: "import fs from 'node:fs';",
  },
  {
    id: "var-para-const",
    nome: "var → const/let",
    descricao: "var sem reatribuição vira const; var reatribuído (ou sem valor inicial, ou em for) vira let. Só declarações simples de um nome.",
    exemploAntes: "var total = 10;",
    exemploDepois: "const total = 10;",
  },
  {
    id: "console-para-logger",
    nome: "console → logger",
    descricao: "console.log/warn/error/debug viram logger.info/warn/error/debug e o import do logger é inserido se ainda não existir.",
    exemploAntes: "console.log('oi');",
    exemploDepois: "logger.info('oi');",
  },
  {
    id: "renomear-api",
    nome: "renomear API antiga → nova",
    descricao: "Renomeia identificadores inteiros segundo um mapa configurável (padrão embutido ou config.renomear).",
    exemploAntes: "buscarDadosV1(id);",
    exemploDepois: "buscarDados(id);",
  },
  {
    id: "custom",
    nome: "regra customizável (JSON)",
    descricao: "Buscar/substituir com regex vinda de JSON: {\"buscar\": \"...\", \"substituir\": \"$1...\"}. Só roda se a config trouxer a regra.",
    exemploAntes: "TODO_LEGADO: revisar",
    exemploDepois: "TODO: revisar",
  },
];

export const ORDEM_REGRAS: RegraId[] = REGRAS.map((r: RegraInfo): RegraId => r.id);

export const RENOMEAR_PADRAO: Record<string, string> = {
  buscarDadosV1: "buscarDados",
  criarClienteLegado: "criarCliente",
  enviarEmailAntigo: "enviarEmail",
  obterUsuarioAntigo: "obterUsuario",
};

export const EXTENSOES: string[] = [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"];
export const PASTAS_IGNORADAS: string[] = ["node_modules", ".git", "dist", ".ara406-backup", "coverage"];
export const LIMITE_BYTES: number = 512 * 1024;

export const EXEMPLO: ArquivoEntrada[] = [
  {
    caminho: "src/legado.js",
    codigo: [
      "const fs = require('node:fs');",
      "const { join } = require('node:path');",
      "var porta = 4060;",
      "var tentativas = 0;",
      "tentativas = tentativas + 1;",
      "var apelido;",
      "console.log('subindo na porta', porta);",
      "console.warn('tentativa', tentativas);",
      "const dados = buscarDadosV1(join('dados', 'clientes.json'));",
      "const cliente = criarClienteLegado(dados);",
      "enviarEmailAntigo(cliente.email, 'bem-vindo');",
      "console.error('falhou', apelido);",
      "",
    ].join("\n"),
  },
  {
    caminho: "src/util.js",
    codigo: [
      "require('./polyfill.js');",
      "var LIMITE = 100;",
      "for (var i = 0; i < LIMITE; i++) {",
      "  console.debug(i);",
      "}",
      "const usuario = obterUsuarioAntigo(42);",
      "console.log(usuario.nome);",
      "",
    ].join("\n"),
  },
];

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function ehRegraId(valor: string): boolean {
  return (ORDEM_REGRAS as string[]).includes(valor);
}

export function normalizarRegras(regras?: string[]): RegraId[] {
  if (!regras || regras.length === 0) return [...ORDEM_REGRAS];
  for (const r of regras) {
    if (!ehRegraId(r)) throw new Error(`regra desconhecida: ${r} (válidas: ${ORDEM_REGRAS.join(", ")})`);
  }
  // Ordem canônica sempre, independente da ordem pedida.
  return ORDEM_REGRAS.filter((r: RegraId): boolean => regras.includes(r));
}

export function validarConfig(config: unknown): ConfigPonte {
  if (config === undefined || config === null) return {};
  if (typeof config !== "object" || Array.isArray(config)) throw new Error("config deve ser um objeto JSON");
  const c = config as Record<string, unknown>;
  const saida: ConfigPonte = {};
  if (c.renomear !== undefined) {
    if (typeof c.renomear !== "object" || c.renomear === null || Array.isArray(c.renomear)) {
      throw new Error("config.renomear deve ser um objeto {antigo: novo}");
    }
    const mapa: Record<string, string> = {};
    for (const [de, para] of Object.entries(c.renomear as Record<string, unknown>)) {
      if (!/^[A-Za-z_$][\w$]*$/.test(de) || typeof para !== "string" || !/^[A-Za-z_$][\w$]*$/.test(para)) {
        throw new Error(`config.renomear inválido: ${de} -> ${String(para)} (use identificadores simples)`);
      }
      mapa[de] = para;
    }
    saida.renomear = mapa;
  }
  if (c.custom !== undefined) {
    if (typeof c.custom !== "object" || c.custom === null || Array.isArray(c.custom)) {
      throw new Error("config.custom deve ser {buscar, substituir, flags?}");
    }
    const cu = c.custom as Record<string, unknown>;
    if (typeof cu.buscar !== "string" || cu.buscar.length === 0) throw new Error("config.custom.buscar é obrigatório");
    if (cu.buscar.length > 500) throw new Error("config.custom.buscar longo demais (máx. 500 caracteres)");
    if (typeof cu.substituir !== "string") throw new Error("config.custom.substituir é obrigatório (pode ser \"\")");
    const flags: string = typeof cu.flags === "string" ? cu.flags : "";
    if (!/^[gimsuy]*$/.test(flags)) throw new Error(`config.custom.flags inválidas: ${flags}`);
    try {
      new RegExp(cu.buscar, flags.includes("g") ? flags : flags + "g");
    } catch (e) {
      throw new Error(`config.custom.buscar não é regex válida: ${(e as Error).message}`);
    }
    saida.custom = {
      nome: typeof cu.nome === "string" ? cu.nome : undefined,
      buscar: cu.buscar,
      substituir: cu.substituir,
      flags,
    };
  }
  if (c.loggerImport !== undefined) {
    if (typeof c.loggerImport !== "string" || c.loggerImport.length > 200 || /[\r\n]/.test(c.loggerImport)) {
      throw new Error("config.loggerImport deve ser uma linha de import curta");
    }
    saida.loggerImport = c.loggerImport;
  }
  return saida;
}

// ---------- regras individuais ----------

export function regraRequireParaImport(codigo: string): ResultadoRegra {
  let ocorrencias = 0;
  let saida = codigo;
  // const { a, b: c } = require('mod');
  saida = saida.replace(
    /^([ \t]*)(?:const|let|var)\s*\{([^}]+)\}\s*=\s*require\(\s*(['"])([^'"]+)\3\s*\)\s*;?[ \t]*$/gm,
    (_m: string, indent: string, nomes: string, q: string, mod: string): string => {
      ocorrencias++;
      const lista = nomes.split(",").map((n: string): string => {
        const partes = n.trim().split(":").map((p: string): string => p.trim());
        return partes.length === 2 ? `${partes[0]} as ${partes[1]}` : partes[0];
      }).filter((n: string): boolean => n.length > 0).join(", ");
      return `${indent}import { ${lista} } from ${q}${mod}${q};`;
    },
  );
  // const nome = require('mod').prop;
  saida = saida.replace(
    /^([ \t]*)(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*(['"])([^'"]+)\3\s*\)\.([A-Za-z_$][\w$]*)\s*;?[ \t]*$/gm,
    (_m: string, indent: string, nome: string, q: string, mod: string, prop: string): string => {
      ocorrencias++;
      return nome === prop
        ? `${indent}import { ${prop} } from ${q}${mod}${q};`
        : `${indent}import { ${prop} as ${nome} } from ${q}${mod}${q};`;
    },
  );
  // const nome = require('mod');
  saida = saida.replace(
    /^([ \t]*)(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*(['"])([^'"]+)\3\s*\)\s*;?[ \t]*$/gm,
    (_m: string, indent: string, nome: string, q: string, mod: string): string => {
      ocorrencias++;
      return `${indent}import ${nome} from ${q}${mod}${q};`;
    },
  );
  // require('mod');  (efeito colateral)
  saida = saida.replace(
    /^([ \t]*)require\(\s*(['"])([^'"]+)\2\s*\)\s*;?[ \t]*$/gm,
    (_m: string, indent: string, q: string, mod: string): string => {
      ocorrencias++;
      return `${indent}import ${q}${mod}${q};`;
    },
  );
  return { codigo: saida, ocorrencias };
}

export function regraVarParaConst(codigo: string): ResultadoRegra {
  let ocorrencias = 0;
  let saida = codigo.replace(/\bfor\s*\(\s*var\s+/g, (): string => {
    ocorrencias++;
    return "for (let ";
  });
  saida = saida.replace(
    /^([ \t]*)var\s+([A-Za-z_$][\w$]*)(\s*=[^,;\n]*)?(\s*;)?[ \t]*$/gm,
    (trecho: string, indent: string, nome: string, inicial: string | undefined, ponto: string | undefined): string => {
      if (!inicial) {
        ocorrencias++;
        return `${indent}let ${nome}${ponto ?? ";"}`;
      }
      // Reatribuições no arquivo inteiro (a declaração conta como uma).
      const re = new RegExp(`\\b${escaparRegex(nome)}\\s*(?:\\+\\+|--|[-+*/%]?=(?![=>]))`, "g");
      const atribuicoes = (codigo.match(re) ?? []).length;
      ocorrencias++;
      const palavra = atribuicoes > 1 ? "let" : "const";
      return `${indent}${palavra} ${nome}${inicial}${ponto ?? ";"}`;
    },
  );
  return { codigo: saida, ocorrencias };
}

const MAPA_CONSOLE: Record<string, string> = { log: "info", warn: "warn", error: "error", debug: "debug", info: "info" };

export function regraConsoleParaLogger(codigo: string, config?: ConfigPonte): ResultadoRegra {
  let ocorrencias = 0;
  const tinhaLogger = /\blogger\b/.test(codigo);
  let saida = codigo.replace(/\bconsole\.(log|warn|error|debug|info)\s*\(/g, (_m: string, metodo: string): string => {
    ocorrencias++;
    return `logger.${MAPA_CONSOLE[metodo]}(`;
  });
  if (ocorrencias > 0 && !tinhaLogger) {
    const linha = config?.loggerImport ?? 'import { logger } from "./logger.js";';
    const linhas = saida.split("\n");
    let posicao = linhas[0]?.startsWith("#!") ? 1 : 0;
    // Entra depois dos imports que já estão no topo, como um colega educado.
    while (posicao < linhas.length && /^import\s/.test(linhas[posicao])) posicao++;
    linhas.splice(posicao, 0, linha);
    saida = linhas.join("\n");
  }
  return { codigo: saida, ocorrencias };
}

export function regraRenomearApi(codigo: string, config?: ConfigPonte): ResultadoRegra {
  const mapa = config?.renomear ?? RENOMEAR_PADRAO;
  let ocorrencias = 0;
  let saida = codigo;
  for (const [de, para] of Object.entries(mapa)) {
    if (de === para) continue;
    saida = saida.replace(new RegExp(`\\b${escaparRegex(de)}\\b`, "g"), (): string => {
      ocorrencias++;
      return para;
    });
  }
  return { codigo: saida, ocorrencias };
}

export function regraCustom(codigo: string, config?: ConfigPonte): ResultadoRegra {
  if (!config?.custom) return { codigo, ocorrencias: 0 };
  const { buscar, substituir, flags } = config.custom;
  const f = (flags ?? "").includes("g") ? (flags ?? "") : (flags ?? "") + "g";
  const re = new RegExp(buscar, f);
  let ocorrencias = 0;
  const saida = codigo.replace(re, (...args: unknown[]): string => {
    ocorrencias++;
    // Reaplica a substituição com $1, $&, etc. via replace de um trecho só.
    const trecho = String(args[0]);
    return trecho.replace(new RegExp(buscar, (flags ?? "").replace(/g/g, "")), substituir);
  });
  return { codigo: saida, ocorrencias };
}

export function aplicarRegra(codigo: string, regra: RegraId, config?: ConfigPonte): ResultadoRegra {
  switch (regra) {
    case "require-para-import": return regraRequireParaImport(codigo);
    case "var-para-const": return regraVarParaConst(codigo);
    case "console-para-logger": return regraConsoleParaLogger(codigo, config);
    case "renomear-api": return regraRenomearApi(codigo, config);
    case "custom": return regraCustom(codigo, config);
  }
}

export function transformar(codigo: string, opcoes?: Opcoes): { codigo: string; ocorrencias: Record<string, number> } {
  const regras = normalizarRegras(opcoes?.regras);
  const config = validarConfig(opcoes?.config ?? {});
  const ocorrencias: Record<string, number> = {};
  let atual = codigo;
  for (const regra of regras) {
    const r = aplicarRegra(atual, regra, config);
    atual = r.codigo;
    ocorrencias[regra] = r.ocorrencias;
  }
  return { codigo: atual, ocorrencias };
}

// ---------- diff unificado ----------

interface LinhaDiff { tipo: " " | "-" | "+"; texto: string }

function linhasDiff(antes: string[], depois: string[]): LinhaDiff[] {
  const n = antes.length;
  const m = depois.length;
  if (n * m > 4_000_000) {
    // Arquivo enorme: diff grosseiro (tudo sai, tudo entra) em vez de travar.
    return [
      ...antes.map((t: string): LinhaDiff => ({ tipo: "-", texto: t })),
      ...depois.map((t: string): LinhaDiff => ({ tipo: "+", texto: t })),
    ];
  }
  const dp: number[][] = Array.from({ length: n + 1 }, (): number[] => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = antes[i] === depois[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const saida: LinhaDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (antes[i] === depois[j]) { saida.push({ tipo: " ", texto: antes[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { saida.push({ tipo: "-", texto: antes[i] }); i++; }
    else { saida.push({ tipo: "+", texto: depois[j] }); j++; }
  }
  while (i < n) { saida.push({ tipo: "-", texto: antes[i] }); i++; }
  while (j < m) { saida.push({ tipo: "+", texto: depois[j] }); j++; }
  return saida;
}

export function diffUnificado(antes: string, depois: string, caminho: string, contexto: number = 3): string {
  if (antes === depois) return "";
  const a = antes.split("\n");
  const b = depois.split("\n");
  const linhas = linhasDiff(a, b);
  // Índices (base 1) de cada linha nos dois lados.
  const posA: number[] = [];
  const posB: number[] = [];
  let pa = 1;
  let pb = 1;
  for (const l of linhas) {
    posA.push(pa);
    posB.push(pb);
    if (l.tipo !== "+") pa++;
    if (l.tipo !== "-") pb++;
  }
  const mudancas: number[] = [];
  linhas.forEach((l: LinhaDiff, idx: number): void => { if (l.tipo !== " ") mudancas.push(idx); });
  const trechos: Array<[number, number]> = [];
  for (const idx of mudancas) {
    const ini = Math.max(0, idx - contexto);
    const fim = Math.min(linhas.length - 1, idx + contexto);
    const ultimo = trechos[trechos.length - 1];
    if (ultimo && ini <= ultimo[1] + 1) ultimo[1] = Math.max(ultimo[1], fim);
    else trechos.push([ini, fim]);
  }
  const partes: string[] = [`--- a/${caminho}`, `+++ b/${caminho}`];
  for (const [ini, fim] of trechos) {
    let contaA = 0;
    let contaB = 0;
    for (let k = ini; k <= fim; k++) {
      if (linhas[k].tipo !== "+") contaA++;
      if (linhas[k].tipo !== "-") contaB++;
    }
    partes.push(`@@ -${posA[ini]},${contaA} +${posB[ini]},${contaB} @@`);
    for (let k = ini; k <= fim; k++) partes.push(linhas[k].tipo + linhas[k].texto);
  }
  return partes.join("\n") + "\n";
}

// ---------- plano / aplicar ----------

export function planejarArquivos(arquivos: ArquivoEntrada[], opcoes?: Opcoes, ignorados: number = 0): Plano {
  const regras = normalizarRegras(opcoes?.regras);
  const config = validarConfig(opcoes?.config ?? {});
  const ocorrenciasPorRegra: Record<string, number> = {};
  for (const r of regras) ocorrenciasPorRegra[r] = 0;
  let linhasAdicionadas = 0;
  let linhasRemovidas = 0;
  const planos: ArquivoPlano[] = arquivos.map((arq: ArquivoEntrada): ArquivoPlano => {
    const t = transformar(arq.codigo, { regras, config });
    for (const r of regras) ocorrenciasPorRegra[r] += t.ocorrencias[r] ?? 0;
    const diff = diffUnificado(arq.codigo, t.codigo, arq.caminho);
    for (const linha of diff.split("\n")) {
      if (linha.startsWith("+") && !linha.startsWith("+++")) linhasAdicionadas++;
      if (linha.startsWith("-") && !linha.startsWith("---")) linhasRemovidas++;
    }
    return {
      caminho: arq.caminho,
      antes: arq.codigo,
      depois: t.codigo,
      alterado: arq.codigo !== t.codigo,
      ocorrencias: t.ocorrencias,
      diff,
    };
  });
  const totalOcorrencias = Object.values(ocorrenciasPorRegra).reduce((s: number, v: number): number => s + v, 0);
  return {
    arquivos: planos,
    arquivosAnalisados: planos.length,
    arquivosAlterados: planos.filter((p: ArquivoPlano): boolean => p.alterado).length,
    arquivosIgnorados: ignorados,
    ocorrenciasPorRegra,
    totalOcorrencias,
    linhasAdicionadas,
    linhasRemovidas,
    regras,
  };
}

export function listarArquivos(pasta: string): { arquivos: ArquivoEntrada[]; absolutos: Map<string, string>; ignorados: number } {
  const raiz = resolve(pasta);
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) throw new Error(`pasta não encontrada: ${pasta}`);
  const arquivos: ArquivoEntrada[] = [];
  const absolutos = new Map<string, string>();
  let ignorados = 0;
  const andar = (dir: string): void => {
    const entradas = readdirSync(dir, { withFileTypes: true }).sort((x, y): number => x.name.localeCompare(y.name));
    for (const entrada of entradas) {
      const caminho = join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (PASTAS_IGNORADAS.includes(entrada.name) || entrada.name.startsWith(".")) { ignorados++; continue; }
        andar(caminho);
      } else if (entrada.isFile()) {
        if (!EXTENSOES.includes(extname(entrada.name).toLowerCase())) { ignorados++; continue; }
        if (statSync(caminho).size > LIMITE_BYTES) { ignorados++; continue; }
        const rel = relative(raiz, caminho);
        arquivos.push({ caminho: rel, codigo: readFileSync(caminho, "utf8") });
        absolutos.set(rel, caminho);
      }
    }
  };
  andar(raiz);
  return { arquivos, absolutos, ignorados };
}

export function planejarPasta(pasta: string, opcoes?: Opcoes): Plano {
  const { arquivos, absolutos, ignorados } = listarArquivos(pasta);
  const plano = planejarArquivos(arquivos, opcoes, ignorados);
  for (const arq of plano.arquivos) arq.caminhoAbsoluto = absolutos.get(arq.caminho);
  return plano;
}

export interface OpcoesAplicar {
  confirmado: boolean;
  backup?: "pasta" | "bak" | "nenhum";
  pastaBackup?: string;
  raiz?: string;
}

export function aplicarPlano(plano: Plano, opcoes: OpcoesAplicar): { aplicados: string[]; backups: string[] } {
  if (!opcoes.confirmado) {
    throw new Error("aplicar exige confirmação explícita (--apply na CLI, confirmacao: \"APLICAR\" na API). Nada foi escrito.");
  }
  const modo = opcoes.backup ?? "pasta";
  const aplicados: string[] = [];
  const backups: string[] = [];
  for (const arq of plano.arquivos) {
    if (!arq.alterado) continue;
    const destino = arq.caminhoAbsoluto ?? (opcoes.raiz ? join(resolve(opcoes.raiz), arq.caminho) : undefined);
    if (!destino) throw new Error(`sem caminho absoluto para ${arq.caminho}; planeje a partir de uma pasta`);
    if (modo === "bak") {
      writeFileSync(destino + ".bak", arq.antes, "utf8");
      backups.push(destino + ".bak");
    } else if (modo === "pasta") {
      const base = opcoes.pastaBackup
        ? resolve(opcoes.pastaBackup)
        : join(opcoes.raiz ? resolve(opcoes.raiz) : dirname(destino), ".ara406-backup");
      const copia = join(base, arq.caminho);
      mkdirSync(dirname(copia), { recursive: true });
      writeFileSync(copia, arq.antes, "utf8");
      backups.push(copia);
    }
    writeFileSync(destino, arq.depois, "utf8");
    aplicados.push(destino);
  }
  return { aplicados, backups };
}

export function resumoPlano(plano: Plano): string {
  const linhas: string[] = [
    `arquivos analisados: ${plano.arquivosAnalisados} | alterados: ${plano.arquivosAlterados} | ignorados: ${plano.arquivosIgnorados}`,
    `ocorrências: ${plano.totalOcorrencias} | linhas +${plano.linhasAdicionadas} -${plano.linhasRemovidas}`,
  ];
  for (const regra of plano.regras) {
    linhas.push(`  ${regra}: ${plano.ocorrenciasPorRegra[regra] ?? 0}`);
  }
  return linhas.join("\n");
}

export function demoTexto(): string {
  const plano = planejarArquivos(EXEMPLO);
  const partes: string[] = [
    "ARA 406 Ponte — demo (dry-run, nada é escrito)",
    "Da margem velha à nova, sem molhar os pés.",
    "",
  ];
  for (const arq of plano.arquivos) {
    partes.push(arq.diff.trimEnd(), "");
  }
  partes.push(resumoPlano(plano));
  partes.push("Para aplicar de verdade: ara406 apply <pasta> --apply (com backup).");
  return partes.join("\n") + "\n";
}

// ---------- gráfico ----------

function escaparXml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function gerarGraficoSvg(): string {
  const plano = planejarArquivos(EXEMPLO);
  const dados = REGRAS.map((r: RegraInfo): { rotulo: string; valor: number } => ({
    rotulo: r.nome,
    valor: plano.ocorrenciasPorRegra[r.id] ?? 0,
  }));
  const maximo = Math.max(1, ...dados.map((d): number => d.valor));
  // Prancha heliográfica: cópia azul, grade fina, barras hachuradas como
  // peças cotadas e carimbo de folha no canto — mesma identidade da web.
  const grade: string[] = [];
  for (let x = 41; x < 820; x += 41) {
    grade.push(`<line x1="${x}" y1="0" x2="${x}" y2="460" stroke="rgba(255,255,255,0.07)"/>`);
  }
  for (let y = 41; y < 460; y += 41) {
    grade.push(`<line x1="0" y1="${y}" x2="820" y2="${y}" stroke="rgba(255,255,255,0.07)"/>`);
  }
  const barras = dados.map((d, i: number): string => {
    const y = 116 + i * 52;
    const largura = Math.round((d.valor / maximo) * 360);
    return [
      `<text x="48" y="${y + 17}" font-family="monospace" font-size="14" fill="#ffffff">ESP-0${i + 1} ${escaparXml(d.rotulo)}</text>`,
      `<line x1="330" y1="${y - 8}" x2="330" y2="${y + 32}" stroke="rgba(255,255,255,0.45)" stroke-dasharray="3 3"/>`,
      `<rect x="330" y="${y}" width="${Math.max(largura, 2)}" height="24" fill="url(#hachura)" stroke="#ffffff" stroke-width="1.6"/>`,
      `<text x="${342 + largura}" y="${y + 18}" font-family="monospace" font-size="16" fill="#ffd166">${d.valor}</text>`,
    ].join("\n");
  }).join("\n");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="460" viewBox="0 0 820 460">`,
    `<defs>`,
    `<pattern id="hachura" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">` +
      `<rect width="8" height="8" fill="rgba(255,255,255,0.10)"/>` +
      `<line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255,255,255,0.75)" stroke-width="1.6"/></pattern>`,
    `<marker id="seta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0 0L10 5L0 10z" fill="#ffd166"/></marker>`,
    `</defs>`,
    `<rect width="820" height="460" fill="#0d3a63"/>`,
    ...grade,
    `<rect x="14" y="14" width="792" height="432" fill="none" stroke="#ffffff" stroke-width="2"/>`,
    `<rect x="21" y="21" width="778" height="418" fill="none" stroke="rgba(255,255,255,0.4)"/>`,
    `<text x="48" y="58" font-family="monospace" font-size="21" letter-spacing="2" fill="#ffffff">ARA 406 PONTE — OCORRÊNCIAS POR REGRA</text>`,
    `<text x="48" y="82" font-family="monospace" font-size="12.5" letter-spacing="2" fill="#cfe6ff">EXEMPLO EMBUTIDO · QUADRO DE ESPECIFICAÇÕES · DRY-RUN</text>`,
    barras,
    // cota sob as barras: do zero ao máximo, com setas nas pontas
    `<line x1="330" y1="392" x2="${330 + 360}" y2="392" stroke="#ffd166" stroke-width="1.5" marker-start="url(#seta)" marker-end="url(#seta)"/>`,
    `<text x="510" y="386" text-anchor="middle" font-family="monospace" font-size="12" letter-spacing="2" fill="#ffd166" style="paint-order:stroke" stroke="#0d3a63" stroke-width="5">0 — ${maximo} OCORRÊNCIAS</text>`,
    `<text x="48" y="428" font-family="monospace" font-size="12.5" fill="#cfe6ff">${plano.arquivosAnalisados} arquivos · ${plano.arquivosAlterados} alterados · ${plano.totalOcorrencias} ocorrências · +${plano.linhasAdicionadas} -${plano.linhasRemovidas} linhas (dry-run)</text>`,
    // carimbo da folha
    `<g font-family="monospace" font-size="11.5" letter-spacing="1.5">`,
    `<rect x="618" y="404" width="158" height="34" fill="none" stroke="#ffffff" stroke-width="1.6"/>`,
    `<line x1="618" y1="421" x2="776" y2="421" stroke="rgba(255,255,255,0.6)"/>`,
    `<text x="628" y="417" fill="#ffffff">FOLHA 406-G</text>`,
    `<text x="628" y="434" fill="#cfe6ff">ESCALA 1:406 · REV. B</text>`,
    `</g>`,
    `</svg>`,
    ``,
  ].join("\n");
}
