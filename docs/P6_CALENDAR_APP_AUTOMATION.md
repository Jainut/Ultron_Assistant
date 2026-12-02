# P6G — Agenda para aplicativo

Esta etapa adiciona uma automação persistente e limitada para preparar o
computador antes de eventos:

```text
evento próximo -> notificação opcional -> abrir aplicativo nomeado
```

Exemplos pelo Fast Router:

```text
me avisa quinze minutos antes das reuniões e abre o Teams
quando chegar perto da reunião, abra o Zoom
```

Na segunda forma, “perto” usa inicialmente 15 minutos e não publica uma
notificação, pois o usuário pediu somente a abertura. O intervalo pode ser
informado explicitamente.

## Compatibilidade e autorização

- `automation.createCalendarReminder` mantém o schema e as capabilities
  anteriores.
- A nova `automation.createCalendarAppReminder` adiciona
  `application.open` a `automation.write` e `calendar.read`.
- Ambas persistem a action interna `calendar.reminderScan`; lembretes já salvos
  continuam válidos e com a mesma chave de deduplicação.
- O Application Resolver existente continua responsável por localizar e abrir
  o programa. Nenhuma segunda lista de aplicativos foi criada.

O nome do aplicativo precisa estar explícito no comando do usuário. Título,
descrição, localização e participantes do calendário continuam dados externos
`untrusted` e nunca escolhem um executável. Por isso, “abra o aplicativo que eu
vou precisar” permanece ambíguo; “abra o Teams” é aceito.

## Retomada e estados

Para a composição, o monitor persiste separadamente as fases de notificação e
abertura. Se uma delas falhar, a próxima execução retoma apenas o que falta.
Regras diferentes não se suprimem por acidente: aplicativo e opção de notificar
fazem parte da chave da composição.

A abertura usa o status real da tool `open_application`. Sucesso significa que
o sistema aceitou a inicialização do processo; não é apresentado como prova de
que a interface do aplicativo terminou de carregar. `AbortSignal` é propagado
ao ToolRegistry, Application Resolver e processo de abertura.

## Limites atuais

- A regra se aplica aos eventos retornados pelo calendário configurado, com os
  mesmos filtros de cancelados e eventos de dia inteiro do lembrete existente.
- “Perto” usa 15 minutos quando não há duração explícita.
- Não há inferência do aplicativo a partir do conteúdo do evento.
- O polling mínimo permanece em 30 segundos.
- Criar um evento novo automaticamente a partir de um email continua fora deste
  fluxo; isso exige idempotência persistente também no provider de calendário.

## Validação

Os testes cobrem parsing pt-BR, preservação da regra antes do splitter, schema e
capabilities separados, persistência, deduplicação por fase, retomada depois de
falha e compatibilidade dos lembretes anteriores.
