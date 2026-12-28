"""Monta o índice de busca do bot de voz em public/data/busca/.

O catálogo tem centenas de milhares de produtos e o bot só dispõe de 10 ms de processador por mensagem.
Por isso a parte pesada é feita aqui, no GitHub, e o bot baixa apenas os pedaços de que precisa:

    indice.json           versão, dólar, quantidades (o bot lê primeiro)
    <versão>/p<n>.bin     palavra -> números dos produtos que a contêm
    <versão>/precos.bin   preço de cada produto, em ordem (float32)
    <versão>/i<n>.json    os produtos, em blocos

O número do produto é a posição dele na lista, dos vendidos em mais lojas para os menos.
Uso: python indice_busca.py (só biblioteca padrão)
"""
import json
import re
import shutil
import sys
import unicodedata
from array import array
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

RAIZ = Path(__file__).resolve().parent
DADOS = RAIZ / "public" / "data"
SITE = "https://www.comprasparaguai.com.br"
POR_BLOCO = 100  # produtos em cada i<n>.json
POR_PARTE = 50  # palavras em cada p<n>.bin, em média
MAX_PARTES = 1024
Produto = dict[str, Any]


def termos(texto: str) -> list[str]:
    """Separa em palavras de busca. Precisa dar o mesmo resultado que termos() em bot/busca.js
    (os dois são testados com bot/casos_termos.json)."""
    texto = "".join(c for c in unicodedata.normalize("NFD", texto) if not unicodedata.category(c).startswith("M"))
    texto = " ".join(re.split(r"[^a-z0-9]+", texto.lower())).strip()
    texto = re.sub(r"\b(\d+) ?(?:gb|gigas?|gigabytes?)\b", r"\1gb", texto)
    texto = re.sub(r"\b(\d+) ?(?:tb|teras?|terabytes?)\b", r"\1tb", texto)
    texto = re.sub(r"\b(\d+) ?(?:ml|mls|mililitros?)\b", r"\1ml", texto)
    texto = re.sub(r"\b(\d+) ?(?:hz|hertz)\b", r"\1hz", texto)
    return list(dict.fromkeys(texto.split()))


def parte_de(palavra: str, partes: int) -> int:
    """Diz em qual p<n>.bin a palavra está (FNV-1a de 32 bits, igual ao bot)."""
    h = 0x811C9DC5
    for byte in palavra.encode("ascii"):
        h = (h ^ byte) * 0x01000193 & 0xFFFFFFFF
    return h % partes


def abrir(caminho: Path) -> dict[str, Any]:
    """Lê um JSON; arquivo que ainda não existe vale como vazio."""
    try:
        return json.loads(caminho.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def juntar(dados: Path) -> list[Produto]:
    """Junta catálogo e acompanhados. O acompanhado vale mais: é lido a cada 6 horas."""
    produtos: dict[str, Produto] = {}
    indice = abrir(dados / "catalogo" / "indice.json")
    for grupo in indice.get("grupos", {}).values():
        for slug in grupo:
            arquivo = abrir(dados / "catalogo" / f"{slug}.json")
            lido_em = indice["categorias"].get(slug, {}).get("lido_em")
            for linha in arquivo.get("itens", []):
                i = dict(zip(arquivo["colunas"], linha))
                produtos[i["link"]] = {
                    "nome": i["nome"], "preco": i["preco"], "ofertas": i["ofertas"], "loja": i["loja"],
                    "link": i["link"], "lido_em": lido_em,
                }
    for p in abrir(dados / "database.json").get("products", []):
        ofertas = [o for o in p["offers"] if o["in_stock"] and o["price_usd"]]
        link = p["source_url"].removeprefix(SITE)
        if not ofertas:
            produtos.pop(link, None)  # a leitura mais nova diz que acabou em todas as lojas
            continue
        melhor = min(ofertas, key=lambda o: o["price_usd"])
        produtos[link] = {
            "nome": p["name"], "preco": melhor["price_usd"], "ofertas": len(ofertas), "loja": melhor["store_name"],
            "link": link, "lido_em": melhor["last_seen_utc"],
        }
    return sorted(produtos.values(), key=lambda p: (-p["ofertas"], p["preco"], p["link"]))


def binario(tipo: str, valores: list[Any]) -> bytes:
    """Números de 4 bytes em little-endian, como o bot espera."""
    numeros = array(tipo, valores)
    assert numeros.itemsize == 4
    if sys.byteorder == "big":
        numeros.byteswap()
    return numeros.tobytes()


def montar(dados: Path, agora: datetime) -> dict[str, Any]:
    """Grava o índice inteiro e devolve o conteúdo de indice.json."""
    produtos = juntar(dados)
    listas: dict[str, list[int]] = {}
    for n, p in enumerate(produtos):
        # A categoria fica de fora: "HD e SSD" faria a busca por SSD trazer HDs. O nome já começa pelo tipo.
        for palavra in termos(f"{p['nome']} {p['loja']}"):
            listas.setdefault(palavra, []).append(n)

    destino = dados / "busca"
    shutil.rmtree(destino, ignore_errors=True)
    # A versão no endereço impede o bot de misturar arquivos de duas publicações.
    versao = agora.strftime("%Y%m%d%H%M%S")
    pasta = destino / versao
    pasta.mkdir(parents=True)

    partes = max(1, min(MAX_PARTES, len(listas) // POR_PARTE))
    conteudo: list[list[str]] = [[] for _ in range(partes)]
    for palavra in listas:
        conteudo[parte_de(palavra, partes)].append(palavra)
    for n, palavras in enumerate(conteudo):
        # Formato: tamanho do cabeçalho (4 bytes), cabeçalho {palavra: [início, quantidade]}, números.
        cabecalho, numeros = {}, []
        for palavra in palavras:
            cabecalho[palavra] = [len(numeros), len(listas[palavra])]
            numeros += listas[palavra]
        texto = json.dumps(cabecalho, separators=(",", ":")).encode("ascii")
        texto += b" " * (-len(texto) % 4)  # os números precisam começar em múltiplo de 4
        (pasta / f"p{n}.bin").write_bytes(len(texto).to_bytes(4, "little") + texto + binario("I", numeros))

    (pasta / "precos.bin").write_bytes(binario("f", [p["preco"] for p in produtos]))
    for inicio in range(0, len(produtos), POR_BLOCO):
        bloco = [[p[c] for c in ("nome", "preco", "ofertas", "loja", "link", "lido_em")]
                 for p in produtos[inicio:inicio + POR_BLOCO]]
        (pasta / f"i{inicio // POR_BLOCO}.json").write_text(
            json.dumps(bloco, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    cambio = abrir(dados / "database.json").get("meta", {}).get("exchange_rate") or {}
    categorias = abrir(dados / "catalogo" / "indice.json").get("categorias", {})
    indice = {
        "versao": versao, "total": len(produtos), "partes": partes, "por_bloco": POR_BLOCO, "site": SITE,
        "dolar": cambio.get("commercial_brl"),
        "catalogo_lido": any(c.get("lido_em") for c in categorias.values()),
    }
    (destino / "indice.json").write_text(json.dumps(indice), encoding="utf-8")
    return indice


if __name__ == "__main__":
    resumo = montar(DADOS, datetime.now(timezone.utc))
    print(f"Índice de busca: {resumo['total']} produtos em {resumo['partes']} partes")
