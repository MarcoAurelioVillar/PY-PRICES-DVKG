// Busca no índice publicado no site por indice_busca.py. Baixa só os pedaços necessários.

/**
 * @typedef {object} Indice
 * @property {string} versao Pasta dos arquivos desta publicação.
 * @property {number} total Quantidade de produtos.
 * @property {number} partes Quantidade de arquivos p<n>.bin.
 * @property {number} por_bloco Produtos em cada arquivo i<n>.json.
 * @property {string} site Endereço do Compras Paraguai.
 * @property {number|null} dolar Dólar comercial em reais.
 * @property {boolean} catalogo_lido Falso enquanto a primeira leitura do catálogo não termina.
 */
/**
 * @typedef {object} Produto
 * @property {string} nome
 * @property {number} preco Menor preço, em dólar.
 * @property {number} ofertas Quantidade de lojas.
 * @property {string} loja Loja do menor preço, quando conhecida.
 * @property {string} link Caminho da página no Compras Paraguai.
 * @property {string|null} lido_em Data da leitura (ISO 8601).
 */
/**
 * @typedef {object} Pedido
 * @property {string} busca Palavras do produto.
 * @property {number|null} maximo Preço máximo, em dólar.
 * @property {boolean} maisBarato Ordenar do menor preço para o maior.
 */
/**
 * @typedef {object} Resultado
 * @property {Produto[]} produtos Os primeiros da lista.
 * @property {number} total Quantos produtos combinam.
 * @property {boolean} parcial Verdadeiro se nenhum produto tem todas as palavras.
 * @property {string[]} desconhecidas Palavras que não existem em nenhum produto.
 */

const MAX_TERMOS = 8; // cada um é um arquivo a baixar; o plano gratuito permite 50 acessos por mensagem
export const POR_RESPOSTA = 5;
// Quem pede "iPhone 17 Pro" não quer o Pro Max nem um recondicionado: se não foram ditas, estas palavras vão para o fim da lista.
const OUTRAS_VERSOES = ['max', 'plus', 'ultra', 'mini', 'lite', 'recondicionado', 'swap'];

/**
 * Separa em palavras de busca. Precisa dar o mesmo resultado que termos() em indice_busca.py.
 * @param {string} texto
 * @returns {string[]}
 */
export function termos(texto) {
  const limpo = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/\b(\d+) ?(?:gb|gigas?|gigabytes?)\b/g, '$1gb')
    .replace(/\b(\d+) ?(?:tb|teras?|terabytes?)\b/g, '$1tb')
    .replace(/\b(\d+) ?(?:ml|mls|mililitros?)\b/g, '$1ml')
    .replace(/\b(\d+) ?(?:hz|hertz)\b/g, '$1hz');
  return [...new Set(limpo.split(' ').filter(Boolean))];
}

/**
 * Diz em qual p<n>.bin a palavra está (FNV-1a de 32 bits, igual ao indice_busca.py).
 * @param {string} palavra
 * @param {number} partes
 * @returns {number}
 */
export function parteDe(palavra, partes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < palavra.length; i++) h = Math.imul(h ^ palavra.charCodeAt(i), 0x01000193);
  return (h >>> 0) % partes;
}

/**
 * Lê de um p<n>.bin a lista de produtos de uma palavra.
 * @param {ArrayBuffer} arquivo
 * @param {string} palavra
 * @returns {Uint32Array} Números em ordem crescente; vazio se a palavra não existe.
 */
function lerLista(arquivo, palavra) {
  const tamanho = new DataView(arquivo).getUint32(0, true);
  const cabecalho = JSON.parse(new TextDecoder().decode(new Uint8Array(arquivo, 4, tamanho)));
  if (!Object.hasOwn(cabecalho, palavra)) return new Uint32Array();
  const [inicio, quantidade] = cabecalho[palavra];
  return new Uint32Array(arquivo, 4 + tamanho + inicio * 4, quantidade);
}

/**
 * Números presentes nas duas listas, que estão em ordem crescente.
 * Procura cada número da lista curta na longa por busca binária: a longa pode ter mais de 100 mil itens.
 * @param {ArrayLike<number>} curta
 * @param {ArrayLike<number>} longa
 * @returns {number[]}
 */
function cruzar(curta, longa) {
  const comuns = [];
  for (let i = 0, j = 0; i < curta.length && j < longa.length; i++) {
    const n = curta[i];
    let passo = 1;
    while (j + passo < longa.length && longa[j + passo] < n) passo *= 2; // salta até passar do número
    let fim = Math.min(j + passo, longa.length);
    while (j < fim) { const meio = (j + fim) >>> 1; if (longa[meio] < n) j = meio + 1; else fim = meio; }
    if (longa[j] === n) comuns.push(n);
  }
  return comuns;
}

/**
 * Produtos com o maior número de palavras em comum, para quando nenhum tem todas.
 * @param {Uint32Array[]} listas
 * @param {number} total
 * @returns {number[]}
 */
function maisParecidos(listas, total) {
  const pontos = new Uint8Array(total);
  let melhor = 0;
  for (const lista of listas) for (const n of lista) if (++pontos[n] > melhor) melhor = pontos[n];
  const achados = [];
  for (let n = 0; n < total; n++) if (pontos[n] === melhor) achados.push(n);
  return achados;
}

/**
 * @param {string} base Endereço da pasta data/busca do site.
 * @param {typeof fetch} buscar
 * @returns {Promise<Indice>}
 */
export async function carregarIndice(base, buscar = fetch) {
  // O número no endereço muda a cada minuto: evita receber um índice antigo, que aponta para arquivos já apagados.
  const r = await buscar(`${base}/indice.json?t=${Math.floor(Date.now() / 60000)}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`índice de busca: erro ${r.status}`);
  return r.json();
}

/**
 * @param {Pedido} pedido
 * @param {Indice} indice
 * @param {string} base Endereço da pasta data/busca do site.
 * @param {typeof fetch} buscar
 * @returns {Promise<Resultado>}
 */
export async function procurar(pedido, indice, base, buscar = fetch) {
  /** @param {string} nome */
  const baixar = async (nome) => {
    const r = await buscar(`${base}/${indice.versao}/${nome}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${nome}: erro ${r.status}`);
    return r;
  };
  const palavras = termos(pedido.busca).slice(0, MAX_TERMOS);
  const versoes = palavras.length ? OUTRAS_VERSOES.filter((v) => !palavras.includes(v)) : [];
  const partes = new Map([...palavras, ...versoes].map((p) => [parteDe(p, indice.partes), /** @type {ArrayBuffer|null} */ (null)]));
  await Promise.all([...partes.keys()].map(async (n) => partes.set(n, await (await baixar(`p${n}.bin`)).arrayBuffer())));

  /** @param {string} p */
  const listaDe = (p) => lerLista(/** @type {ArrayBuffer} */ (partes.get(parteDe(p, indice.partes))), p);
  const desconhecidas = [], listas = [];
  for (const p of palavras) {
    const lista = listaDe(p);
    if (lista.length) listas.push(lista); else desconhecidas.push(p);
  }
  if (!listas.length) return { produtos: [], total: 0, parcial: false, desconhecidas };

  listas.sort((a, b) => a.length - b.length); // começar pela palavra mais rara poupa contas
  /** @type {ArrayLike<number>} */
  let comuns = listas[0];
  for (const lista of listas.slice(1)) comuns = cruzar(comuns, lista);
  const parcial = !comuns.length;
  let achados = parcial ? maisParecidos(listas, indice.total) : Array.from(comuns);

  const outras = new Set(versoes.flatMap((v) => cruzar(achados, listaDe(v))));

  if (pedido.maximo || pedido.maisBarato) {
    const precos = new Float32Array(await (await baixar('precos.bin')).arrayBuffer());
    if (pedido.maximo) { const maximo = pedido.maximo; achados = achados.filter((n) => precos[n] <= maximo); }
    if (pedido.maisBarato) achados.sort((a, b) => precos[a] - precos[b]);
  }

  if (outras.size) achados = [...achados.filter((n) => !outras.has(n)), ...achados.filter((n) => outras.has(n))];

  const primeiros = achados.slice(0, POR_RESPOSTA);
  const blocos = new Map(primeiros.map((n) => [Math.floor(n / indice.por_bloco), /** @type {any[][]} */ ([])]));
  await Promise.all([...blocos.keys()].map(async (b) => blocos.set(b, await (await baixar(`i${b}.json`)).json())));
  const produtos = primeiros.map((n) => {
    const [nome, preco, ofertas, loja, link, lido_em] = /** @type {any[][]} */ (blocos.get(Math.floor(n / indice.por_bloco)))[n % indice.por_bloco];
    return { nome, preco, ofertas, loja, link, lido_em };
  });
  return { produtos, total: achados.length, parcial, desconhecidas };
}
