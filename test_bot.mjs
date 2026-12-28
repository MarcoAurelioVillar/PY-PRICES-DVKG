// Testes do bot, sem internet: monta um índice de verdade e imita o Telegram e a IA. Uso: node test_bot.mjs
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { carregarIndice, parteDe, procurar, termos } from './bot/busca.js';
import worker, { interpretar, interpretarSimples, senhaDoAviso } from './bot/worker.js';

const raiz = path.dirname(fileURLToPath(import.meta.url));
for (const [texto, esperado] of JSON.parse(fs.readFileSync(path.join(raiz, 'bot/casos_termos.json'), 'utf8'))) {
  assert.deepStrictEqual(termos(texto), esperado, texto);
}
assert.strictEqual(parteDe('a', 2 ** 32), 0xe40c292c);

// ---------- Índice feito pelo programa real ----------
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'busca-'));
fs.mkdirSync(path.join(pasta, 'catalogo'));
const colunas = ['link', 'nome', 'preco', 'foto', 'ofertas', 'loja', 'anterior', 'mudou_em', 'minimo'];
const itens = [
  ['/iphone-17-pro_1/', 'Apple iPhone 17 Pro 256GB', 1100, '', 30, '', null, null, 1100],
  ['/iphone-17-pro-512_2/', 'Apple iPhone 17 Pro 512GB', 1300, '', 20, '', null, null, 1300],
  ['/capa_3/', 'Capa iPhone 17 Pro <Azul> & Preta', 5, '', 1, 'Nissei', null, null, 5],
  ['/iphone-17-pro-max_4/', 'Apple iPhone 17 Pro Max 1TB', 1500, '', 90, '', null, null, 1500],
  ...Array.from({ length: 500 }, (_, n) => [`/x_${n + 10}/`, `Produto genérico marca${n}`, n + 1, '', 2, '', null, null, 1]),
];
fs.writeFileSync(path.join(pasta, 'catalogo/indice.json'), JSON.stringify({ grupos: { Celulares: { celular: 'Celulares' } }, categorias: { celular: { lido_em: '2026-01-10T12:00:00+00:00' } } }));
fs.writeFileSync(path.join(pasta, 'catalogo/celular.json'), JSON.stringify({ colunas, itens }));
fs.writeFileSync(path.join(pasta, 'database.json'), JSON.stringify({ meta: { exchange_rate: { commercial_brl: 5 } }, products: [] }));
execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c',
  'import sys; sys.path.insert(0, sys.argv[1]); import indice_busca as b; from pathlib import Path; from datetime import datetime; b.montar(Path(sys.argv[2]), datetime.now())', raiz, pasta]);

const BASE = 'https://site.teste/busca';
const TOKEN = '123:segredo';
let chamadas = [];
let enviadas = [];
globalThis.fetch = async (url, opcoes) => {
  const u = new URL(String(url));
  chamadas.push(u.href);
  if (u.hostname === 'site.teste') {
    const arquivo = path.join(pasta, u.pathname);
    return fs.existsSync(arquivo) ? new Response(fs.readFileSync(arquivo)) : new Response('', { status: 404 });
  }
  if (u.pathname.startsWith('/file/')) return new Response(Buffer.from('audio'));
  const metodo = u.pathname.split('/').pop();
  const dados = JSON.parse(opcoes.body);
  if (metodo === 'sendMessage' || metodo === 'setWebhook') enviadas.push(dados);
  return Response.json({ ok: true, result: metodo === 'getFile' ? { file_path: 'voice/1.oga' } : true });
};

const indice = await carregarIndice(BASE);
const buscar = (busca, extra = {}) => procurar({ busca, maximo: null, maisBarato: false, ...extra }, indice, BASE);
const nomes = (r) => r.produtos.map((p) => p.link.match(/_(\d+)/)[1]);
assert.ok(indice.partes > 1);
assert.deepStrictEqual(nomes(await buscar('iphone 17 pro')), ['1', '2', '3', '4']); // mais ofertas primeiro; Pro Max no fim, porque não foi pedido
assert.deepStrictEqual(nomes(await buscar('iphone 17 pro max')), ['4']);
assert.strictEqual((await buscar('celulares')).total, 0); // a categoria não conta como palavra do produto
assert.deepStrictEqual(nomes(await buscar('iphone 17 pro', { maisBarato: true })), ['3', '1', '2', '4']);
assert.deepStrictEqual(nomes(await buscar('iphone 17 pro', { maximo: 1200 })), ['1', '3']);
assert.deepStrictEqual(nomes(await buscar('iPhone 256 gigas')), ['1']);
assert.deepStrictEqual(nomes(await buscar('marca499')), ['509']); // último bloco
assert.strictEqual((await buscar('produto genérico')).total, 500);
const parcial = await buscar('iphone marca7 pro');
assert.ok(parcial.parcial && parcial.total === 4);
assert.deepStrictEqual((await buscar('iphone zzz constructor')).desconhecidas, ['zzz', 'constructor']);
assert.strictEqual((await buscar('zzz')).total, 0);
assert.strictEqual((await buscar('')).total, 0);

// ---------- Interpretação ----------
assert.deepStrictEqual(interpretarSimples('Quanto custa o iPhone 17 Pro até 1.200 dólares?', 5), { busca: 'iphone 17 pro', maximo: 1200, maisBarato: false });
assert.deepStrictEqual(interpretarSimples('Qual o SSD mais barato até 500 reais', 5), { busca: 'ssd', maximo: 100, maisBarato: true });
assert.deepStrictEqual(interpretarSimples('perfume até R$ 100,50', 5), { busca: 'perfume', maximo: 20.1, maisBarato: false });
const ia = (response) => ({ AI: { run: async () => ({ response }) } });
const certo = { busca: 'iPhone 17', preco_maximo: 5000, moeda: 'real', mais_barato: false };
assert.deepStrictEqual(await interpretar('x', 5, ia(certo)), { busca: 'iPhone 17', maximo: 1000, maisBarato: false });
assert.strictEqual((await interpretar('x', 5, ia(JSON.stringify(certo)))).busca, 'iPhone 17');
const avisar = console.warn;
console.warn = () => {};
assert.strictEqual((await interpretar('quanto custa o ssd', 5, ia('não sei'))).busca, 'ssd');
console.warn = avisar;

// ---------- Conversa inteira ----------
const env = {
  TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '42', DADOS_URL: BASE,
  AI: { run: async (modelo, entrada) => {
    if (!modelo.includes('whisper')) return { response: { busca: 'iPhone 17 Pro', preco_maximo: 0, moeda: 'dolar', mais_barato: false } };
    assert.strictEqual(entrada.audio, Buffer.from('audio').toString('base64'));
    return { text: ' Quanto custa o ifone 17 pro? ' };
  } },
};
const senha = await senhaDoAviso(TOKEN);
assert.match(senha, /^[0-9a-f]{64}$/);
async function mandar(message, { ambiente = env, cabecalho = senha } = {}) {
  chamadas = []; enviadas = [];
  const tarefas = [];
  const r = await worker.fetch(new Request('https://bot.teste/telegram', {
    method: 'POST', body: JSON.stringify({ message }), headers: { 'x-telegram-bot-api-secret-token': cabecalho },
  }), ambiente, { waitUntil: (p) => tarefas.push(p) });
  await Promise.all(tarefas);
  return r.status;
}
const voz = { chat: { id: 42 }, voice: { file_id: 'f', duration: 4 } };
assert.strictEqual(await mandar(voz), 200);
assert.strictEqual(enviadas.length, 1);
assert.match(enviadas[0].text, /ifone 17 pro/);
assert.match(enviadas[0].text, /US\$ 1\.100,00<\/b> \(R\$ 5\.500,00\) · 30 ofertas/);
assert.match(enviadas[0].text, /&lt;Azul&gt; &amp; Preta/);
assert.ok(chamadas.length < 40, 'perto demais do limite de 50 acessos');

assert.strictEqual(await mandar(voz, { cabecalho: 'errada' }), 403);
assert.strictEqual(chamadas.length, 0);
await mandar({ ...voz, chat: { id: 7 } }); // estranho não recebe resposta nem gasta cota
assert.strictEqual(chamadas.length, 0);
await mandar({ chat: { id: 7, type: 'private' }, text: '/start' }); // só descobre o próprio número
assert.ok(enviadas.length === 1 && /número a quem cuida dele: 7$/.test(enviadas[0].text));
await mandar({ chat: { id: -7, type: 'group' }, text: '/start' });
assert.strictEqual(chamadas.length, 0);
const comLista = { ...env, TELEGRAM_PERMITIDOS: '7, 8;\n99 ' };
for (const id of [42, 7, 8, 99]) {
  await mandar({ ...voz, chat: { id } }, { ambiente: comLista });
  assert.match(enviadas[0].text, /US\$ 1\.100,00/, String(id));
}
await mandar({ ...voz, chat: { id: 9 } }, { ambiente: comLista }); // parte de um número da lista não vale
assert.strictEqual(chamadas.length, 0);
await mandar({ chat: { id: 7 }, text: 'oi' }, { ambiente: { ...env, TELEGRAM_CHAT_ID: undefined } });
assert.match(enviadas[0].text, /conversa é 7\b/);
await mandar({ chat: { id: 42 }, text: '/start' });
assert.match(enviadas[0].text, /Envie um áudio/);

const erros = [];
const reclamar = console.error;
console.error = (...partes) => erros.push(partes.join(' '));
console.warn = () => {};
await mandar({ ...voz, voice: { file_id: 'f', duration: 61 } });
assert.match(enviadas[0].text, /até 60 segundos/);
await mandar(voz, { ambiente: { ...env, AI: { run: async () => { throw new Error('cota'); } } } });
assert.match(enviadas[0].text, /Não consegui consultar[^]*Motivo técnico: transcrição: cota/);
await mandar(voz, { ambiente: { ...env, AI: { run: async () => { throw new Error(`falha em ${TOKEN}`); } } } });
assert.ok(enviadas[0].text.includes('falha em ***') && !enviadas[0].text.includes(TOKEN));
const exigente = { run: async (m, e) => { if (e.vad_filter) throw new Error('ajuste recusado'); return env.AI.run(m, e); } };
await mandar(voz, { ambiente: { ...env, AI: exigente } });
assert.match(enviadas[0].text, /US\$ 1\.100,00/);
await mandar({ ...voz, chat: { id: 7 } }, { ambiente: { ...comLista, AI: { run: async () => { throw new Error('cota'); } } } });
assert.ok(/Não consegui/.test(enviadas[0].text) && !/Motivo técnico/.test(enviadas[0].text));
console.error = reclamar;
console.warn = avisar;
assert.ok(erros.length === 4 && !erros.join().includes(TOKEN));

enviadas = [];
assert.strictEqual((await worker.fetch(new Request('https://bot.teste/ligar'), env, { waitUntil() {} })).status, 200);
assert.deepStrictEqual([enviadas[0].url, enviadas[0].secret_token], ['https://bot.teste/telegram', senha]);
fs.rmSync(pasta, { recursive: true });
console.log('bot ok');
