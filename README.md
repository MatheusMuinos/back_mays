# May’s Flowers API

Backend da floricultura. Requer Node.js 24.13 ou superior e usa o SQLite integrado ao Node.

## Estrutura

- `src/server.mjs` inicia o servidor HTTP e encaminha as requisições.
- `src/routes/` reúne as rotas públicas e administrativas.
- `src/services/` contém as regras de pedido, autenticação e contas.
- `src/db/` concentra a conexão SQLite, as consultas e o catálogo inicial em `seeds/catalog.json`.
- `src/http/` concentra as respostas JSON e validações compartilhadas.
- `scripts/` contém os comandos de operação e configuração da conta proprietária.
- `data/` guarda o banco local e fica fora do Git.

## Iniciar

```powershell
npm.cmd start
```

Por padrão a API escuta em `http://127.0.0.1:3000`. O banco é criado em `data/mays.sqlite`. Para escolher outro local, defina `MAYS_DB`. As opções de execução incluem `PORT`, `HOST` e `MAYS_ORIGINS` (origens do front, separadas por vírgula, para acesso direto à API).

## Configuração da loja

Todas as variáveis estão comentadas em `.env.example`. As principais:

- **Dados da loja** (`MAYS_STORE_NAME`, `MAYS_LEGAL_NAME`, `MAYS_CNPJ`, `MAYS_PHONE`, `MAYS_WHATSAPP`, `MAYS_STORE_EMAIL`, `MAYS_ADDRESS`, `MAYS_HOURS`, `MAYS_INSTAGRAM`): aparecem no rodapé, nas páginas legais, no contato e no acompanhamento do pedido, por meio de `GET /api/store`.
- **Pagamento** (`MAYS_PIX_KEY`, `MAYS_PAYMENT_NOTE`): mostrados ao cliente depois do pedido. O pagamento ainda é combinado com a loja; não há gateway integrado.
- **E-mails** (`MAYS_SMTP_URL`, `MAYS_MAIL_FROM`, `MAYS_MAIL_TO`): a loja recebe um aviso a cada pedido e mensagem, e o cliente recebe a confirmação do pedido. Sem `MAYS_SMTP_URL` os avisos ficam desligados. Com `MAYS_SMTP_URL=json` o e-mail só é registrado no log (útil para testar).
- **Entrega por CEP:** cadastre faixas de CEP e taxas em **Entrega** no painel. Com ao menos uma região ativa, o site calcula o frete (`GET /api/shipping?zip=`) e recusa CEPs fora das regiões. Sem regiões, o frete fica "a combinar". Quando duas faixas cobrem o mesmo CEP, vale a mais estreita.
- **Fotos:** o painel envia as imagens para `MAYS_UPLOADS` (padrão: pasta `uploads` ao lado do banco), servidas em `/api/uploads/`. Só aceita JPEG, PNG e WebP, conferidos pelo conteúdo, com limite de 4 MB.
- **Backup:** `npm.cmd run backup` grava uma cópia consistente do banco em `backups/` e mantém as 14 mais recentes (`MAYS_BACKUP_KEEP`). Com `MAYS_AUTO_BACKUP=1` o servidor faz isso ao iniciar e a cada 24 horas. Copie também a pasta de imagens e leve os backups para fora do servidor.
- **Limites:** pedidos (20) e mensagens (10) por cliente a cada 10 minutos. Atrás de um proxy, use `MAYS_TRUST_PROXY=1`. O login admite 5 erros por e-mail e 30 por origem a cada 5 minutos.
- **SEO:** `GET /api/sitemap.xml` e `/api/robots.txt` usam `MAYS_PUBLIC_URL`. O front os publica em `/sitemap.xml` e `/robots.txt`.

## Testes

```powershell
npm.cmd test
```

Os testes sobem a API com um banco temporário e cobrem pedidos, frete, e-mails, login, upload, troca de senha, limites e backup.

## Catálogo

Use a aba Catálogo no painel para alterar os produtos e enviar as fotos. Também é possível usar um caminho da pasta `public` do front ou uma URL HTTPS. O catálogo inicial contém produtos, valores e imagens ilustrativos.

## Operação

```powershell
npm.cmd run manage -- orders
npm.cmd run manage -- order <codigo>
npm.cmd run manage -- order <codigo> processing
npm.cmd run manage -- messages
npm.cmd run manage -- message <codigo>
```

Use o mesmo `MAYS_DB` da API ao rodar esses comandos. Os estados aceitos são `pending`, `processing`, `shipped`, `delivered` e `cancelled`. A consulta pública por código mostra status, data e subtotal. Os dados de contato e de entrega ficam no banco.

O pedido começa como solicitação. A loja consulta a fila local, fala com o cliente para confirmar a disponibilidade, o frete e o pagamento, e atualiza o estado. Mensagens de contato entram na fila local. Em produção, use armazenamento persistente com acesso restrito e sirva o site por HTTPS com proxy de `/api`. Configure o catálogo, a área de entrega, o atendimento e as políticas da loja antes de publicar.

## Painel da loja

Crie a primeira conta administrativa pelo terminal na pasta `back_mays`:

```powershell
npm.cmd run admin:owner -- seu@email.com "Seu nome"
```

Digite e confirme uma senha de pelo menos 8 caracteres. A senha fica oculta no terminal. Para redefini-la, execute o mesmo comando com o e-mail da conta proprietária. A troca encerra as sessões dessa conta. Use o mesmo `MAYS_DB` da API.

Com o front e a API ligados, acesse `http://localhost:5173/admin` e entre por e-mail e senha. O proprietário opera a loja e pode cadastrar operadores, redefinir suas senhas ou desativar acessos em **Usuários**. Operadores podem trabalhar com pedidos, mensagens e produtos. Cada conta tem suas próprias sessões. A versão anterior usava uma senha compartilhada. A atualização exige a criação da conta proprietária e preserva os pedidos, mensagens e produtos do banco atual.

O catálogo de exemplo é importado uma vez por produto para o SQLite. As alterações no painel valem imediatamente para a loja. As imagens e os preços demonstrativos devem ser revisados antes de publicar.

Em produção, mantenha o painel e `/api` no mesmo domínio HTTPS. Configure `MAYS_ORIGINS` com a origem pública exata, como `https://sua-loja.com.br`, e `NODE_ENV=production` no backend para exigir HTTPS no cookie.

## Backend para uma loja publicada na Vercel

Hospede o backend em um serviço Node que ofereça disco persistente. A Vercel encaminha `/api/*` a esse serviço. Como exemplo, no Render, crie um Web Service para o repositório `back_mays` e selecione um plano que permita anexar disco persistente.

| Campo | Valor |
| --- | --- |
| Runtime | Node |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |
| Mount Path do disco | `/var/data` |
| `NODE_VERSION` | `>=24.13.0 <25` |
| `HOST` | `0.0.0.0` |
| `NODE_ENV` | `production` |
| `MAYS_DB` | `/var/data/mays.sqlite` |
| `MAYS_ORIGINS` | Origem HTTPS da loja na Vercel, sem barra no final |

Use a porta fornecida pelo serviço na variável `PORT`. Confirme que o disco foi anexado antes de receber pedidos. A URL HTTPS do serviço vai em `MAYS_API_ORIGIN` na Vercel. Depois do deploy do front, use a sua URL final em `MAYS_ORIGINS` no backend.

Para uma instalação nova, abra o terminal do serviço e rode `npm run admin:owner -- seu@email.com "Seu nome"`. Use o `MAYS_DB` configurado para o servidor. O banco local pode ser migrado por backup se houver dados reais a preservar. Mantenha os arquivos de banco e os backups fora do Git.
