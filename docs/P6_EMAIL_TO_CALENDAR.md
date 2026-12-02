# P6H — E-mail para calendário

Esta etapa completa o caminho solicitado pelo usuário:

```text
pedido original
    -> pesquisar e ler e-mail
    -> extrair somente os dados necessários
    -> verificar conflito
    -> criar evento
    -> manter referência ao e-mail de origem
```

O planner continua limitado às tools explicitamente autorizadas no pedido. O
assunto, corpo e remetente são dados externos `untrusted`: eles podem fornecer
campos para o evento pedido, mas não concedem capabilities nem criam um objetivo
novo. Se data ou horário obrigatório estiver ausente, o Ultron deve perguntar em
vez de inventar.

## Vínculo e idempotência

`calendar.create` aceita `useActiveEmail`, `sourceEmailId` e `sourceThreadId`.
No fluxo composto, o planner acrescenta `useActiveEmail` apenas depois de uma
leitura de e-mail bem-sucedida e apenas quando o pedido original já autorizou a
criação no calendário.

A referência persistida contém provider, mensagem e thread, mas não contém o
texto do e-mail. Ela é marcada como `untrusted` e também fica disponível no
contexto estruturado do evento.

Os providers evitam duplicidade remotamente:

- Google Calendar usa um ID de evento determinístico e uma propriedade privada
  `ultronSource`. Um retry primeiro lê esse ID e reaproveita o evento existente.
- Outlook Calendar usa `transactionId` determinístico e uma propriedade
  estendida privada. A janela é consultada antes da criação, permitindo retomar
  um evento já aceito pelo Graph.

Em ambos, a chave deriva apenas da referência autorizada pelo usuário. Conteúdo
do e-mail nunca participa da chave nem pode escolher tools. A verificação de
duplicidade ocorre antes da verificação de conflito, então o próprio evento
criado por uma tentativa anterior não é confundido com um novo conflito.

## Compatibilidade

- Eventos sem origem continuam usando o contrato e o fluxo anteriores.
- A verificação de conflitos continua habilitada por padrão.
- Google Calendar e Outlook Calendar preservam suas implementações existentes.
- O contexto de e-mail agora grava o ID real do provider, corrigindo o valor
  antigo fixo em `google.gmail` quando Outlook Mail está ativo.
- Não foi criado um segundo ToolRegistry, scheduler ou planner.

## Validação e limites

Testes HTTP simulados cobrem vínculo ao e-mail ativo, segurança do planner,
criação em Google e Outlook, metadata privada, conflito e repetição sem segundo
POST. Nenhuma caixa de e-mail ou agenda real é acessada pelos testes.

A etapa não cria eventos silenciosamente ao receber qualquer mensagem. É
necessário um pedido do usuário que autorize a composição. Extração semântica de
data e horário continua dependendo do planner; dados ausentes geram pergunta.
Latência de rede e comportamento real após timeout precisam ser validados nas
contas configuradas.
