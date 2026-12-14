// Servidor local do ARA 406 Ponte — só 127.0.0.1:4060, sem rede externa.
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import {
  EXEMPLO, REGRAS, aplicarPlano, gerarGraficoSvg, planejarArquivos, planejarPasta, validarConfig,
} from "./ponte.ts";
import type { ArquivoEntrada, ConfigPonte, Plano, RegraId } from "./ponte.ts";

export const PORTA: number = 4060;
export const HOST: string = "127.0.0.1";

function json(res: ServerResponse, status: number, corpo: unknown): void {
  const texto = JSON.stringify(corpo, null, 2);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(texto + "\n");
}

function lerCorpo(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject): void => {
    const partes: Buffer[] = [];
    let total = 0;
    req.on("data", (pedaco: Buffer): void => {
      total += pedaco.length;
      if (total > 2 * 1024 * 1024) { reject(new Error("corpo grande demais (máx. 2 MiB)")); req.destroy(); return; }
      partes.push(pedaco);
    });
    req.on("end", (): void => resolve(Buffer.concat(partes).toString("utf8")));
    req.on("error", reject);
  });
}

interface PedidoPlano {
  codigo?: string;
  caminho?: string;
  arquivos?: ArquivoEntrada[];
  pasta?: string;
  regra?: string;
  regras?: string[];
  config?: ConfigPonte;
  confirmacao?: string;
  backup?: string;
}

function planoPublico(plano: Plano): unknown {
  return {
    arquivosAnalisados: plano.arquivosAnalisados,
    arquivosAlterados: plano.arquivosAlterados,
    arquivosIgnorados: plano.arquivosIgnorados,
    totalOcorrencias: plano.totalOcorrencias,
    ocorrenciasPorRegra: plano.ocorrenciasPorRegra,
    linhasAdicionadas: plano.linhasAdicionadas,
    linhasRemovidas: plano.linhasRemovidas,
    regras: plano.regras,
    arquivos: plano.arquivos.map((a) => ({
      caminho: a.caminho,
      alterado: a.alterado,
      ocorrencias: a.ocorrencias,
      diff: a.diff,
      depois: a.depois,
    })),
  };
}

function montarPlano(pedido: PedidoPlano): Plano {
  const regras: string[] | undefined = pedido.regras ?? (pedido.regra ? [pedido.regra] : undefined);
  const config = validarConfig(pedido.config ?? {});
  if (typeof pedido.pasta === "string" && pedido.pasta.length > 0) {
    return planejarPasta(pedido.pasta, { regras: regras as RegraId[] | undefined, config });
  }
  if (Array.isArray(pedido.arquivos) && pedido.arquivos.length > 0) {
    for (const a of pedido.arquivos) {
      if (typeof a?.caminho !== "string" || typeof a?.codigo !== "string") {
        throw new Error("arquivos[] precisa de {caminho, codigo} em texto");
      }
    }
    return planejarArquivos(pedido.arquivos, { regras: regras as RegraId[] | undefined, config });
  }
  if (typeof pedido.codigo === "string") {
    return planejarArquivos(
      [{ caminho: typeof pedido.caminho === "string" ? pedido.caminho : "codigo.js", codigo: pedido.codigo }],
      { regras: regras as RegraId[] | undefined, config },
    );
  }
  throw new Error("informe codigo, arquivos[] ou pasta");
}

export function criarServidor(): Server {
  return createServer(async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", `http://${HOST}:${PORTA}`);
    const rota = url.pathname;
    const metodo = req.method ?? "GET";
    try {
      if (rota === "/") {
        if (metodo !== "GET") return json(res, 405, { erro: "método não permitido", permitido: ["GET"] });
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(PAGINA);
        return;
      }
      if (rota === "/grafico.svg") {
        if (metodo !== "GET") return json(res, 405, { erro: "método não permitido", permitido: ["GET"] });
        res.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8" });
        res.end(gerarGraficoSvg());
        return;
      }
      if (rota === "/api/saude") {
        if (metodo !== "GET") return json(res, 405, { erro: "método não permitido", permitido: ["GET"] });
        return json(res, 200, { ok: true, servico: "ara406-ponte", host: HOST, porta: PORTA, rede: "nenhuma (só localhost)" });
      }
      if (rota === "/api/regras") {
        if (metodo !== "GET") return json(res, 405, { erro: "método não permitido", permitido: ["GET"] });
        return json(res, 200, { regras: REGRAS });
      }
      if (rota === "/api/exemplo") {
        if (metodo !== "GET") return json(res, 405, { erro: "método não permitido", permitido: ["GET"] });
        return json(res, 200, { arquivos: EXEMPLO, plano: planoPublico(planejarArquivos(EXEMPLO)) });
      }
      if (rota === "/api/plan" || rota === "/api/apply") {
        if (metodo !== "POST") return json(res, 405, { erro: "método não permitido", permitido: ["POST"] });
        const bruto = await lerCorpo(req);
        let pedido: PedidoPlano;
        try {
          pedido = JSON.parse(bruto) as PedidoPlano;
        } catch {
          return json(res, 400, { erro: "JSON inválido no corpo" });
        }
        if (rota === "/api/plan") {
          return json(res, 200, { dryRun: true, aplicado: false, plano: planoPublico(montarPlano(pedido)) });
        }
        // /api/apply: confirmação explícita obrigatória no corpo.
        if (pedido.confirmacao !== "APLICAR") {
          return json(res, 400, {
            erro: "aplicar exige confirmacao: \"APLICAR\" no corpo. Nada foi escrito.",
            dica: "use POST /api/plan para ver o diff antes (dry-run).",
          });
        }
        const plano = montarPlano(pedido);
        if (typeof pedido.pasta === "string" && pedido.pasta.length > 0) {
          const backup = pedido.backup === "bak" ? "bak" : pedido.backup === "nenhum" ? "nenhum" : "pasta";
          const resultado = aplicarPlano(plano, { confirmado: true, backup, raiz: pedido.pasta });
          return json(res, 200, { aplicado: true, ...resultado, plano: planoPublico(plano) });
        }
        // Sem pasta: devolve o código transformado (nada é escrito em disco).
        return json(res, 200, { aplicado: true, escritoEmDisco: false, plano: planoPublico(plano) });
      }
      return json(res, 404, { erro: `rota não encontrada: ${rota}`, rotas: ["/", "/api/saude", "/api/regras", "/api/exemplo", "/api/plan", "/api/apply", "/grafico.svg"] });
    } catch (e) {
      return json(res, 400, { erro: (e as Error).message });
    }
  });
}

export function servir(porta: number = PORTA): Server {
  const servidor = criarServidor();
  servidor.listen(porta, HOST, (): void => {
    console.log(`ARA 406 Ponte em http://${HOST}:${porta} (só localhost, Ctrl+C para parar)`);
  });
  return servidor;
}

const PAGINA: string = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ARA 406 Ponte — codemods locais</title>
<style>
  :root{--concreto:#f3ecdc;--papel:#fbf7ec;--tinta:#2b2b26;--aco:#3c5a78;--madeira:#b7793c;
        --madeira-escura:#8a6a45;--laranja:#e4572e;--rio:#2f6f6a;--linha:#d8cdb2}
  *{box-sizing:border-box}
  body{margin:0;background:var(--concreto);color:var(--tinta);
       font-family:Georgia,'Times New Roman',serif}
  /* treliça de aço do andaime */
  .trelica{height:54px;background:
    repeating-linear-gradient(45deg,transparent 0 30px,var(--aco) 30px 34px,transparent 34px 64px),
    repeating-linear-gradient(-45deg,transparent 0 30px,var(--aco) 30px 34px,transparent 34px 64px),
    linear-gradient(var(--papel),var(--papel));
    border-top:8px solid var(--madeira-escura);border-bottom:8px solid var(--madeira-escura)}
  header{padding:22px 28px 6px;display:flex;gap:18px;align-items:flex-end;flex-wrap:wrap}
  h1{margin:0;font-size:34px;letter-spacing:.5px}
  h1 .num{color:var(--laranja)}
  .slogan{font-style:italic;color:#5a5344;margin:4px 0 0}
  .placa{margin-left:auto;background:var(--laranja);color:#fff;font-family:monospace;
         padding:8px 12px;border-radius:3px;transform:rotate(-1.2deg);font-size:13px}
  main{padding:16px 28px 30px;display:grid;grid-template-columns:1fr 92px 1fr;gap:0;align-items:stretch}
  @media(max-width:900px){main{grid-template-columns:1fr}.ponte{display:none}}
  .margem{background:var(--papel);border:1px solid var(--linha);border-radius:4px;padding:16px}
  .margem h2{margin:0 0 4px;font-size:18px}
  .margem p{margin:0 0 10px;color:#5a5344;font-size:14px}
  textarea{width:100%;height:320px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;
           background:#fffdf6;border:1px solid var(--linha);border-radius:3px;padding:10px;resize:vertical}
  pre.diff{height:320px;overflow:auto;margin:0;font-family:ui-monospace,Menlo,Consolas,monospace;
           font-size:13px;background:#fffdf6;border:1px solid var(--linha);border-radius:3px;padding:10px;white-space:pre}
  .diff .mais{background:#dcefe4}.diff .menos{background:#f6ddd2}.diff .cab{color:var(--aco);font-weight:bold}
  /* tabuleiro da ponte: tábuas entre as margens */
  .ponte{display:flex;flex-direction:column;justify-content:center;gap:14px;padding:0 6px}
  .tabua{height:26px;background:repeating-linear-gradient(90deg,var(--madeira) 0 18px,var(--madeira-escura) 18px 20px);
         border:1px solid var(--madeira-escura);border-radius:2px}
  .rio{height:10px;background:var(--rio);opacity:.55;border-radius:5px}
  .controles{padding:0 28px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  button{font-family:inherit;font-size:15px;padding:9px 16px;border-radius:3px;cursor:pointer;
         border:1px solid var(--aco);background:var(--papel);color:var(--tinta)}
  button.principal{background:var(--rio);border-color:var(--rio);color:#fff}
  button.perigo{background:var(--laranja);border-color:var(--laranja);color:#fff}
  button:hover{filter:brightness(1.05)}
  label.regra{font-family:monospace;font-size:13px;background:var(--papel);border:1px solid var(--linha);
              padding:7px 10px;border-radius:3px;cursor:pointer}
  .resumo{padding:14px 28px 0;font-family:monospace;font-size:14px}
  .resumo b{color:var(--rio)}
  .aviso{margin:14px 28px 26px;padding:12px 14px;border-left:5px solid var(--laranja);
         background:var(--papel);font-size:14px}
  footer{padding:0 28px 24px;color:#5a5344;font-size:13px;font-family:monospace}
  input[type=text]{font-family:monospace;padding:8px;border:1px solid var(--linha);border-radius:3px;background:#fffdf6}
</style>
</head>
<body>
<div class="trelica" aria-hidden="true"></div>
<header>
  <div>
    <h1>ARA <span class="num">406</span> Ponte</h1>
    <p class="slogan">Da margem velha à nova, sem molhar os pés.</p>
  </div>
  <div class="placa">OBRA LOCAL · 127.0.0.1:4060 · SEM REDE</div>
</header>

<div class="controles" id="regras" aria-label="Regras de codemod"></div>

<main>
  <section class="margem">
    <h2>Margem velha</h2>
    <p>Código legado. Cole o seu ou carregue o exemplo embutido.</p>
    <textarea id="codigo" spellcheck="false"></textarea>
  </section>
  <div class="ponte" aria-hidden="true">
    <div class="tabua"></div><div class="tabua"></div><div class="rio"></div>
    <div class="tabua"></div><div class="tabua"></div>
  </div>
  <section class="margem">
    <h2>Margem nova — diff (dry-run)</h2>
    <p>Nada é escrito até você confirmar. O plano mostra o diff unificado antes.</p>
    <pre class="diff" id="diff">Clique em “Planejar travessia”.</pre>
  </section>
</main>

<div class="controles">
  <button id="btn-exemplo">Carregar exemplo</button>
  <button class="principal" id="btn-plan">Planejar travessia (dry-run)</button>
  <input type="text" id="confirmacao" placeholder="digite APLICAR" aria-label="Confirmação para aplicar">
  <button class="perigo" id="btn-apply">Aplicar no código</button>
  <button id="btn-copiar">Copiar resultado</button>
</div>
<p class="resumo" id="resumo"></p>
<div class="aviso"><strong>Segurança da obra:</strong> o padrão é dry-run. Aplicar numa pasta pela CLI
(<code>ara406 apply &lt;pasta&gt; --apply</code>) grava backup em <code>.ara406-backup/</code> antes de
escrever. Na API, <code>POST /api/apply</code> sem <code>confirmacao: "APLICAR"</code> responde 400 e não escreve nada.</div>
<footer>require→import · var→const/let · console→logger · renomear API · regra custom via JSON — tudo na sua máquina.</footer>

<script>
const $ = (id) => document.getElementById(id);
let ultimoResultado = "";
async function carregarRegras(){
  const r = await fetch("/api/regras"); const dados = await r.json();
  $("regras").innerHTML = dados.regras.map((regra) =>
    '<label class="regra" title="' + regra.descricao + '">' +
    '<input type="checkbox" value="' + regra.id + '" checked> ' + regra.nome + "</label>").join("");
}
function regrasMarcadas(){
  return [...document.querySelectorAll("#regras input:checked")].map((i) => i.value);
}
function pintarDiff(texto){
  if(!texto){ $("diff").textContent = "Nenhuma mudança: a travessia já está feita."; return; }
  $("diff").innerHTML = texto.split("\\n").map((linha) => {
    const esc = linha.replace(/&/g,"&amp;").replace(/</g,"&lt;");
    if(linha.startsWith("+++") || linha.startsWith("---") || linha.startsWith("@@"))
      return '<span class="cab">' + esc + "</span>";
    if(linha.startsWith("+")) return '<span class="mais">' + esc + "</span>";
    if(linha.startsWith("-")) return '<span class="menos">' + esc + "</span>";
    return esc;
  }).join("\\n");
}
async function pedir(rota, extra){
  const corpo = Object.assign({ codigo: $("codigo").value, caminho: "legado.js", regras: regrasMarcadas() }, extra || {});
  const r = await fetch(rota, { method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify(corpo) });
  const dados = await r.json();
  if(!r.ok){ $("resumo").textContent = "Erro " + r.status + ": " + (dados.erro || ""); return null; }
  const plano = dados.plano;
  pintarDiff(plano.arquivos.map((a) => a.diff).join(""));
  ultimoResultado = plano.arquivos[0] ? plano.arquivos[0].depois : "";
  $("resumo").innerHTML = "<b>" + plano.totalOcorrencias + " ocorrências</b> · " +
    plano.arquivosAlterados + "/" + plano.arquivosAnalisados + " arquivo(s) alterado(s) · +" +
    plano.linhasAdicionadas + " -" + plano.linhasRemovidas + " linhas" +
    (dados.aplicado ? " · aplicado no código (sem escrever em disco)" : " · dry-run, nada escrito");
  return dados;
}
$("btn-plan").onclick = () => pedir("/api/plan");
$("btn-apply").onclick = async () => {
  const dados = await pedir("/api/apply", { confirmacao: $("confirmacao").value.trim() });
  if(dados && ultimoResultado) $("codigo").value = ultimoResultado;
};
$("btn-exemplo").onclick = async () => {
  const r = await fetch("/api/exemplo"); const dados = await r.json();
  $("codigo").value = dados.arquivos.map((a) => "// " + a.caminho + "\\n" + a.codigo).join("\\n");
  await pedir("/api/plan");
};
$("btn-copiar").onclick = async () => {
  if(ultimoResultado) await navigator.clipboard.writeText(ultimoResultado);
  $("resumo").textContent = ultimoResultado ? "Resultado copiado." : "Planeje antes de copiar.";
};
carregarRegras().then(() => $("btn-exemplo").click());
</script>
</body>
</html>
`;
