# Tracker de preços do Paraguai

**Site:** https://marcoaureliovillar.github.io/PY-PRICES-DVKG/

Site que mostra o menor preço de cada produto nas lojas do Paraguai, em dólar e em real, com histórico e avisos.
Os preços vêm do [Compras Paraguai](https://www.comprasparaguai.com.br). O GitHub faz tudo sozinho e de graça: lê os preços a cada 6 horas, salva e atualiza o site.

## As duas abas
- **Catálogo:** todos os produtos das categorias escolhidas (perfumes, celulares, TVs, tablets, periféricos, peças de PC, roupas, tênis e acessórios). Lido 1 vez por dia; a leitura completa leva entre 1 e 5 horas, porque o robô respeita o limite de velocidade do site. Se parar no meio, continua de onde estava. Mostra o **menor preço** de cada produto; para ver todas as lojas, clique no nome.
- **Acompanhados:** os produtos escolhidos por você, com todas as lojas, gráfico e avisos. Lidos a cada 6 horas.

## Usar no PC
- **Ligar:** dois cliques em `abrir.bat`. Ele abre a tela (http://127.0.0.1:5010) e lê os acompanhados a cada 6 horas e o catálogo 1 vez por dia, enquanto a janela preta estiver aberta. Se ficou desligado por mais de 6 horas, lê assim que ligar.
- **Desligar:** feche a janela preta.
- **Ler os preços agora:** abra o PowerShell nesta pasta e rode `.venv\Scripts\python scraper.py` (cerca de 2 minutos).
- **Ler o catálogo agora:** `.venv\Scripts\python catalogo.py` (pula o que já foi lido nas últimas 20 horas). Só com o `abrir.bat` desligado, para não ler em dobro.
- **Rodar os testes:** `.venv\Scripts\python test_scraper.py` `.venv\Scripts\python test_catalogo.py` `.venv\Scripts\python test_indice.py`, `node test_tela.js` e `node test_bot.mjs` (estes dois precisam do Node instalado)

Instalar do zero em outro PC: `python -m venv .venv` e depois `.venv\Scripts\python -m pip install -r requirements.txt`.

## Escolher as categorias do catálogo
Edite `config/catalogo.json`. Cada categoria é `"endereço": "nome na tela"`. O endereço é o que vem depois de comprasparaguai.com.br na página da categoria (`/drone/` → `"drone"`).

## Escolher os produtos acompanhados
1. No site, marque **Acompanhar** nos produtos que quiser. Desmarque para tirar.
2. Toque em **Enviar**, na barra de baixo. O GitHub abre um pedido já preenchido.
3. Toque em **Create**. Em uns 5 minutos os produtos aparecem na aba Acompanhados.

- É preciso estar conectado no GitHub com a conta dona do repositório. Pedidos de outras pessoas são ignorados.
- A lista é uma só, para todos os aparelhos. O que foi marcado e ainda não foi enviado fica só naquele navegador.
- Tirar um produto apaga o histórico dele. O limite é de 200 itens.
- Quem faz a mudança é o `acompanhar.py`; a resposta aparece no próprio pedido, na aba Issues.

### Direto no arquivo (para pôr preço-alvo)
Edite `config/targets.json`. Cada item de `targets` é uma destas formas:

- **Por endereço:** `{ "category_id": "tvs", "product_url": "https://www.comprasparaguai.com.br/...", "target_usd": 300 }` (é o que o site cria)

- **Por busca:** `{ "category_id": "celulares", "search_term": "iphone 17 pro 256gb", "target_usd": 1000 }`
- **Por categoria do site:** `{ "category_id": "drones", "category_url": "https://www.comprasparaguai.com.br/drone/", "limit": 3 }`

Regras importantes:
- Todas as palavras da busca precisam estar no endereço do produto. Escreva como o site escreve e **confira o nome que apareceu na tela**: "redmi note 15 pro" pode trazer o "Pro Plus".
- O produto escolhido na primeira leitura fica fixo, para o histórico não misturar modelos. Para trocar, mude o texto da busca.
- `target_usd` (opcional) é o preço que dispara aviso. `category_id` precisa existir em `categories`.
- `favorite_stores` (opcional): códigos de lojas, por exemplo `["cellshop", "nissei"]`. Com isso preenchido, "voltou ao estoque" só avisa dessas lojas. O código é o fim do endereço da loja no site (`/lojas/cellshop/`).

As estrelas das lojas e o "Meu alvo" da tela ficam só no seu navegador. O robô que manda avisos **não enxerga** esses dois; ele usa o `targets.json`.

## Como roda na nuvem
O código fica em https://github.com/MarcoAurelioVillar/PY-PRICES-DVKG, em repositório **público** (é o que deixa tudo grátis). Qualquer pessoa pode ver o código, a lista de produtos e os preços-alvo, então nunca escreva senha, chave ou dado pessoal nos arquivos.

### Ligar pela primeira vez (cópia feita com fork)
O GitHub desliga os robôs, o site e os pedidos em toda cópia. Ligue uma vez só, nesta ordem:

1. **Robôs:** na aba Actions, aceite ligar os workflows. Se "Acompanhados" ou "Catálogo" aparecer desligado, abra e toque em **Enable workflow**.
2. **Site:** em Settings → Pages → **Source**, escolha **GitHub Actions**.
3. **Botão Enviar:** em Settings → General → Features, marque **Issues**.
4. **Primeira publicação:** em Actions → Acompanhados, toque em **Run workflow**. Faça o mesmo em Catálogo, que leva algumas horas.

### No dia a dia
- **Acompanhar:** aba [Actions](https://github.com/MarcoAurelioVillar/PY-PRICES-DVKG/actions). "Acompanhados" e "Catálogo" rodam sozinhos; o GitHub pode atrasar um pouco os horários.
- **Ler agora:** Actions → Acompanhados (ou Catálogo) → **Run workflow**.
- **Editar no PC:** rode `git pull` antes, porque o robô também salva no repositório. Depois de editar, envie com `git push`.
- **O ramo principal precisa ser o `main`:** os horários automáticos só funcionam no ramo principal.

Não precisa mais deixar o `abrir.bat` ligado.

## Avisos no Telegram ou Discord (opcional)
Em **Settings → Secrets and variables → Actions → New repository secret**, crie (nunca escreva esses valores nos arquivos):

| Nome | O que é |
|---|---|
| `DISCORD_WEBHOOK_URL` | Endereço criado em: canal do Discord → Editar → Integrações → Webhooks |
| `TELEGRAM_BOT_TOKEN` | Código que o @BotFather dá ao criar um bot |
| `TELEGRAM_CHAT_ID` | Número da sua conversa com o bot |

Avisa quando: o preço chega no `target_usd`, bate o menor valor em 30 dias, ou uma loja volta a ter estoque.

## Consultar preços por voz no Telegram (opcional)
Mande um áudio ou texto para o seu bot, como "quanto custa o iPhone 17 Pro de 256 gigas?" ou "perfume Lattafa até 30 dólares". Ele responde com até 5 produtos, preço em dólar e em real, loja e link. Produtos vendidos em mais lojas vêm primeiro; diga "mais barato" para ordenar por preço.

O bot roda no Cloudflare Workers, no plano gratuito, e só responde a você e às pessoas que você liberar. Tudo abaixo pode ser feito no navegador do celular. **Nunca escreva o token em arquivos, pedidos ou conversas.**

1. **Criar o bot:** no Telegram, abra o @BotFather, envie `/newbot` e siga as perguntas. Guarde o token.
2. **Publicar na Cloudflare:** no [painel](https://dash.cloudflare.com/?to=/:account/workers-and-pages), toque em **Create application** → **GitHub**, autorize e escolha este repositório. Preencha e salve:
   - nome do projeto: `py-prices-bot` (precisa ser exatamente este);
   - comando de deploy: `npx wrangler deploy` (já vem preenchido);
   - diretório raiz (*Root directory* ou *Path*, nas opções avançadas): `bot`
3. **Cadastrar o token:** no projeto criado, em **Settings → Variables and Secrets → Add**, tipo **Secret**, nome `TELEGRAM_BOT_TOKEN`, valor: o token. Toque em **Deploy**.
4. **Ligar:** abra o endereço do bot (termina em `.workers.dev`) com `/ligar` no fim. Deve aparecer "Pronto!".
5. **Liberar a sua conversa:** envie "oi" ao bot. Ele responde com um número. Cadastre-o como no passo 3, com o nome `TELEGRAM_CHAT_ID`.

Depois disso, mudanças na pasta `bot/` vão para a Cloudflare sozinhas. Para não gerar publicações à toa a cada leitura de preços, em **Settings → Build → Build watch paths**, deixe só `bot/*`. Se trocar o token, repita os passos 3 e 4.

**Liberar outras pessoas:**
1. A pessoa procura o bot no Telegram e envia `/start`. Ele responde com o número dela, que ela manda para você.
2. Cadastre, como no passo 3, o segredo `TELEGRAM_PERMITIDOS` com os números separados por vírgula, por exemplo `111111111, 222222222`. O seu continua em `TELEGRAM_CHAT_ID`.

Para incluir ou retirar alguém, grave a lista inteira de novo: a Cloudflare não mostra o valor de um segredo salvo, então guarde uma cópia. Os números precisam ser do tipo **Secret**; como **Text**, somem na publicação seguinte.

- **Limites gratuitos por dia (somando todas as pessoas):** 10 mil "neurônios" de IA. Uma pergunta de 10 segundos gasta cerca de 30, ou seja, umas 300 perguntas. Se acabarem, volta a funcionar às 21h (horário de Brasília).
- **Privacidade:** o áudio passa pelo Telegram e pela IA da Cloudflare. O bot não guarda áudios nem perguntas.
- **Se não responder:** veja **Logs**, no projeto da Cloudflare.

## O que é cada arquivo
| Arquivo | Para que serve |
|---|---|
| `scraper.py` | O robô que lê o site, compara com a leitura anterior e avisa |
| `catalogo.py` | O robô que lê as categorias inteiras |
| `acompanhar.py` | Muda a lista de acompanhados com o pedido enviado pelo site |
| `test_scraper.py`, `test_catalogo.py` | Testes dos robôs, sem internet |
| `config/catalogo.json` | Categorias do catálogo |
| `config/targets.json` | Sua lista de produtos acompanhados |
| `public/data/` | Os preços guardados (escrito pelos robôs; não editar) |
| `public/index.html`, `style.css`, `app.js`, `catalogo.js` | A tela |
| `test_tela.js` | Testes das contas da tela |
| `buscar_catalogo.sh`, `salvar_catalogo.sh` | Trazem e enviam o catálogo do ramo `dados` do GitHub |
| `indice_busca.py`, `test_indice.py` | Monta o índice que o bot consulta, a cada publicação do site |
| `bot/`, `test_bot.mjs` | O bot de voz do Telegram, que roda na Cloudflare |
| `.github/workflows/` | Os despertadores do GitHub: `scraper.yml` (acompanhados), `catalogo.yml` (catálogo), `acompanhar.yml` (muda a lista quando você envia) e `publicar.yml` (atualiza o site) |
| `local.py` | Roda tudo no PC: tela + leitura a cada 6 horas |
| `abrir.bat` | Atalho que liga o `local.py` e abre a tela |

## Bom saber
- **Onde ficam os dados na nuvem:** no próprio repositório. Os acompanhados ficam no ramo `main`; o catálogo fica num ramo separado, `dados`, que guarda só a versão mais nova.
- "Maior queda" e "Só os que baixaram" mostram mudanças dos últimos 7 dias.
- Nos campos de preço, `1.200` é mil e duzentos. Em "Meu dólar", `5.659` é cinco reais e sessenta e seis centavos.
- Se um aviso falhar no envio, ele vai na rodada seguinte.
- O dólar vem da AwesomeAPI. Se ela falhar, vem do Banco Central, que só tem o comercial; o turismo fica com o último valor e a data ao lado.
- Muitos produtos do catálogo são anúncio de uma loja só. Eles também podem ser acompanhados, mas mostram só aquela loja e o histórico começa do zero.
- O catálogo não manda avisos e não tem gráfico: guarda o preço antes da última mudança e o menor já visto.
- No catálogo, preços muito baixos podem ser erro de cadastro do site; não há filtro para eles ali.
- Mostra **uma oferta por loja**: a mais barata.
- A variação ▼/▲ compara com a **leitura anterior** (6 horas antes), então na maior parte do tempo mostra "sem mudança".
- Loja que some da página do produto conta como "indisponível".
- Se a leitura de um produto falhar, os dados anteriores ficam na tela com o selo **DADO ANTIGO**.
- Antes do início do acompanhamento, o histórico é o menor preço de cada mês segundo o site. Valores absurdos (menos da metade do normal) são descartados.
- Às vezes o site mistura outro produto na lista (já apareceu um controle de Xbox entre celulares). Por isso o robô ignora ofertas abaixo da metade do preço típico; uma promoção real tão grande também seria ignorada. Confirme antes de comprar.
- Se o site pedir calma (erro 429), o robô espera e fica mais lento. Se recusar o acesso (erro 403), ele **não tenta contornar**: registra o erro e mantém os dados antigos. O navegador reserva (Playwright) só entra se a página vier vazia.
- R$ é só a conversão do dólar, sem imposto nem frete.
