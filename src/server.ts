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

// Interface web: prancha heliográfica de projeto de ponte — cópia azul,
// linhas brancas, elevação com cotas, detalhes A/B e carimbo de folha.
// 100% offline: CSS/SVG à mão, sem CDN nem fontes externas.
const PAGINA: string = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ARA 406 Ponte — prancha de travessia (codemods locais)</title>
<style>
  :root{--azul:#0d3a63;--azul-fundo:#082a49;--painel:rgba(4,32,58,.58);
        --branco:#ffffff;--claro:#cfe6ff;--linha:rgba(255,255,255,.88);
        --linha-fraca:rgba(255,255,255,.38);--cota:#ffd166;--carimbo:#ff9d85}
  *{box-sizing:border-box}
  body{margin:0;background-color:var(--azul);color:var(--branco);
       font-family:ui-monospace,'Courier New',Menlo,Consolas,monospace;
       background-image:
         linear-gradient(rgba(255,255,255,.13) 1px,transparent 1px),
         linear-gradient(90deg,rgba(255,255,255,.13) 1px,transparent 1px),
         linear-gradient(rgba(255,255,255,.06) 1px,transparent 1px),
         linear-gradient(90deg,rgba(255,255,255,.06) 1px,transparent 1px);
       background-size:120px 120px,120px 120px,24px 24px,24px 24px}
  /* a folha da prancha: moldura dupla com marcas de registro */
  .folha{position:relative;max-width:1240px;margin:18px auto;padding:26px 34px 30px;
         border:2px solid var(--linha);outline:1px solid var(--linha-fraca);outline-offset:-9px}
  .registro{position:absolute;width:22px;height:22px;border-color:var(--branco);border-style:solid;border-width:0}
  .registro.no{top:-2px;left:-2px;border-top-width:3px;border-left-width:3px}
  .registro.ne{top:-2px;right:-2px;border-top-width:3px;border-right-width:3px}
  .registro.so{bottom:-2px;left:-2px;border-bottom-width:3px;border-left-width:3px}
  .registro.se{bottom:-2px;right:-2px;border-bottom-width:3px;border-right-width:3px}
  header{display:flex;gap:20px;align-items:flex-end;flex-wrap:wrap;
         border-bottom:1px solid var(--linha-fraca);padding-bottom:14px}
  .proj{margin:0 0 6px;font-size:12px;letter-spacing:.32em;color:var(--claro)}
  h1{margin:0;font-size:40px;letter-spacing:.14em;text-transform:uppercase;font-weight:700}
  h1 .num{border:2px solid var(--branco);padding:0 10px}
  .slogan{margin:8px 0 0;font-size:14px;color:var(--claro)}
  .escala{margin-left:auto;text-align:center;font-size:11px;letter-spacing:.18em;color:var(--claro)}
  .escala .barra{display:flex;border:1px solid var(--branco);height:9px;width:180px;margin:0 auto 5px}
  .escala .barra i{flex:1}.escala .barra i:nth-child(odd){background:var(--branco)}
  .escala .nums{display:flex;justify-content:space-between;width:180px;margin:0 auto 4px}
  /* elevação da ponte desenhada em SVG, com cotas */
  figure.elevacao{margin:8px 0 4px}
  figure.elevacao svg{width:100%;height:auto;display:block}
  figcaption{font-size:12px;letter-spacing:.14em;color:var(--claro);text-align:center}
  .quadro{margin-top:18px;border:1px solid var(--linha)}
  .quadro h2,.detalhe h2{margin:0;font-size:13px;letter-spacing:.26em;font-weight:700}
  .quadro .cabeca{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;
                  padding:8px 14px;border-bottom:1px solid var(--linha-fraca);
                  background:rgba(255,255,255,.07)}
  .quadro .cabeca span{font-size:12px;color:var(--claro);letter-spacing:.12em}
  #regras{display:flex;gap:0;flex-wrap:wrap}
  label.regra{flex:1 1 200px;font-size:13px;padding:10px 14px;cursor:pointer;
              border-right:1px dashed var(--linha-fraca)}
  label.regra:last-child{border-right:0}
  label.regra b{color:var(--cota);font-weight:700}
  label.regra input{accent-color:var(--cota);width:15px;height:15px;vertical-align:-2px}
  main{display:grid;grid-template-columns:1fr 74px 1fr;gap:0;align-items:stretch;margin-top:18px}
  @media(max-width:900px){main{grid-template-columns:1fr}.travessia{display:none}
    label.regra{border-right:0;border-bottom:1px dashed var(--linha-fraca)}}
  .detalhe{border:1.5px solid var(--linha);background:var(--painel)}
  .detalhe .cabeca{display:flex;align-items:center;gap:12px;padding:9px 14px;
                   border-bottom:1px solid var(--linha-fraca);
                   background:repeating-linear-gradient(45deg,rgba(255,255,255,.10) 0 6px,transparent 6px 12px)}
  .selo{flex:none;width:34px;height:34px;border:2px solid var(--branco);border-radius:50%;
        display:grid;place-items:center;font-weight:700;font-size:16px;background:var(--azul)}
  .detalhe .cabeca p{margin:2px 0 0;font-size:12px;color:var(--claro)}
  .detalhe .corpo{padding:12px}
  textarea{width:100%;height:318px;font:inherit;font-size:13px;line-height:1.5;
           background:#06233f;color:#eaf4ff;border:1px solid var(--linha-fraca);
           padding:10px;resize:vertical}
  pre.diff{height:318px;overflow:auto;margin:0;font-size:13px;line-height:1.5;
           background:#06233f;color:#eaf4ff;border:1px solid var(--linha-fraca);
           padding:10px;white-space:pre}
  .diff .mais{background:rgba(46,160,90,.34);color:#d8ffe4}
  .diff .menos{background:rgba(205,64,42,.36);color:#ffe3d9}
  .diff .cab{color:#9fd0ff;font-weight:700}
  /* tabuleiro entre os detalhes: cota vertical com setas */
  .travessia{position:relative;display:flex;align-items:center;justify-content:center}
  .travessia .eixo{position:absolute;top:34px;bottom:34px;left:50%;width:0;
                   border-left:1.5px solid var(--cota)}
  .travessia .seta{position:absolute;left:50%;transform:translateX(-50%);
                   border-left:7px solid transparent;border-right:7px solid transparent}
  .travessia .seta.cima{top:20px;border-bottom:13px solid var(--cota)}
  .travessia .seta.baixo{bottom:20px;border-top:13px solid var(--cota)}
  .travessia .rotulo{writing-mode:vertical-rl;letter-spacing:.34em;font-size:12px;
                     color:var(--cota);background:var(--azul);padding:10px 2px;z-index:1}
  .controles{margin-top:18px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}
  button{font:inherit;font-size:13px;letter-spacing:.12em;text-transform:uppercase;
         padding:10px 16px;cursor:pointer;border:1.5px solid var(--branco);
         background:transparent;color:var(--branco)}
  button:hover{background:rgba(255,255,255,.14)}
  button.principal{background:var(--branco);color:var(--azul-fundo);font-weight:700}
  button.principal:hover{background:var(--claro)}
  button.perigo{border-color:var(--carimbo);color:#ffc9bb}
  button.perigo:hover{background:rgba(255,120,90,.18)}
  button:focus-visible,input:focus-visible,textarea:focus-visible{
    outline:2px dashed var(--cota);outline-offset:2px}
  input[type=text]{font:inherit;font-size:13px;letter-spacing:.14em;padding:10px;
                   border:1px dashed var(--linha-fraca);background:#06233f;color:var(--branco)}
  input[type=text]::placeholder{color:#9db9d6}
  .memoria{margin-top:16px;border-top:1px solid var(--linha-fraca);padding-top:10px;
           font-size:14px}
  .memoria .rotulo{letter-spacing:.24em;font-size:12px;color:var(--claro)}
  .memoria b{color:var(--cota)}
  .notas{margin-top:16px;border:1px solid var(--linha-fraca);padding:12px 16px;
         font-size:13.5px;line-height:1.65;color:#eaf4ff}
  .notas h2{margin:0 0 6px;font-size:13px;letter-spacing:.26em}
  .notas ol{margin:0;padding-left:22px}
  code{color:var(--cota)}
  .rodape{margin-top:22px;display:flex;gap:24px;align-items:flex-end;flex-wrap:wrap}
  footer{font-size:12.5px;color:var(--claro);line-height:1.7;max-width:560px}
  .carimbo-bloco{margin-left:auto;display:flex;gap:18px;align-items:center}
  .stamp{transform:rotate(-7deg);border:2.5px solid var(--carimbo);color:var(--carimbo);
         padding:7px 12px;font-size:13px;font-weight:700;letter-spacing:.2em;text-align:center}
  table.carimbo{border-collapse:collapse;font-size:12px;letter-spacing:.1em}
  table.carimbo th,table.carimbo td{border:1.5px solid var(--linha);padding:5px 12px;text-align:left}
  table.carimbo th{color:var(--claro);font-weight:400;background:rgba(255,255,255,.07)}
  table.carimbo td{font-weight:700}
</style>
</head>
<body>
<div class="folha">
  <span class="registro no" aria-hidden="true"></span><span class="registro ne" aria-hidden="true"></span>
  <span class="registro so" aria-hidden="true"></span><span class="registro se" aria-hidden="true"></span>

  <header>
    <div>
      <p class="proj">PROJETO DE TRAVESSIA · CODEMODS LOCAIS · CÓPIA HELIOGRÁFICA</p>
      <h1>ARA <span class="num">406</span> Ponte</h1>
      <p class="slogan">NOTA 01 — Da margem velha à nova, sem molhar os pés.</p>
    </div>
    <div class="escala" aria-hidden="true">
      <div class="nums"><span>0</span><span>1</span><span>2</span><span>3</span><span>4</span></div>
      <div class="barra"><i></i><i></i><i></i><i></i></div>
      ESCALA GRÁFICA 1:406
    </div>
  </header>

  <figure class="elevacao">
    <svg viewBox="0 0 1160 218" role="img"
         aria-label="Elevação da ponte: cabeceira da margem velha à esquerda, tabuleiro com treliça sobre o rio e cabeceira da margem nova à direita, com cotas do vão e das linhas.">
      <defs>
        <pattern id="hachura" width="9" height="9" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
          <rect width="9" height="9" fill="rgba(255,255,255,.06)"/>
          <line x1="0" y1="0" x2="0" y2="9" stroke="rgba(255,255,255,.55)" stroke-width="1.4"/>
        </pattern>
        <marker id="seta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="#ffd166"/>
        </marker>
      </defs>
      <!-- cota do vão livre -->
      <line x1="210" y1="38" x2="210" y2="96" stroke="rgba(255,255,255,.5)" stroke-dasharray="4 4"/>
      <line x1="950" y1="38" x2="950" y2="96" stroke="rgba(255,255,255,.5)" stroke-dasharray="4 4"/>
      <line x1="210" y1="30" x2="950" y2="30" stroke="#ffd166" stroke-width="1.6"
            marker-start="url(#seta)" marker-end="url(#seta)"/>
      <text id="cota-vao" x="580" y="25" text-anchor="middle" font-size="15" letter-spacing="2"
            fill="#ffd166" style="paint-order:stroke" stroke="#0d3a63" stroke-width="6">VÃO LIVRE — 17 OCORRÊNCIAS</text>
      <!-- treliça e tabuleiro -->
      <g stroke="#ffffff" stroke-width="2.4" fill="none">
        <line x1="150" y1="58" x2="1010" y2="58"/>
        <line x1="110" y1="102" x2="1050" y2="102" stroke-width="3.4"/>
        <line x1="110" y1="112" x2="1050" y2="112" stroke-width="1.6"/>
      </g>
      <g stroke="rgba(255,255,255,.85)" stroke-width="1.7">
        <line x1="150" y1="58" x2="150" y2="102"/><line x1="258" y1="58" x2="258" y2="102"/>
        <line x1="366" y1="58" x2="366" y2="102"/><line x1="474" y1="58" x2="474" y2="102"/>
        <line x1="582" y1="58" x2="582" y2="102"/><line x1="690" y1="58" x2="690" y2="102"/>
        <line x1="798" y1="58" x2="798" y2="102"/><line x1="906" y1="58" x2="906" y2="102"/>
        <line x1="1010" y1="58" x2="1010" y2="102"/>
        <line x1="150" y1="102" x2="258" y2="58"/><line x1="258" y1="102" x2="366" y2="58"/>
        <line x1="366" y1="102" x2="474" y2="58"/><line x1="474" y1="102" x2="582" y2="58"/>
        <line x1="582" y1="102" x2="690" y2="58"/><line x1="690" y1="102" x2="798" y2="58"/>
        <line x1="798" y1="102" x2="906" y2="58"/><line x1="906" y1="102" x2="1010" y2="58"/>
      </g>
      <!-- cabeceiras das margens, hachuradas -->
      <g fill="url(#hachura)" stroke="#ffffff" stroke-width="2">
        <path d="M40 112 L210 112 L210 178 L40 178 Z"/>
        <path d="M950 112 L1120 112 L1120 178 L950 178 Z"/>
      </g>
      <!-- pilares no leito -->
      <g stroke="#ffffff" stroke-width="2" fill="none">
        <line x1="440" y1="112" x2="440" y2="188"/><line x1="456" y1="112" x2="456" y2="188"/>
        <line x1="704" y1="112" x2="704" y2="188"/><line x1="720" y1="112" x2="720" y2="188"/>
        <line x1="424" y1="188" x2="472" y2="188"/><line x1="688" y1="188" x2="736" y2="188"/>
      </g>
      <!-- nível do rio -->
      <path d="M210 168 q26 -9 52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0"
            fill="none" stroke="#9fd0ff" stroke-width="2"/>
      <path d="M236 184 q26 -8 52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0 t52 0"
            fill="none" stroke="rgba(159,208,255,.55)" stroke-width="1.6"/>
      <!-- cota vertical: linhas do plano -->
      <line x1="238" y1="102" x2="238" y2="168" stroke="#ffd166" stroke-width="1.6"
            marker-start="url(#seta)" marker-end="url(#seta)"/>
      <text id="cota-altura" x="256" y="135" font-size="13.5" letter-spacing="1.5" fill="#ffd166"
            transform="rotate(90 256 135)" text-anchor="middle"
            style="paint-order:stroke" stroke="#0d3a63" stroke-width="5">+19 −17 LINHAS</text>
      <!-- chamadas e margens -->
      <g font-size="14" letter-spacing="2.5" fill="#ffffff">
        <text x="125" y="150" text-anchor="middle">MARGEM</text>
        <text x="125" y="169" text-anchor="middle">VELHA</text>
        <text x="1035" y="150" text-anchor="middle">MARGEM</text>
        <text x="1035" y="169" text-anchor="middle">NOVA</text>
        <text x="580" y="208" text-anchor="middle" fill="#9fd0ff" font-size="12.5">LEITO DO RIO — CÓDIGO LEGADO ABAIXO, PÉS SECOS ACIMA</text>
      </g>
      <g stroke="rgba(255,255,255,.75)" stroke-width="1.2">
        <line x1="300" y1="44" x2="352" y2="66"/><line x1="742" y1="126" x2="790" y2="104"/>
      </g>
      <text x="296" y="40" text-anchor="end" font-size="12" letter-spacing="2" fill="#cfe6ff">TRELIÇA (REGRAS)</text>
      <text x="736" y="140" text-anchor="end" font-size="12" letter-spacing="2" fill="#cfe6ff">TABULEIRO (DIFF)</text>
      <g font-size="15" font-weight="bold" fill="#ffffff" text-anchor="middle">
        <circle cx="74" cy="84" r="15" fill="#0d3a63" stroke="#ffffff" stroke-width="2"/>
        <text x="74" y="90">A</text>
        <circle cx="1086" cy="84" r="15" fill="#0d3a63" stroke="#ffffff" stroke-width="2"/>
        <text x="1086" y="90">B</text>
      </g>
    </svg>
    <figcaption>FIG. 01 — ELEVAÇÃO DA TRAVESSIA · AS COTAS SÃO O RESULTADO REAL DO ÚLTIMO PLANO</figcaption>
  </figure>

  <section class="quadro" aria-label="Quadro de especificações: regras de codemod">
    <div class="cabeca"><h2>QUADRO DE ESPECIFICAÇÕES</h2><span>MARQUE AS PEÇAS QUE ENTRAM NA OBRA</span></div>
    <div id="regras"></div>
  </section>

  <main>
    <section class="detalhe">
      <div class="cabeca"><span class="selo" aria-hidden="true">A</span>
        <div><h2>DETALHE A — MARGEM VELHA</h2><p>Código legado. Cole o seu ou carregue o exemplo embutido.</p></div>
      </div>
      <div class="corpo"><textarea id="codigo" spellcheck="false" aria-label="Código legado"></textarea></div>
    </section>
    <div class="travessia" aria-hidden="true">
      <span class="eixo"></span><span class="seta cima"></span><span class="seta baixo"></span>
      <span class="rotulo">TRAVESSIA</span>
    </div>
    <section class="detalhe">
      <div class="cabeca"><span class="selo" aria-hidden="true">B</span>
        <div><h2>DETALHE B — MARGEM NOVA</h2><p>Diff unificado (dry-run). Nada é escrito até você confirmar.</p></div>
      </div>
      <div class="corpo"><pre class="diff" id="diff">Clique em “Planejar travessia”.</pre></div>
    </section>
  </main>

  <div class="controles">
    <button id="btn-exemplo">Carregar exemplo</button>
    <button class="principal" id="btn-plan">Planejar travessia (dry-run)</button>
    <input type="text" id="confirmacao" placeholder="DIGITE APLICAR" aria-label="Confirmação para aplicar">
    <button class="perigo" id="btn-apply">Aplicar no código</button>
    <button id="btn-copiar">Copiar resultado</button>
  </div>

  <p class="memoria"><span class="rotulo">MEMÓRIA DE CÁLCULO — </span><span id="resumo">aguardando o primeiro plano…</span></p>

  <section class="notas">
    <h2>NOTAS GERAIS</h2>
    <ol>
      <li>O padrão é <strong>dry-run</strong>: o plano mostra o diff antes de tocar em qualquer arquivo.</li>
      <li>Aplicar numa pasta pela CLI (<code>ara406 apply &lt;pasta&gt; --apply</code>) grava backup em
          <code>.ara406-backup/</code> antes de escrever.</li>
      <li>Na API, <code>POST /api/apply</code> sem <code>confirmacao: "APLICAR"</code> responde 400 e não escreve nada.</li>
    </ol>
  </section>

  <div class="rodape">
    <footer>require→import · var→const/let · console→logger · renomear API · regra custom via JSON.<br>
      Tudo roda na sua máquina — nenhuma linha do seu código sai da prancha.</footer>
    <div class="carimbo-bloco">
      <div class="stamp">DRY-RUN<br>POR PADRÃO</div>
      <table class="carimbo" aria-label="Carimbo da prancha">
        <tr><th>PROJETO</th><td>ARA 406 PONTE</td><th>FOLHA</th><td>406-A</td></tr>
        <tr><th>ESCALA</th><td>1:406</td><th>REV.</th><td>B · 2026-12-14</td></tr>
        <tr><th>LOCAL</th><td colspan="3">127.0.0.1:4060 · SEM REDE</td></tr>
      </table>
    </div>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);
let ultimoResultado = "";
async function carregarRegras(){
  const r = await fetch("/api/regras"); const dados = await r.json();
  $("regras").innerHTML = dados.regras.map((regra, i) =>
    '<label class="regra" title="' + regra.descricao + '">' +
    '<input type="checkbox" value="' + regra.id + '" checked> ' +
    "<b>ESP-0" + (i + 1) + "</b> " + regra.nome + "</label>").join("");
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
  // as cotas da elevação acompanham o plano real
  $("cota-vao").textContent = "VÃO LIVRE — " + plano.totalOcorrencias + " OCORRÊNCIAS";
  $("cota-altura").textContent = "+" + plano.linhasAdicionadas + " −" + plano.linhasRemovidas + " LINHAS";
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
