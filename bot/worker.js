// Bot do Telegram que responde preços por voz ou texto. Roda no Cloudflare Workers (plano gratuito).
import { Buffer } from 'node:buffer';
import { carregarIndice, procurar } from './busca.js';

/** @typedef {import('./busca.js').Pedido} Pedido */
/** @typedef {import('./busca.js').Indice} Indice */
/** @typedef {import('./busca.js').Resultado} Resultado */
/**
 * @typedef {object} Ambiente
 * @property {{ run: (modelo: string, entrada: object) => Promise<any> }} AI Workers AI.
 * @property {string} DADOS_URL Pasta data/busca do site.
 * @property {string} [TELEGRAM_BOT_TOKEN] Segredo: código dado pelo BotFather.
 * @property {string} [TELEGRAM_CHAT_ID] Segredo: conversa do dono.
 * @property {string} [TELEGRAM_PERMITIDOS] Segredo opcional: números das outras pessoas liberadas, separados por vírgula.
 */

const TRANSCRITOR = '@cf/openai/whisper-large-v3-turbo';
const INTERPRETE = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const MAX_SEGUNDOS = 60; // áudios longos gastariam a cota gratuita do dia
const MAX_BYTES = 5e6;
const AJUDA = 'Envie um áudio ou texto com o produto. Exemplos:\n• "Quanto custa o iPhone 17 Pro de 256 gigas?"\n• "Perfume Lattafa até 30 dólares"\n• "SSD de 1 tera mais barato"';
const INSTRUCOES = `Você extrai a busca de uma pergunta sobre preços de produtos em lojas do Paraguai. A pergunta veio de uma transcrição de voz em português e pode ter marcas escritas como se fala.
- busca: só o produto (marca, modelo, capacidade, tamanho, cor, loja), como aparece em anúncios, no singular. Corrija a grafia de marcas e modelos conhecidos e escreva números com algarismos ("ifone dezessete pro 256 gigas" vira "iPhone 17 Pro 256GB"; "sovage" vira "Sauvage"). Não invente detalhes que não foram ditos.
- preco_maximo: o limite de preço dito, ou 0 se não houver.
- moeda: "real" só se a pessoa falou em reais; senão "dolar".
- mais_barato: true só se pediu explicitamente o mais barato ou o menor preço.`;
const ESQUEMA = {
  type: 'object',
  properties: {
    busca: { type: 'string' },
    preco_maximo: { type: 'number' },
    moeda: { type: 'string', enum: ['dolar', 'real'] },
    mais_barato: { type: 'boolean' },
  },
  required: ['busca', 'preco_maximo', 'moeda', 'mais_barato'],
};
const PALAVRAS_VAZIAS = new Set(`a o as os um uma de do da dos das em no na nos nas e ou por para pra com que qual quais quanto quantos
  custa custam custando esta estao ta preco precos valor valores me diga dizer mostra mostre ver veja quero queria saber procura procure
  buscar busca consulta consultar tem mais menor barato barata baratos baratas hoje paraguai ate dolar dolares real reais oi ola favor`.split(/\s+/));

/** Erro cuja mensagem pode ser mostrada na conversa. */
class Aviso extends Error {}

/**
 * Desiste de esperar: o Cloudflare encerra a tarefa 30 segundos depois da resposta ao Telegram.
 * @template T
 * @param {Promise<T>} promessa
 * @param {number} ms
 * @returns {Promise<T>}
 */
function comPrazo(promessa, ms) {
  /** @type {ReturnType<typeof setTimeout>} */
  let relogio;
  const prazo = new Promise((_, recusar) => { relogio = setTimeout(() => recusar(new Error('demorou demais')), ms); });
  return /** @type {Promise<T>} */ (Promise.race([promessa, prazo])).finally(() => clearTimeout(relogio));
}

/**
 * Chama a API do Telegram. O endereço contém o token, então nunca entra em mensagem de erro.
 * @param {Ambiente} env
 * @param {string} metodo
 * @param {object} dados
 * @returns {Promise<any>}
 */
async function telegram(env, metodo, dados) {
  let r;
  try {
    r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${metodo}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados), signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error(`Telegram ${metodo}: sem resposta`);
  }
  const corpo = await r.json().catch(() => ({}));
  if (!corpo.ok) throw new Error(`Telegram ${metodo}: ${corpo.description || r.status}`);
  return corpo.result;
}

/**
 * Senha que o Telegram repete a cada aviso. Sai do próprio token, para não haver mais um segredo a cadastrar.
 * @param {string} token
 * @returns {Promise<string>}
 */
export async function senhaDoAviso(token) {
  const resumo = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`webhook:${token}`));
  return Buffer.from(resumo).toString('hex');
}

/**
 * Diz em que etapa a falha aconteceu.
 * @template T
 * @param {string} nome
 * @param {Promise<T>} promessa
 * @returns {Promise<T>}
 */
async function etapa(nome, promessa) {
  try {
    return await promessa;
  } catch (erro) {
    if (erro instanceof Aviso) throw erro;
    throw new Error(`${nome}: ${erro instanceof Error ? erro.message : erro}`);
  }
}

/**
 * Baixa e transcreve um áudio do Telegram.
 * @param {{ file_id: string, duration?: number, file_size?: number }} audio
 * @param {Ambiente} env
 * @returns {Promise<string>}
 */
async function transcrever(audio, env) {
  if ((audio.duration ?? 0) > MAX_SEGUNDOS || (audio.file_size ?? 0) > MAX_BYTES) throw new Aviso(`O áudio precisa ter até ${MAX_SEGUNDOS} segundos.`);
  const { file_path } = await telegram(env, 'getFile', { file_id: audio.file_id });
  let conteudo;
  try {
    const r = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file_path}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error();
    conteudo = await r.arrayBuffer();
  } catch {
    throw new Error('não consegui baixar o áudio'); // sem o erro original, que pode citar o endereço com o token
  }
  const essencial = { audio: Buffer.from(conteudo).toString('base64'), language: 'pt' };
  const ajustes = {
    vad_filter: true,
    condition_on_previous_text: false,
    initial_prompt: 'Consulta de preços de iPhone, Samsung Galaxy, Xiaomi Redmi, PlayStation, SSD, placa de vídeo e perfumes importados.',
  };
  // Se o modelo recusar os ajustes, tenta só com o essencial. O prazo vale para as duas tentativas juntas.
  const { text } = await comPrazo(env.AI.run(TRANSCRITOR, { ...essencial, ...ajustes }).catch((erro) => {
    console.warn('transcrição com ajustes:', erro instanceof Error ? erro.message : erro);
    return env.AI.run(TRANSCRITOR, essencial);
  }), 15000);
  if (!text?.trim()) throw new Aviso('Não entendi o áudio. Tente de novo, mais perto do microfone.');
  return text.trim();
}

/**
 * Interpretação simples, sem inteligência artificial: usada se o modelo falhar ou a cota do dia acabar.
 * @param {string} texto
 * @param {number|null} dolar
 * @returns {Pedido}
 */
export function interpretarSimples(texto, dolar) {
  const limpo = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const limite = limpo.match(/\bate (?:us\$|r\$|\$)? ?(\d+(?:\.\d{3})*(?:,\d+)?)(?: (?:dolares|dolar|reais|real))?/);
  const emReais = Boolean(limite) && /r\$|rea(?:l|is)/.test(limite?.[0] ?? '');
  const valor = limite ? Number(limite[1].replace(/\./g, '').replace(',', '.')) : null;
  return {
    busca: limpo.replace(limite?.[0] ?? '', ' ').split(/[^a-z0-9]+/).filter((p) => p && !PALAVRAS_VAZIAS.has(p)).join(' '),
    maximo: valor && emReais ? (dolar ? valor / dolar : null) : valor,
    maisBarato: /mais barat|menor preco/.test(limpo),
  };
}

/**
 * Transforma a pergunta em busca, corrigindo a grafia de marcas.
 * @param {string} texto
 * @param {number|null} dolar
 * @param {Ambiente} env
 * @returns {Promise<Pedido>}
 */
export async function interpretar(texto, dolar, env) {
  try {
    const { response } = await comPrazo(env.AI.run(INTERPRETE, {
      messages: [{ role: 'system', content: INSTRUCOES }, { role: 'user', content: texto }],
      response_format: { type: 'json_schema', json_schema: ESQUEMA },
      max_tokens: 150,
      temperature: 0,
    }), 6000);
    const r = typeof response === 'string' ? JSON.parse(response) : response;
    if (typeof r?.busca !== 'string' || !r.busca.trim()) throw new Error('resposta sem busca');
    const valor = Number(r.preco_maximo) > 0 ? Number(r.preco_maximo) : null;
    return {
      busca: r.busca.trim(),
      maximo: valor && r.moeda === 'real' ? (dolar ? valor / dolar : null) : valor,
      maisBarato: r.mais_barato === true,
    };
  } catch (erro) {
    console.warn('intérprete:', erro instanceof Error ? erro.message : erro);
    return interpretarSimples(texto, dolar);
  }
}

/** @param {string} t */
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** @param {number} v @param {string} moeda */
const dinheiro = (v, moeda) => `${moeda} ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Escreve a resposta, no HTML aceito pelo Telegram.
 * @param {string} ouvido O que a pessoa disse ou escreveu.
 * @param {Pedido} pedido
 * @param {Resultado} resultado
 * @param {Indice} indice
 * @returns {string}
 */
export function escrever(ouvido, pedido, resultado, indice) {
  const { produtos, total, parcial, desconhecidas } = resultado;
  const filtro = pedido.maximo ? ` até ${dinheiro(pedido.maximo, 'US$')}` : '';
  const linhas = [`🎤 <i>${esc(ouvido.slice(0, 500))}</i>`, `🔎 <b>${esc(pedido.busca.slice(0, 200))}</b>${filtro}`, ''];
  if (!produtos.length) linhas.push('Nenhum produto encontrado.');
  else {
    if (parcial) linhas.push('Nenhum produto tem todas essas palavras. Os mais parecidos:', '');
    produtos.forEach((p, n) => {
      const reais = indice.dolar ? ` (${dinheiro(p.preco * indice.dolar, 'R$')})` : '';
      const lojas = [p.loja, p.ofertas > 1 ? `${p.ofertas} ofertas` : ''].filter(Boolean).map(esc).join(' · ');
      linhas.push(`${n + 1}. <a href="${esc(indice.site + p.link)}">${esc(p.nome)}</a>`, `<b>${dinheiro(p.preco, 'US$')}</b>${reais}${lojas ? ` · ${lojas}` : ''}`, '');
    });
    if (total > produtos.length) linhas.push(`Mostrando ${produtos.length} de ${total.toLocaleString('pt-BR')}. Dê mais detalhes para refinar.`);
    const leitura = produtos.map((p) => p.lido_em).filter(Boolean).sort()[0];
    if (leitura) linhas.push(`Preços lidos em ${new Date(leitura).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}, sem imposto nem frete.`);
  }
  if (desconhecidas.length) linhas.push(`Sem nenhum produto com: ${esc(desconhecidas.join(', '))}.`);
  if (!indice.catalogo_lido) linhas.push('⏳ O catálogo ainda não foi lido por completo; por enquanto só procuro nos acompanhados.');
  return linhas.join('\n').trim();
}

/**
 * Diz se a conversa pode usar o bot: a do dono ou uma da lista de permitidos.
 * @param {number} chat_id
 * @param {Ambiente} env
 * @returns {boolean}
 */
export function permitido(chat_id, env) {
  const numeros = `${env.TELEGRAM_CHAT_ID ?? ''},${env.TELEGRAM_PERMITIDOS ?? ''}`.split(/[\s,;]+/).filter(Boolean);
  return numeros.includes(String(chat_id));
}

/**
 * Atende uma mensagem do Telegram.
 * @param {any} mensagem
 * @param {Ambiente} env
 * @returns {Promise<void>}
 */
export async function atender(mensagem, env) {
  const chat_id = mensagem.chat.id;
  /** @param {string} text @param {object} [extra] */
  const responder = (text, extra = {}) => telegram(env, 'sendMessage', { chat_id, text, link_preview_options: { is_disabled: true }, ...extra });
  try {
    if (!permitido(chat_id, env)) {
      // Bots são públicos. Quem não está na lista só descobre o próprio número, sem gastar a cota de IA.
      if (env.TELEGRAM_CHAT_ID) {
        if (mensagem.chat.type === 'private' && /^\/(start|id)\b/.test(mensagem.text ?? '')) {
          await responder(`Este bot é particular. Para usar, envie este número a quem cuida dele: ${chat_id}`);
        }
      } else await responder(`O número desta conversa é ${chat_id}. Cadastre-o na Cloudflare como TELEGRAM_CHAT_ID para eu começar a responder.`);
      return;
    }
    const audio = mensagem.voice ?? mensagem.audio;
    if (!audio && (!mensagem.text || mensagem.text.startsWith('/'))) return void await responder(AJUDA);
    await telegram(env, 'sendChatAction', { chat_id, action: 'typing' }).catch(() => {});
    const [texto, indice] = await Promise.all([
      audio ? etapa('transcrição', transcrever(audio, env)) : mensagem.text,
      etapa('índice', carregarIndice(env.DADOS_URL)),
    ]);
    const pedido = await interpretar(texto.slice(0, 500), indice.dolar, env);
    const resultado = await etapa('busca', procurar(pedido, indice, env.DADOS_URL));
    await responder(escrever(texto, pedido, resultado, indice), { parse_mode: 'HTML' });
  } catch (erro) {
    const motivo = String(erro instanceof Error ? erro.message : erro).replaceAll(env.TELEGRAM_BOT_TOKEN || '\0', '***').slice(0, 300);
    console.error('atender:', motivo);
    const dono = String(chat_id) === env.TELEGRAM_CHAT_ID?.trim(); // detalhes técnicos só interessam a quem cuida do bot
    await responder(erro instanceof Aviso ? erro.message : `Não consegui consultar agora. Tente de novo em alguns minutos ou escreva o produto em texto.${dono ? `\n\nMotivo técnico: ${motivo}` : ''}`)
      .catch((e) => console.error(e.message));
  }
}

export default {
  /**
   * @param {Request} request
   * @param {Ambiente} env
   * @param {{ waitUntil: (p: Promise<unknown>) => void }} ctx
   * @returns {Promise<Response>}
   */
  async fetch(request, env, ctx) {
    const { pathname, origin } = new URL(request.url);
    if (!env.TELEGRAM_BOT_TOKEN) return new Response('Falta cadastrar o segredo TELEGRAM_BOT_TOKEN na Cloudflare.', { status: 503 });
    const senha = await senhaDoAviso(env.TELEGRAM_BOT_TOKEN);

    if (request.method === 'GET' && pathname === '/ligar') {
      // Pode ser aberto por qualquer um sem risco: só repete a ligação deste bot com este mesmo endereço.
      try {
        await telegram(env, 'setWebhook', { url: `${origin}/telegram`, secret_token: senha, allowed_updates: ['message'], max_connections: 5 });
        return new Response('Pronto! O bot está ligado. Envie uma mensagem para ele no Telegram.');
      } catch (erro) {
        console.error(erro instanceof Error ? erro.message : erro);
        return new Response('O Telegram recusou. Confira o TELEGRAM_BOT_TOKEN na Cloudflare e abra esta página de novo.', { status: 502 });
      }
    }
    if (request.method === 'POST' && pathname === '/telegram') {
      if (request.headers.get('x-telegram-bot-api-secret-token') !== senha) return new Response(null, { status: 403 });
      const { message } = await request.json();
      // Responde na hora e trabalha depois: se demorasse, o Telegram mandaria a mesma mensagem de novo.
      if (message) ctx.waitUntil(atender(message, env));
      return new Response('ok');
    }
    return new Response('Bot de preços. Para ligar, abra /ligar.', { status: pathname === '/' ? 200 : 404 });
  },
};
