# wa-painel-mg2

Conector WhatsApp do Painel de Facilities MG2 (Shopee SOC-MG2).
Conecta um WhatsApp como aparelho vinculado e expõe uma API mínima, protegida por chave (`API_KEY`), que o painel usa para avisar no grupo de manutenção cada OM nova criada a partir de uma SS.

Rotas (todas com o cabeçalho `x-api-key`, menos `/healthz`): `GET /status`, `GET /grupos`, `POST /enviar {grupo, texto}`, `GET /backup`, `POST /restaurar {blob}`, `POST /sair`.
A sessão é guardada criptografada (AES-256-GCM) pelo painel, para sobreviver aos reinícios do plano grátis do Render.
