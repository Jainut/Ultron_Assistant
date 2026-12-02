# P6F — Automação composta persistente

Esta etapa amplia os monitores pessoais sem criar um agente autônomo genérico.
O primeiro fluxo composto permitido é explícito e limitado:

```text
novo email correspondente -> tarefa vinculada -> notificação
```

Exemplo pelo caminho rápido, sem depender da LLM:

```text
quando chegar um email do GitHub sobre workflow falhando,
crie uma tarefa para verificar o workflow amanhã e me avisa
```

O Ultron salva uma automação de intervalo no mesmo Automation Core já usado
pelos monitores anteriores. Depois de um restart, o job volta a pesquisar apenas
mensagens recebidas a partir da criação da regra.

## Compatibilidade

- `automation.createEmailWatch` permanece com o schema e as capabilities
  anteriores (`automation.write` e `mail.read`).
- A composição usa a nova `automation.createEmailTaskWatch`, que também exige
  `tasks.write`.
- Ambas persistem a action interna `mail.watch`; monitores já salvos continuam
  válidos.
- Gmail/Google Tasks e Outlook Mail/Microsoft To Do usam os mesmos contratos de
  provider.

## Segurança e consistência

O título, as notas e o prazo da tarefa vêm somente da instrução do usuário.
Remetente, assunto, corpo e demais dados recebidos continuam marcados como
`untrusted` e não podem alterar o template nem autorizar outra tool.

Cada tarefa recebe uma referência `source` ao ID do email. Antes de criar uma
tarefa, o monitor procura essa referência no provider, inclusive entre tarefas
concluídas. Isso complementa o estado local persistente e evita duplicação no
caso crítico em que a tarefa foi criada, mas a publicação da notificação ou o
processo falhou antes do commit do monitor.

A ordem por mensagem é:

1. verificar se já existe tarefa vinculada;
2. criar a tarefa quando necessário;
3. publicar a notificação com chave de deduplicação;
4. persistir o email como processado.

Uma falha interrompe o fluxo antes de marcar a mensagem como concluída. O retry
reaproveita a tarefa já vinculada e tenta novamente somente o que faltou.
`AbortSignal` continua sendo propagado para Mail, Tasks e Notification Center.

## Limites atuais

- A regra cria uma tarefa de template fixo por email correspondente; conteúdo do
  email não é convertido em título, prazo ou instruções.
- O polling mínimo continua em 30 segundos.
- A deduplicação consulta a lista configurada do provider de tarefas. Uma lista
  diferente precisa ser indicada por `taskListId`.
- Automação persistente para escrever no calendário permanece fora desta etapa.
- Remover ou editar a regra usa as tools existentes do Automation Core.

A etapa seguinte, [P6G](P6_CALENDAR_APP_AUTOMATION.md), acrescenta a composição
persistente `evento próximo -> aplicativo`, mantendo o alvo executável como dado
explícito do usuário.

## Validação

Os testes cobrem parser pt-BR, preservação da regra antes do splitter de comandos,
persistência do template, prazo ISO absoluto, capabilities separadas, propagação
de cancelamento, criação da referência ao email e deduplicação após falha/restart.
O Microsoft To Do também valida a serialização segura de uma origem do Outlook.
