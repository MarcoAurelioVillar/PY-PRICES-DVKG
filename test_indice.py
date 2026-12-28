"""Testes sem internet. Uso: python test_indice.py"""
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

import indice_busca as b

AGORA = datetime(2026, 1, 10, 12, tzinfo=timezone.utc)
COLUNAS = ["link", "nome", "preco", "foto", "ofertas", "loja", "anterior", "mudou_em", "minimo"]


def oferta(loja, preco, tem=True):
    return {"store_name": loja, "price_usd": preco, "in_stock": tem, "last_seen_utc": "2026-01-10T10:00:00+00:00"}


class Testes(unittest.TestCase):
    def setUp(self):
        self.pasta = tempfile.TemporaryDirectory()
        self.addCleanup(self.pasta.cleanup)
        self.dados = Path(self.pasta.name)

    def gravar(self, nome, conteudo):
        caminho = self.dados / nome
        caminho.parent.mkdir(exist_ok=True)
        caminho.write_text(json.dumps(conteudo), encoding="utf-8")

    def test_termos_iguais_aos_do_bot(self):
        casos = json.loads((b.RAIZ / "bot" / "casos_termos.json").read_text(encoding="utf-8"))
        for texto, esperado in casos:
            self.assertEqual(b.termos(texto), esperado, texto)

    def test_parte_e_fnv1a(self):
        self.assertEqual(b.parte_de("a", 1 << 32), 0xE40C292C)  # valor oficial do algoritmo

    def test_junta_e_ordena(self):
        self.gravar("catalogo/indice.json", {"grupos": {"TVs": {"tv": "TVs"}}, "categorias": {"tv": {"lido_em": "2026-01-09T00:00:00+00:00"}}})
        self.gravar("catalogo/tv.json", {"colunas": COLUNAS, "itens": [
            ["/a_1/", "TV A", 100, "", 1, "Nissei", None, None, 100],
            ["/b_2/", "TV B", 300, "", 9, "", None, None, 300],
            ["/c_3/", "TV C", 50, "", 5, "", None, None, 50]]})
        self.gravar("database.json", {"meta": {"exchange_rate": {"commercial_brl": 5.5}}, "products": [
            {"name": "TV B", "source_url": b.SITE + "/b_2/", "offers": [oferta("X", 290), oferta("Y", 280), oferta("Z", 10, False)]},
            {"name": "TV C", "source_url": b.SITE + "/c_3/", "offers": [oferta("X", 40, False)]}]})
        produtos = b.juntar(self.dados)
        self.assertEqual([(p["link"], p["preco"], p["loja"]) for p in produtos], [("/b_2/", 280, "Y"), ("/a_1/", 100, "Nissei")])
        indice = b.montar(self.dados, AGORA)
        self.assertEqual((indice["total"], indice["dolar"], indice["catalogo_lido"]), (2, 5.5, True))

    def test_sem_catalogo_ainda(self):
        self.gravar("database.json", {"meta": {}, "products": []})
        indice = b.montar(self.dados, AGORA)
        self.assertEqual((indice["total"], indice["dolar"], indice["catalogo_lido"]), (0, None, False))
        self.assertTrue((self.dados / "busca" / indice["versao"] / "p0.bin").exists())


if __name__ == "__main__":
    unittest.main()
