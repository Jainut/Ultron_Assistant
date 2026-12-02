# P6E — Outlook Mail

## Implementado

- `MicrosoftMailProvider` implementa o mesmo `MailProvider` já usado pelo Gmail.
- Lista e pesquisa mensagens, lê email e conversa, marca como lido, cria
  rascunho e envia somente após a confirmação central de `mail.send`.
- A busca usa `$search` do Microsoft Graph para texto, remetente e assunto. Os
  filtros de não lidos e data também são verificados localmente quando uma
  combinação do Graph não é segura.
- Corpos são solicitados como texto com `Prefer: outlook.body-content-type`.
  Assunto, remetente, corpo, preview e cabeçalhos permanecem marcados como dados
  externos não confiáveis.
- Respostas encadeadas usam `createReply`, atualizam o rascunho e só depois podem
  usar o endpoint de envio. O ID do rascunho é preservado como evidência do
  aceite do Graph.
- Paginação só aceita links HTTPS de `graph.microsoft.com/v1.0`.

## Seleção de provider

Cada domínio continua independente:

```cmd
set "ULTRON_MAIL_PROVIDER=google"
set "ULTRON_TASK_PROVIDER=microsoft"
set "ULTRON_CALENDAR_PROVIDER=microsoft"
```

Com os dois Client IDs presentes, essa é a composição padrão. Se apenas o
Client ID Microsoft existir, Outlook Mail, To Do e Calendar são selecionados.
Escolher Outlook Mail explicitamente usa `ULTRON_MAIL_PROVIDER=microsoft`.

O OAuth solicita apenas os scopes dos domínios Microsoft ativos, além dos scopes
extras configurados pelo usuário. Outlook Mail utiliza `Mail.ReadWrite` para
leitura, marcação e rascunhos, e `Mail.Send` para envio.

## Segurança e confiabilidade

- Construir o runtime não lê tokens, não acessa a rede e não abre o navegador.
- Tokens continuam cifrados no `SecretStore` DPAPI já existente.
- Leitura GET pode usar o retry limitado do cliente compartilhado; criação,
  alteração e envio nunca são repetidos automaticamente.
- `mail.send` continua exigindo confirmação explícita e informa apenas que o
  provider aceitou o envio.
- Conteúdo de email nunca concede capabilities nem escolhe novas tools.
- A paginação e todos os IDs são validados antes da chamada de rede.

## Referências oficiais

- [Listar mensagens](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0)
- [Pesquisar mensagens](https://learn.microsoft.com/en-us/graph/search-query-parameter)
- [Ler mensagem](https://learn.microsoft.com/en-us/graph/api/message-get?view=graph-rest-1.0)
- [Atualizar mensagem](https://learn.microsoft.com/en-us/graph/api/message-update?view=graph-rest-1.0)
- [Criar rascunho](https://learn.microsoft.com/en-us/graph/api/user-post-messages?view=graph-rest-1.0)
- [Criar resposta em rascunho](https://learn.microsoft.com/en-us/graph/api/message-createreply?view=graph-rest-1.0)
- [Enviar rascunho](https://learn.microsoft.com/en-us/graph/api/message-send?view=graph-rest-1.0)
- [Permissões do Graph](https://learn.microsoft.com/en-us/graph/permissions-reference)

## Validação

Os testes usam transporte HTTP simulado e não acessam uma conta real. Cobrem
lista, busca, envelope `untrusted`, corpo em texto, thread, marcação como lido,
rascunho novo, rascunho de resposta, confirmação de envio, paginação segura,
scopes e seleção híbrida de providers.

## Pendente

- Latência e paginação precisam ser medidas em uma caixa Outlook real quando o
  usuário optar por conectá-la.
- Anexos e pastas personalizadas ainda não fazem parte do contrato `MailProvider`.
- A primeira automação composta persistente sobre os providers foi entregue na
  [P6F](P6_PERSISTENT_COMPOSITE_AUTOMATION.md): email correspondente cria uma
  tarefa vinculada e publica uma notificação, sem executar conteúdo externo.
