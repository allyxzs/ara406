// CLI do ARA 406 Ponte. Padrão é dry-run: aplicar exige --apply.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REGRAS, aplicarPlano, demoTexto, gerarGraficoSvg, planejarPasta, resumoPlano, validarConfig,
} from "./ponte.ts";
import type { ConfigPonte, Plano, RegraId } from "./ponte.ts";
import { servir } from "./server.ts";

const RAIZ: string = join(dirname(fileURLToPath(import.meta.url)), "..");

export const AJUDA: string = `ARA 406 Ponte — codemods/migração de APIs, 100% local
Da margem velha à nova, sem molhar os pés.

Uso:
  ara406 demo                          exemplo embutido + diff (dry-run)
  ara406 plan <pasta> [regra]          mostra o diff unificado, não escreve nada
  ara406 apply <pasta> --apply         aplica de verdade, com backup
  ara406 serve                         web em http://127.0.0.1:4060
  ara406 grafico                       regenera grafico.svg
  ara406 help                          esta ajuda

Opções:
  --regra <id>        roda só uma regra (pode repetir)
  --config <arquivo>  JSON com {renomear, custom:{buscar,substituir}, loggerImport}
  --json              plan em JSON
  --apply             confirmação explícita para escrever (obrigatória no apply)
  --backup pasta|bak|nenhum   onde guardar o original (padrão: pasta .ara406-backup)

Regras:
${REGRAS.map((r) => `  ${r.id.padEnd(20)} ${r.nome}`).join("\n")}

Sem rede, sem dependências. O padrão é sempre dry-run.
`;

interface Args {
  comando: string;
  posicionais: string[];
  regras: string[];
  config?: string;
  json: boolean;
  apply: boolean;
  backup: "pasta" | "bak" | "nenhum";
}

export function analisarArgs(argv: string[]): Args {
  const args: Args = { comando: argv[0] ?? "help", posicionais: [], regras: [], json: false, apply: false, backup: "pasta" };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--apply") args.apply = true;
    else if (a === "--regra") args.regras.push(argv[++i] ?? "");
    else if (a.startsWith("--regra=")) args.regras.push(a.slice("--regra=".length));
    else if (a === "--config") args.config = argv[++i];
    else if (a.startsWith("--config=")) args.config = a.slice("--config=".length);
    else if (a === "--backup") args.backup = (argv[++i] ?? "pasta") as Args["backup"];
    else if (a.startsWith("--backup=")) args.backup = a.slice("--backup=".length) as Args["backup"];
    else if (a.startsWith("--")) throw new Error(`opção desconhecida: ${a}`);
    else args.posicionais.push(a);
  }
  if (!["pasta", "bak", "nenhum"].includes(args.backup)) throw new Error(`--backup inválido: ${args.backup} (pasta|bak|nenhum)`);
  return args;
}

function carregarConfig(caminho?: string): ConfigPonte {
  if (!caminho) return {};
  let bruto: string;
  try {
    bruto = readFileSync(caminho, "utf8");
  } catch {
    throw new Error(`config não encontrada: ${caminho}`);
  }
  try {
    return validarConfig(JSON.parse(bruto) as unknown);
  } catch (e) {
    throw new Error(`config inválida (${caminho}): ${(e as Error).message}`);
  }
}

function imprimirPlano(plano: Plano, json: boolean): void {
  if (json) {
    console.log(JSON.stringify({
      dryRun: true,
      arquivosAnalisados: plano.arquivosAnalisados,
      arquivosAlterados: plano.arquivosAlterados,
      arquivosIgnorados: plano.arquivosIgnorados,
      totalOcorrencias: plano.totalOcorrencias,
      ocorrenciasPorRegra: plano.ocorrenciasPorRegra,
      linhasAdicionadas: plano.linhasAdicionadas,
      linhasRemovidas: plano.linhasRemovidas,
      arquivos: plano.arquivos.map((a) => ({ caminho: a.caminho, alterado: a.alterado, ocorrencias: a.ocorrencias, diff: a.diff })),
    }, null, 2));
    return;
  }
  for (const arq of plano.arquivos) {
    if (arq.diff) process.stdout.write(arq.diff + "\n");
  }
  console.log(resumoPlano(plano));
}

export function main(argv: string[]): number {
  let args: Args;
  try {
    args = analisarArgs(argv);
  } catch (e) {
    console.error(`erro: ${(e as Error).message}\n\n${AJUDA}`);
    return 2;
  }
  try {
    switch (args.comando) {
      case "help":
      case "--help":
      case "-h":
        process.stdout.write(AJUDA);
        return 0;
      case "demo":
        process.stdout.write(demoTexto());
        return 0;
      case "grafico": {
        const destino = join(RAIZ, "grafico.svg");
        writeFileSync(destino, gerarGraficoSvg(), "utf8");
        console.log(`grafico.svg regenerado em ${destino}`);
        return 0;
      }
      case "serve":
        servir();
        return 0;
      case "plan": {
        const pasta = args.posicionais[0];
        if (!pasta) { console.error("erro: plan precisa de <pasta>\n\n" + AJUDA); return 2; }
        const regras = [...args.regras, ...(args.posicionais[1] ? [args.posicionais[1]] : [])];
        const plano = planejarPasta(pasta, {
          regras: regras.length ? (regras as RegraId[]) : undefined,
          config: carregarConfig(args.config),
        });
        imprimirPlano(plano, args.json);
        if (!args.json) console.log("dry-run: nada foi escrito. Para aplicar: ara406 apply <pasta> --apply");
        return 0;
      }
      case "apply": {
        const pasta = args.posicionais[0];
        if (!pasta) { console.error("erro: apply precisa de <pasta>\n\n" + AJUDA); return 2; }
        const regras = [...args.regras, ...(args.posicionais[1] ? [args.posicionais[1]] : [])];
        const plano = planejarPasta(pasta, {
          regras: regras.length ? (regras as RegraId[]) : undefined,
          config: carregarConfig(args.config),
        });
        imprimirPlano(plano, args.json);
        if (!args.apply) {
          console.error("recusado: apply sem --apply não escreve nada (dry-run acima). Repita com --apply para atravessar.");
          return 2;
        }
        const resultado = aplicarPlano(plano, { confirmado: true, backup: args.backup, raiz: pasta });
        console.log(`aplicados: ${resultado.aplicados.length} arquivo(s)`);
        for (const b of resultado.backups) console.log(`  backup: ${b}`);
        return 0;
      }
      default:
        console.error(`erro: comando desconhecido: ${args.comando}\n\n${AJUDA}`);
        return 2;
    }
  } catch (e) {
    console.error(`erro: ${(e as Error).message}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
