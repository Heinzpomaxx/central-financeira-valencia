# Manual de uso — Central Financeira Valência

Este manual é para quem usa a central no dia a dia. A instalação e a manutenção estão no [README](../README.md).

## A ideia em 30 segundos

Toda conta a pagar entra na central (pelo SSW ou digitada), ganha um **responsável** e um **substituto**, passa pela
**aprovação** quando o valor exige, e é acompanhada até o **banco confirmar o pagamento**. Até lá, a central avisa, e
avisa cada vez mais alto: primeiro o responsável, depois o gestor, depois a diretoria.

Três coisas que a central **nunca** faz:
- pagar ou agendar pagamento no banco;
- trocar a conta bancária de um fornecedor por conta própria;
- considerar uma conta paga só porque alguém leu o aviso.

## Situações de uma conta

| Situação | O que significa | Quem age |
|---|---|---|
| Aguardando aprovação | O valor exige aprovação (alçada) | Aprovador da alçada |
| Aprovada | Pode ser programada | Financeiro |
| Programada | Data e banco definidos na central | Financeiro (enviar ao banco) |
| Aguardando confirmação | Enviada ou agendada no banco, **ainda não paga** | Banco (retorno) ou financeiro (comprovante) |
| Paga | Confirmada por retorno bancário, extrato ou comprovante conferido | — |
| Em contestação | Cobrança questionada ou aprovação recusada | Responsável |
| Cancelada | Não será paga (motivo registrado) | — |

O prazo aparece à parte: **a vencer**, **vence hoje** ou **vencida**. O "pagar até" já considera fim de semana e
feriados (nacional, estadual e municipal da filial) conforme a regra da categoria: tributos antecipam, boletos
costumam poder ir para o próximo dia útil.

## Rotina diária sugerida

**Analista ou assistente (manhã)**
1. *Minhas pendências*: o que vence hoje e nos próximos dias, o que está vencido e o que espera você.
2. *Integração SSW*: importe a planilha de contas a pagar exportada do SSW. Revise as divergências.
3. *Alertas*: trate os críticos primeiro.

**Analista (ao pagar)**
1. Na conta, clique em *Programar pagamento* (data e banco). A central gera um **código** (o "seu número").
2. No internet banking, faça o pagamento ou a remessa **usando esse código no campo "seu número"** quando o banco permitir.
3. Na central, marque *Enviado ao banco*.
4. No dia seguinte, importe o **retorno CNAB** ou o **extrato OFX** em *Bancos e conciliação*. Pagamentos confirmados
   viram "Paga" sozinhos; rejeitados voltam para "Aprovada" com alerta crítico.
5. Sem arquivo do banco, anexe o **comprovante** e confirme manualmente. Acima de R$ 5.000 (configurável), outra pessoa
   precisa conferir.

**Gestor (fim do dia)**
1. *Aprovações*: o que está esperando você.
2. *Painel*: concentração de pagamentos nos próximos dias, vencidas, pontualidade.
3. *Bancos*: pagamentos com data passada e sem confirmação.

## Avisos e escalonamento

- Lembretes ao responsável em 30, 15, 7, 3 e 1 dia antes e no dia (configurável em *Configurações › Lembretes e limites*).
- Vencida: aviso **todo dia** ao responsável; a partir de 1 dia de atraso, ao gestor; a partir de 3 dias, à diretoria.
- Se o responsável está de férias (registradas em *Configurações › Férias e ausências*), os avisos vão para quem cobre.
- Se nenhum responsável está disponível, os avisos vão ao gestor e abre-se um alerta.
- Se o e-mail de alguém falhar 3 vezes, abre-se alerta crítico e os gestores recebem o aviso.
- **Ler ou dar ciência não encerra nada.** Os avisos só param com pagamento confirmado, cancelamento ou uma
  **exceção formal** (com motivo, registrada por gestor ou diretoria).

## Alertas que a central levanta sozinha

| Alerta | Exemplo |
|---|---|
| Conta recorrente não lançada | Energia de Maringá não apareceu até o dia 5 |
| Valor fora do padrão | Conta 50% acima da média das últimas 6 contas do mesmo fornecedor e categoria |
| Possível duplicidade | Mesmo fornecedor e documento, ou mesmo valor com vencimento próximo |
| Pagamento rejeitado | Retorno do banco com ocorrência de erro |
| Pagamento sem confirmação | Data programada passou e o banco não confirmou |
| Sem responsável / sem documento | Conta órfã ou sem boleto/nota anexada |
| Dados bancários alterados | Fornecedor mudou de conta (golpe mais comum: confirme por telefone) |
| Concentração de pagamentos | Dia com mais de R$ 50 mil (configurável) a pagar |
| Falha ou ausência de importação do SSW | Nenhuma importação até as 10 h de um dia útil |
| Rotina automática parada | Lembretes, detecções ou backup sem rodar |
| Acesso não autorizado | Alguém tentou uma ação fora do seu perfil |

Alertas fecham sozinhos quando a causa desaparece. Fechar à mão exige descrever o que foi feito.

## Importação do SSW

1. No SSW, gere o relatório de contas a pagar e exporte em Excel ou CSV.
2. Em *Integração SSW*, envie o arquivo. Use a **planilha-modelo** para ver as colunas reconhecidas (nomes parecidos
   também funcionam, como "Favorecido" no lugar de "Fornecedor").
3. Reimportar não duplica: o ID do lançamento no SSW identifica cada conta.
4. Mudanças feitas no SSW (valor, vencimento) atualizam a conta e aparecem como divergência. Se o valor mudar depois
   da aprovação, a conta volta para aprovação.
5. "Liquidado" no SSW **não** marca a conta como paga na central: isso exige o banco ou o comprovante.

## Perfis

| Perfil | Pode |
|---|---|
| Administrador | Tudo, inclusive usuários |
| Diretoria | Ver, aprovar, conferir, autorizar exceções, auditoria |
| Gestor financeiro | Operar, aprovar, configurar regras e cadastros |
| Analista financeiro | Lançar, aprovar até a alçada de analista, programar e confirmar pagamentos, conciliar |
| Assistente financeiro | Lançar, editar, programar, importar do SSW |
| Usuário de consulta | Ver contas e relatórios |
| Auditor | Ver contas, relatórios e auditoria |

Cada perfil pode valer para todas as filiais ou só para uma.

## Relatórios

Em *Relatórios*: pagas no período (no prazo e em atraso), vencidas, juros e multas, por fornecedor, por filial, por
centro de custo, evolução mensal, previsão de 90 dias, eficiência por responsável, aprovações e alterações. Todos
exportam para Excel, CSV e PDF. A lista de contas exporta com os filtros da tela.

## Perguntas frequentes

**Paguei, mas a conta continua "Aguardando confirmação".** Importe o retorno ou o extrato do banco, ou anexe o
comprovante e confirme. A central só dá baixa com evidência.

**Recebo aviso de uma conta que não é minha.** Você pode ser o substituto, estar cobrindo férias de alguém, ou ser
gestor recebendo um escalonamento. O próprio aviso diz o motivo.

**Esqueci a senha ou perdi o celular do 2FA.** Peça a um administrador para redefinir seu acesso.

**A faixa vermelha no topo apareceu.** Alguma rotina automática parou. Avise a TI; o detalhe está em *Saúde do sistema*.
