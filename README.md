# Central Financeira Valência

Central de controle de contas a pagar da Transportadora Valência. Trabalha **ao lado do SSW**: importa as contas,
acompanha cada uma até o pagamento confirmado pelo banco e avisa as pessoas certas, com antecedência, até que a conta
esteja resolvida.

> **Regra de ouro do sistema:** a central **não movimenta dinheiro, não autoriza pagamentos no banco e não altera dados
> bancários de fornecedores sozinha**. Ela organiza, lembra, confere e registra. Quem paga continua sendo o financeiro,
> no internet banking.

- Manual de uso para o financeiro: [docs/manual-do-usuario.md](docs/manual-do-usuario.md)
- Planejamento aprovado (pesquisa, arquitetura, roadmap): documento "Central Financeira Valência — Planejamento"

---

## O que é real e o que é simulado neste MVP

| Parte | Situação | Observação |
|---|---|---|
| Cadastro, aprovação, programação e baixa de contas | **Real** | Regras de segregação, alçadas, conferência dupla e evidência obrigatória |
| Lembretes, escalonamento, feriados e alertas | **Real** | Rodam no `worker`, mesmo sem ninguém com a central aberta |
| Importação de planilha exportada do SSW (Excel/CSV) | **Real** | Caminho oficial do MVP. Não duplica, detecta alterações e divergências |
| Relatório de Despesas do SSW (ssw0099, .sswweb) | **Real** (formato conferido com arquivo real) | Fonte principal: vencimento, parcelas e situação de cada parcela. A leitura confere a soma com os totais do próprio relatório |
| Relatório 677 do SSW (.sswweb) | **Real** (formato conferido com arquivo real) | Sem vencimento no arquivo: os lançamentos entram numa fila para informar o vencimento |
| Sincronização automática com o SSW | **SIMULADA** | Não encontramos API pública de contas a pagar do SSW. O simulador demonstra o comportamento (inclusive falhas) e vem **desligado** na instalação de produção |
| Retorno CNAB 240 (Bradesco) e extrato OFX (qualquer banco: Bradesco, Inter, Sicoob, Sicredi) | **Real** (leitura de arquivo) | Layout e códigos de ocorrência conferidos com o manual Multipag 240 do Bradesco (segmentos A, J, N e O). O Inter não publica retorno CNAB de pagamentos para conta PJ: confirme pagamentos do Inter pelo OFX ou comprovante. Teste com um retorno real antes de usar em produção |
| Gerador de arquivos bancários de teste | **FICTÍCIO** | Só aparece com `DEMO=true` |
| API bancária (Bradesco/Inter) | Fase 2 | Somente leitura (extrato e comprovantes), depois de contratada com cada banco |
| E-mail | Real com SMTP; **SIMULADO** sem SMTP | Sem `SMTP_HOST`, os e-mails ficam visíveis em *Saúde do sistema* |
| WhatsApp e push | Fase 2 | WhatsApp só pela API oficial (Meta Cloud API) |
| Dados de demonstração | **FICTÍCIOS** | Nenhum fornecedor, CNPJ, pessoa ou valor é real |

### O que o SSW oferece (conferido em 17/12/2026 com o acesso da Valência)

A lista de WebAPIs e webservices do SSW da Valência **não tem nenhum serviço de contas a pagar**:

- *WebApi para realizar consultas gerais* (Consultas Genéricas): só `consultaClientes`, `consultaCep` e `consultaPrazo`.
  Exige token (`/api/generateToken`) e o programa EDI "ssw2173" cadastrado para o CNPJ. Não serve para despesas.
- *Envio de Faturas Emitidas / Liquidadas / Canceladas*: são faturas de frete (contas **a receber**), não a pagar.
- Os demais são rastreamento, coleta, cotação, CT-e, ocorrências, etiquetas e abastecimento.

Por isso a importação de planilha exportada do SSW continua sendo o caminho principal.

### Relatório de Despesas do SSW (ssw0099)

É o arquivo principal. Em *Integração SSW › Importar*, escolha o `.sswweb` do "RELATORIO DE DESPESAS". É um relatório
de largura fixa (ISO-8859-1, com quebras de página e resumos no fim), com **uma linha por parcela** (`1234-01` =
lançamento 1234, parcela 01): evento, histórico, fornecedor, nota, valor, **vencimento**, previsão de pagamento,
unidade e **situação** (PEND, LIQU, CANC). A parcela liquidada traz uma segunda linha com banco, agência, conta, forma de
liquidação, data do extrato e se foi conciliada. O que a central faz:

- **confere a leitura com os totais do próprio relatório** (pendente, liquidado e total de despesas). Se não bater
  (arquivo cortado ou layout mudou), recusa o arquivo inteiro e abre alerta;
- parcela **pendente** com fornecedor de verdade vira conta (`GRU-12345-01`), no fluxo normal de alçadas e avisos;
- pendente que **venceu antes da data escolhida** (padrão: 30 dias atrás) não vira conta: entra numa lista de
  divergências e num alerta, para alguém dar baixa no SSW ou lançar na central;
- pendente com **CPF/CNPJ genérico** (`DIVERSOS`) não vira conta sozinha: vai para a fila do 677 já com o vencimento;
- parcela **liquidada e conciliada** de uma conta aberta na central dá baixa nela, com banco e data do extrato como
  evidência e registro na auditoria. Dá para desligar em *Configurações › Parâmetros*; desligado, só avisa;
- parcela **cancelada** de conta aberta só avisa (cancelar é decisão de alguém);
- parcela paga ou cancelada que nunca esteve na central fica só como histórico (não cria conta);
- liga a fila do 677: lançamento que virou conta fica "virou conta"; o que o SSW mostra pago ou cancelado sai da fila;
- o nome do fornecedor vem cortado (11 letras) nesse relatório; o 677 completa o nome no cadastro.

Reimportar o mesmo arquivo não duplica nada; mudanças de valor ou vencimento no SSW atualizam a conta e aparecem como
divergência.

### Relatório 677 do SSW (produtos do contas a pagar)

Em *Integração SSW › Importar*, escolha o arquivo `.sswweb` exportado pela opção 677. O formato foi conferido com uma
exportação real (ISO-8859-1, separador `;`, uma linha por produto, datas `dd/mm/aa`). O que a central faz com ele:

- junta os produtos de cada lançamento (unidade + `NUM_LANCAMENTO`) e soma o valor;
- cadastra os fornecedores novos (nome e CNPJ/CPF; **nunca** dados bancários);
- liga o lançamento a uma conta que já exista na central (mesmo número do SSW, ou mesmo fornecedor e nota fiscal);
- **não cria contas sozinho**, porque o 677 não traz vencimento, parcelas nem situação do pagamento. Os lançamentos
  incluídos a partir da data escolhida entram na fila *Integração SSW › Lançamentos*; os anteriores ficam no histórico.
  Na fila, alguém informa o vencimento (vira conta no fluxo normal) ou registra por que não precisa de conta. Lançamento
  parado na fila há mais de 3 dias vira alerta;
- a categoria escolhida para cada evento do SSW (ex.: `5409 - MANUTENCAO DE FROTA`) fica sugerida nas próximas vezes;
- lançamentos com CPF genérico no SSW (ex.: `111.111.111-11 DIVERSOS`) pedem o fornecedor de verdade ao virar conta.

### Empresas do grupo e filiais

A central separa as **empresas do grupo** (pessoas jurídicas) das **filiais** (estabelecimentos, cada um com seu CNPJ).
A instalação já cria a estrutura que o cadastro de unidades do SSW mostra:

| Empresa | Filial | Siglas no SSW |
|---|---|---|
| Transvalen | Transvalen Londrina | MTZ (matriz), LDA, FRT (frota) |
| Transvalen | Transvalen Maringá | MGA |
| Transvalen | Transvalen Guarulhos | GRU |
| Transdelta | Transdelta Londrina | MTB (matriz), LDB, FRB (frota) |
| Transdelta | Transdelta Maringá | MGB |
| Transdelta | Transdelta Guarulhos | SAO |
| CNL Transportes | CNL Guarulhos | CNL |
| CNL Transportes | CNL Londrina | CLO |

Siglas que compartilham o mesmo CNPJ no SSW (matriz, filial e frota) ficam na mesma filial. FEC (unidade fechada) e as
unidades de terceiros (VIP, JOR, CPX, CWB, NPI, RAF, RJO, EPN) não são filiais. Os CNPJs não vêm no código: em
*Cadastros › Filiais* a tela mostra o CNPJ que o relatório 677 informa para as siglas de cada filial e um botão
*Usar este CNPJ*. A importação liga cada lançamento à filial **pelo CNPJ do estabelecimento** (coluna `CNPJ_FILIAL`) e,
se a filial ainda não tiver CNPJ, pela sigla. Se a sigla estiver numa filial com outro CNPJ, o lançamento fica sem
filial e a importação registra a divergência. Ao salvar siglas ou CNPJ, os lançamentos que ainda não viraram conta são
religados na hora. Painel, calendário, contas e relatórios filtram por filial ou pela empresa inteira, e há o relatório
*Gastos por empresa do grupo*.

**Planilha com vencimento.** A listagem de despesas do SSW (opção 475, segundo outro projeto que integra com o SSW;
confirme no seu menu) é a candidata para gerar a planilha comum, que traz vencimento. Na coluna *Filial* dessa planilha
vale o nome da filial na central ou a sigla do SSW.
Se o suporte do SSW liberar uma exportação agendada (arquivo por e-mail ou SFTP), a central pode ler esse arquivo
automaticamente sem mudar o resto.

---

## Arquitetura em uma frase

Um site Next.js (telas e ações) e um **worker** Node (rotinas agendadas com pg-boss) que compartilham o mesmo
PostgreSQL. Se o worker parar, o site mostra uma faixa vermelha e abre alerta crítico; se o site cair, o worker continua
avisando por e-mail.

```
app/            telas (Next.js App Router) e rotas de API (relatórios, anexos, arquivos de teste)
components/     componentes de interface
lib/            regras de negócio (independentes das telas)
  dominio/      contas, aprovações, pagamentos, alertas, responsáveis
  integracoes/  SSW (planilha + simulador) e bancos (CNAB 240, OFX)
  notificacoes/ motor de lembretes e e-mail
  auth/         senha (argon2), 2FA (TOTP), sessões
worker/         processo das rotinas automáticas
prisma/         modelo de dados, migrações, seed de demonstração e instalação de produção
scripts/        backup e restauração
tests/          testes (inclui os 11 cenários obrigatórios)
```

Tecnologias: Next.js 16, React 19, TypeScript, Tailwind 4, PostgreSQL 16, Prisma 7, pg-boss, ECharts, ExcelJS, PDFKit,
argon2, otplib, Vitest.

---

## Instalação em produção (Docker)

Requisitos: um servidor Linux com Docker e Docker Compose, um domínio e um proxy HTTPS (Caddy ou Nginx) na frente.

1. Copie o projeto para o servidor e crie o arquivo de configuração:
   ```sh
   cp .env.example .env
   openssl rand -hex 32   # cole o resultado em APP_SECRET
   ```
   Preencha `POSTGRES_PASSWORD`, `APP_SECRET`, `APP_URL` e o SMTP. Deixe `DEMO="false"`.
   **Guarde uma cópia do `APP_SECRET` fora do servidor** (cofre de senhas): sem ele, o 2FA de todos precisa ser refeito.
2. Suba os serviços:
   ```sh
   docker compose up -d --build
   ```
   Sobem: `banco` (PostgreSQL), `migrar` (aplica as migrações e encerra), `app` (porta 3000, só em 127.0.0.1),
   `worker` (rotinas) e `backup` (diário).
3. Crie a empresa e o primeiro administrador (uma única vez, banco vazio, sem dados fictícios):
   ```sh
   docker compose run --rm \
     -e INIT_EMPRESA="Transportadora Valência" -e INIT_CNPJ="00.000.000/0001-00" \
     -e INIT_ADMIN_NOME="Seu Nome" -e INIT_ADMIN_EMAIL="voce@empresa.com.br" -e INIT_ADMIN_SENHA="UmaSenhaForte2026" \
     app npm run setup
   ```
   Isso cria as filiais Guarulhos, Londrina e Maringá, categorias, alçadas padrão (R$ 1 mil analista, R$ 20 mil gestor, R$ 100 mil diretoria) e os
   feriados nacionais, estaduais e municipais já conferidos de Guarulhos, Londrina e Maringá. No primeiro login o sistema exige ativar o 2FA.
4. Configure o proxy HTTPS apontando para `127.0.0.1:3000`. Exemplo com Caddy:
   ```
   financeiro.suaempresa.com.br {
     reverse_proxy 127.0.0.1:3000
   }
   ```
5. Primeiros passos na central (como administrador):
   - *Configurações › Usuários*: cadastre as pessoas e os perfis por filial.
   - *Cadastros › Filiais*: defina responsável e substituto padrão de cada filial. Uma unidade nova (outra cidade)
     entra em *Nova filial*, com UF e município, e passa a valer para feriados, permissões, avisos e relatórios.
   - *Cadastros › Feriados*: os feriados de Guarulhos (SP), Londrina e Maringá (PR) já vêm conferidos (fontes em
     `lib/feriados.ts`). Para uma cidade nova, cadastre os feriados dela aqui. Eles ficam "a conferir" até alguém confirmar.
   - *Cadastros › Contas recorrentes*: aluguel, energia, água, telefone, folha, tributos.
   - *Integração SSW*: baixe a planilha-modelo e faça a primeira importação.
   - *Saúde do sistema*: confira que todas as rotinas estão "Em dia".

### Monitoramento externo (recomendado)

Crie um check gratuito em um serviço como healthchecks.io e coloque a URL em `HEALTHCHECK_PING_URL`. O worker faz um
ping a cada execução; se ele parar (ou o servidor inteiro cair), **você é avisado por fora**, coisa que o próprio sistema
não consegue fazer quando está desligado.

---

## Desenvolvimento e demonstração (sem Docker)

Requisitos: Node 22+ e PostgreSQL 16+.

```sh
npm install
cp .env.example .env            # ajuste DATABASE_URL e APP_SECRET; para demonstração use DEMO="true"
npx prisma migrate deploy
npx prisma generate
npm run db:seed                 # APAGA tudo e cria dados FICTÍCIOS (só com DEMO=true)
npm run dev                     # site em http://localhost:3000
npm run worker                  # em outro terminal: rotinas automáticas
```

Usuários de demonstração (senha de todos: `Demo@Valencia2026`):

| E-mail | Perfil | Observação |
|---|---|---|
| ana.admin@valencia.exemplo | Administrador | 2FA obrigatório |
| carlos.diretoria@valencia.exemplo | Diretoria | 2FA obrigatório |
| fernanda.gestora@valencia.exemplo | Gestor financeiro | 2FA obrigatório |
| juliana.analista@valencia.exemplo | Analista | cobre as férias do Rafael |
| rafael.analista@valencia.exemplo | Analista | de férias |
| marcos.assistente@valencia.exemplo | Assistente | só Guarulhos |
| paula.assistente@valencia.invalid | Assistente | só Maringá; e-mail falha de propósito |
| roberto.consulta@valencia.exemplo | Consulta | só Londrina |
| silvia.auditoria@valencia.exemplo | Auditor | |

---

## Configuração

Todas as variáveis estão comentadas em [.env.example](.env.example). As regras do negócio (dias de lembrete,
escalonamento, limites, 2FA por perfil, alçadas) são configuradas **pela tela**, em *Configurações*, e cada mudança fica
na auditoria.

---

## Atualização

```sh
git pull
docker compose up -d --build     # o serviço "migrar" aplica as migrações novas antes de app e worker subirem
```

Antes de atualizar, rode um backup manual (`docker compose run --rm backup sh /scripts/backup.sh`). As migrações são
aplicadas com `prisma migrate deploy`, que nunca apaga dados sem uma migração explícita para isso.

---

## Manutenção

**Backups.** O serviço `backup` gera todo dia `backups/banco-*.dump` e `backups/anexos-*.tar.gz` e mantém 30 dias.
Cada execução fica registrada; se o backup falhar ou parar, *Saúde do sistema* mostra a rotina como atrasada e abre
alerta crítico. **Copie a pasta `backups/` para fora do servidor** (outro provedor, bucket ou disco), porque backup no
mesmo disco não protege contra perda do servidor.

**Restauração** (teste a cada 3 meses num banco separado):
```sh
createdb cfv_restaurado
DATABASE_URL=postgresql://cfv:SENHA@localhost:5432/cfv_restaurado sh scripts/restaurar.sh backups/banco-AAAAMMDD-HHMMSS.dump
```
Depois, entre na central apontando para o banco restaurado e use *Auditoria › Verificar a integridade*.

**Saúde.** *Saúde do sistema* mostra cada rotina, a última execução, erros, e-mails com falha e a caixa de saída
simulada. Comandos úteis:
```sh
docker compose ps
docker compose logs -f worker
docker compose restart worker
```

**Senha esquecida ou celular perdido.** Um administrador usa *Configurações › Usuários › Gerenciar › Redefinir acesso*
(nova senha e/ou zerar 2FA). As sessões abertas da pessoa são encerradas.

**Desligamento de funcionário.** *Configurações › Usuários › Desativar e transferir*: a central exige escolher quem
assume as contas abertas e as filiais da pessoa, e encerra as sessões dela.

**Troca do `APP_SECRET`.** Só se ele vazar. Todos precisarão reconfigurar o 2FA (o administrador zera o 2FA de cada um).

---

## Testes

```sh
npm test            # usa o banco cfv_test (TEST_DATABASE_URL), que é apagado e recriado
npm run typecheck
```

`tests/cenarios.test.ts` cobre os 11 cenários obrigatórios da especificação:

1. Conta próxima do vencimento (marco certo, sem duplicar; ler o aviso não resolve a conta)
2. Conta vencida (aviso diário, escalonamento para gestor e diretoria; só exceção formal cala)
3. Conta recorrente não cadastrada (alerta e fechamento automático quando é lançada)
4. Falha do SSW (alerta crítico com a última sincronização boa; importação manual continua)
5. Lançamento duplicado (bloqueio, justificativa obrigatória, reimportação sem duplicar)
6. Pagamento rejeitado pelo banco (volta para aprovada com alerta; agendado ≠ pago; pago exige evidência)
7. Responsável de férias (avisos vão para quem cobre)
8. Notificação não entregue (3 tentativas, alerta crítico, gestores avisados)
9. Vencimento em feriado (nacional e municipal, por regra da categoria)
10. Interrupção do servidor (sem rajada de avisos atrasados; rotina parada vira alerta; erro nunca é engolido)
11. Acesso não autorizado (auditado e alertado; segregação de funções; trilha de auditoria imutável)

`tests/regras.test.ts` cobre feriados, boleto, CNAB/OFX, permissões, planilha do SSW, CNPJ/CPF e o hash da auditoria.

---

## Segurança e LGPD

- Senhas com argon2id; bloqueio de 15 min após 5 tentativas erradas (com alerta).
- 2FA (TOTP) obrigatório para administrador, diretoria e gestor (configurável); segredo do 2FA criptografado (AES-256-GCM).
- Sessões no banco: expiram após 1 h sem uso e 12 h no máximo; podem ser encerradas pelo usuário ou pelo administrador.
- Permissões por perfil **e por filial**, verificadas no servidor em cada ação. Tentativa negada é auditada e vira alerta.
- Segregação: quem lança não aprova; ninguém aprova dois níveis da mesma conta; pagamentos acima do limite exigem
  conferência por outra pessoa; conta só vira paga com retorno bancário, extrato ou comprovante.
- Troca de dados bancários de fornecedor abre alerta crítico e exige confirmação por telefone.
- Trilha de auditoria **somente inclusão** (o banco recusa UPDATE/DELETE) e encadeada por hash (adulteração direta no
  banco é detectada em *Auditoria › Verificar a integridade*).
- Cabeçalhos de segurança (HSTS, X-Frame-Options, nosniff). Cookies httpOnly e `secure` em produção.
- LGPD: a central guarda dados de fornecedores (pessoas jurídicas, em sua maioria) e dos funcionários usuários. Base legal:
  execução de contrato e obrigação legal. Mantenha o servidor no Brasil quando possível, restrinja o acesso ao servidor,
  e defina com o jurídico o prazo de retenção (sugestão: 5 anos, prazo fiscal).

---

## Pensando em SaaS

O modelo já separa os dados por `empresaId` em todas as tabelas de negócio, as regras ficam em `lib/` (independentes da
tela) e a configuração é por empresa. Para vender a outras transportadoras faltam: cadastro self-service de empresas,
isolamento reforçado (Row Level Security no PostgreSQL), feriados por empresa, cobrança e um painel de operação.
