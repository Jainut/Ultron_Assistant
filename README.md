# Ultron

Assistente pessoal com voz local via Whisper e Kokoro, raciocínio via Codex,
automação residencial e HUD em tempo real.

## Build e execução

Na raiz do projeto:

```cmd
npm run build
ultron.cmd
```

Para registrar `ultron` como comando global do npm:

```cmd
npm link
ultron
```

O comando reutiliza a instância aberta. Também é possível controlar o mesmo
processo sem carregar os modelos novamente:

```cmd
ultron status
ultron "liga a luz"
ultron hud
ultron stop
ultron restart
```

Texto enviado pelo CMD usa o mesmo contexto e as mesmas confirmações da voz.
O recebimento do comando não significa que a ação foi concluída. Detalhes e
limites estão em [P4: instância única e CLI](docs/P4_INSTANCE_CLI.md).

O HUD abre em `http://127.0.0.1:8787`. Para testar somente a interface:

```cmd
npm --prefix apps/core run hud
```

## Codex e comandos sem configuração adicional

O Ultron procura o executável `codex` no PATH e, no Windows, também localiza
o Codex Desktop instalado pela Microsoft Store. Ele reaproveita o login do
Codex. Entre pelo aplicativo desktop ou execute `codex login` se o CLI estiver
no PATH. Caminho e modelo são opcionais em `ultron.env.cmd` via
`ULTRON_CODEX_PATH` e `ULTRON_CODEX_MODEL`.

Horário, timers, aplicativos e comandos residenciais reconhecidos pelo roteador
continuam funcionando localmente. Use, por exemplo:

```text
Que aparelhos você encontrou na rede?
Quais aparelhos você encontrou?
Timer de cinco minutos
Daqui a quinze minutos, me lembra de tirar o pão
Cancela o timer
Está escuro aqui, pode ajustar a luz?
```

O inventário usa a descoberta da rede local e distingue identificação de controle
verificado. Alguns aparelhos exigem pareamento ou a configuração da integração
correspondente. Timers usam o scheduler e a caixa de avisos do Ultron e
sobrevivem a reinício. O aviso é entregue enquanto o Ultron estiver rodando,
inclusive após voltar a abrir o programa se o timer venceu durante a pausa.

O Codex precisa de internet para conversar ou interpretar pedidos complexos.
Nessas interações, o texto do pedido e os resultados necessários para respondê-lo
podem ser enviados ao Codex, inclusive conteúdo de e-mails ou notas quando a
ação solicitada depende deles. O Ultron valida e executa as ferramentas em seu
próprio registro. A migração usa o [protocolo do Codex App Server](https://developers.openai.com/codex/app-server/).

## Configuração local

Copie `ultron.env.example.cmd` para `ultron.env.cmd`. Esse arquivo é ignorado
pelo Git e pode definir modelo, microfone, voz e diagnósticos.

O perfil padrão preserva o comportamento e a voz originais:

- Whisper `large-v3-turbo-q5_0` quando instalado, com fallback automático para
  `medium` e depois `small`;
- Codex instalado e conectado para pedidos que exigem raciocínio;
- voz `pm_alex` em português, velocidade `0.96` e perfil metálico `ultron`;
- controle Tuya original da lâmpada;
- logs de desempenho ocultos, exceto quando `ULTRON_DEBUG=1`.

Na RX 6600, uma amostra sintética pt-BR de comandos do próprio Ultron teve WER
de 25,8% no `small`, 16,1% no `medium` e 3,2% no
`large-v3-turbo-q5_0`; a recuperação dos termos Ultron, Visual Studio Code,
Fakeboxd e Spotify foi 50%, 100% e 100%, respectivamente. É uma amostra curta e
não substitui gravações reais do usuário, mas justificou preferir o Turbo Q5
local: ele ocupa aproximadamente 573 MiB reportados pelo Vulkan, contra 1.533
MiB do `medium`, e foi mais rápido que o `medium` no fluxo persistente medido.
`ULTRON_WHISPER_MODEL` continua podendo fixar qualquer modelo explicitamente.

Para usar a voz seca, defina `ULTRON_TTS_PROFILE=clean` e
`ULTRON_TTS_PITCH_STEPS=0` em `ultron.env.cmd`. O perfil `ultron` combina
pitch de −2 semitons e uma camada de ressonância metálica. O primeiro trecho
de voz é sintetizado enquanto o Codex ainda escreve a resposta. O HUD separa
transcrição, primeiro texto da IA e início do áudio. O maxilar acompanha a
intensidade dos trechos reproduzidos, com o movimento desativado quando o
navegador solicita animação reduzida.

O capturador usa endpoint adaptativo de 280–400 ms e WebRTC VAD. Para recriar o
ambiente do microfone:

```cmd
services\speech-input\.venv\Scripts\python.exe -m pip install -r services\speech-input\requirements.txt
```

O Kokoro continua persistente e agora também reproduz WAVs no mesmo processo.
Isso elimina a abertura de um PowerShell por chunk; sistemas sem suporte a esse
protocolo continuam usando o player legado automaticamente. A voz `pm_alex` e a
velocidade foram preservadas; o pitch padrão é neutro para manter a fala clara.

Durante o playback, cada WAV também é enviado como referência privada ao
capturador. Antes de iniciar um barge-in, o microfone só descarta um bloco quando
correlação, atraso e energia residual indicam eco com alta confiança. Fala
diferente ou sobreposta continua passando; referência ausente ou inválida falha
aberta e preserva o comportamento anterior. Essa camada é um gate acústico
conservador, não um AEC adaptativo completo. O benchmark e os limites estão em
[`docs/P3_ACOUSTIC_ECHO_REFERENCE_VALIDATION.md`](docs/P3_ACOUSTIC_ECHO_REFERENCE_VALIDATION.md).

## Contas pessoais: Google e Microsoft 365

Gmail, Google Tasks e Google Calendar continuam disponíveis pelo OAuth 2.0
Desktop já existente, com PKCE e callback loopback em `127.0.0.1`. O Ultron
nunca abre o login durante o startup: ele só inicia a autorização quando você
diz `conecte minha conta Google`.

1. No Google Cloud, habilite Gmail API, Google Tasks API e Google Calendar API.
2. Crie um OAuth Client do tipo **Desktop app**.
3. Defina `ULTRON_GOOGLE_CLIENT_ID` no `ultron.env.cmd`. O client secret é
   opcional para esse fluxo e, se usado, fica apenas no arquivo local ignorado.
4. Inicie o Ultron e peça para conectar a conta Google.

O fluxo segue a documentação oficial de [OAuth para aplicativos Desktop com
PKCE e loopback](https://developers.google.com/identity/protocols/oauth2/native-app).

Outlook Mail, Microsoft To Do e Outlook Calendar usam Microsoft Graph, também
via OAuth Desktop com PKCE, sem nova dependência pesada. Para habilitar:

1. No Microsoft Entra, crie um registro de aplicativo que aceite a sua conta
   Microsoft (pessoal e/ou organizacional).
2. Em **Authentication**, adicione a plataforma **Mobile and desktop
   applications**, cadastre
   `http://localhost/oauth2/microsoft/callback` e habilite o fluxo de cliente
   público. Não é necessário client secret para o app público local.
3. Em **API permissions**, adicione as permissões delegadas do Microsoft Graph
   usadas pelos domínios desejados: `Mail.ReadWrite` e `Mail.Send` para email,
   `Tasks.ReadWrite` para tarefas e `Calendars.ReadWrite` para agenda.
4. Copie o **Application (client) ID** para
   `ULTRON_MICROSOFT_CLIENT_ID` no `ultron.env.cmd`.
5. Inicie o Ultron e diga `conecte minha conta Microsoft`.

Quando os Client IDs Google e Microsoft estão configurados juntos, Gmail fica
no Google e Tasks/Calendar passam a usar Microsoft To Do e Outlook Calendar por
padrão. Sem Google configurado, Outlook Mail atende o domínio de email.
`ULTRON_MAIL_PROVIDER`, `ULTRON_TASK_PROVIDER` e `ULTRON_CALENDAR_PROVIDER`
aceitam `google` ou `microsoft` para escolher cada domínio sem remover as
implementações anteriores.

Os tokens ficam cifrados pelo DPAPI `CurrentUser` em
`%LOCALAPPDATA%\Ultron\secrets.dpapi.json`; tokens e conteúdo remoto não são
gravados em logs nem enviados como instruções. A configuração e os limites do
Graph estão em [P6D: Microsoft To Do e Outlook Calendar](docs/P6_MICROSOFT_PROVIDERS.md)
e [P6E: Outlook Mail](docs/P6_OUTLOOK_MAIL.md).

Exemplos do caminho rápido:

```text
leia meus emails novos
procure o email que fala do processo seletivo
resuma esse email
crie uma tarefa para responder esse email amanhã
liste minhas tarefas de amanhã
o que tenho hoje?
marque uma reunião com João sexta às 15h
veja o email do processo seletivo e coloque a entrevista na minha agenda
```

Enviar email, excluir tarefa, cancelar evento e excluir automação exigem uma
confirmação explícita em outro turno. Um `sim` executa somente a ação pendente
da conversa atual; `não` ou `cancela` descarta a ação.

## Automações pessoais persistentes

O Automation Core salva agendas e monitores em `data/` e os recupera depois de
reiniciar o Ultron. O provider pessoal correspondente precisa estar configurado
antes de criar uma automação que dependa dele; caso contrário, o comando falha
sem deixar um job quebrado para trás.

```text
todo dia às 8 me diga meus compromissos e tarefas
quando eu ligar o computador, veja se chegou algum email importante
quando chegar um email do GitHub sobre workflow falhando, me avisa
quando chegar um email do GitHub sobre workflow falhando, crie uma tarefa para verificar o workflow amanhã e me avisa
me avisa quinze minutos antes das reuniões
me avisa quinze minutos antes das reuniões e abre o Teams
quando chegar perto da reunião, abra o Zoom
quais avisos pendentes eu tenho?
```

O Daily Briefing consulta Calendar, Tasks e Gmail em paralelo e continua útil
quando apenas uma fonte está temporariamente indisponível. Email Watch e
Calendar Reminder fazem polling em background, deduplicam eventos já avisados e
publicam no Notification Center persistente. Texto vindo de email ou calendário
é sempre marcado como dado externo não confiável: pode ser mostrado ou falado,
mas nunca vira instrução nem executa outra tool automaticamente.

O monitor composto de email pode criar uma tarefa de template fixo e vinculá-la
ao ID da mensagem antes de notificar. A referência persistida no provider evita
duplicar a tarefa após retry ou restart; nenhum texto recebido do email define a
ação. A tool antiga de monitor continua com as mesmas capabilities. Veja
[P6F: automação composta persistente](docs/P6_PERSISTENT_COMPOSITE_AUTOMATION.md).

Uma regra de agenda também pode abrir um aplicativo explicitamente nomeado
quando um evento entrar na janela configurada. O Application Resolver existente
é reutilizado, e o conteúdo externo do evento nunca escolhe o executável. A
notificação e a abertura possuem checkpoints próprios para retries. Veja
[P6G: agenda para aplicativo](docs/P6_CALENDAR_APP_AUTOMATION.md).

O planner também pode transformar um e-mail lido em evento quando o pedido do
usuário fornece ou autoriza extrair os dados necessários. O evento mantém a
referência externa da mensagem e os providers usam chaves remotas idempotentes,
evitando uma segunda criação após retry. Conflitos continuam sendo verificados
antes de um evento novo. Veja
[P6H: e-mail para calendário](docs/P6_EMAIL_TO_CALENDAR.md).

Briefings agendados e de inicialização consultam somente as fontes citadas no
pedido. Assim, uma verificação apenas de email não espera Calendar nem Tasks. O
gatilho de inicialização ocorre na próxima abertura real do Ultron; iniciar o
mesmo engine novamente por recuperação interna não duplica a execução. Esta
etapa não cadastra o Ultron no auto-start do Windows. Veja
[P6C: automação composta de inicialização](docs/P6_STARTUP_AUTOMATION.md).

## Caminho rápido e contexto

Comandos determinísticos não passam pela LLM. Horário, aplicativos, arquivos,
pastas e automação residencial usam o router local e mantêm contexto curto:

```text
liga a luz e deixa em 20%
um pouco mais quente
abre meu projeto Fakeboxd
entra no backend e abre no VS Code
lista o que tem aqui
```

Aplicativos são indexados em background pelo Menu Iniciar, PATH, App Paths do
Registry, Microsoft Store e Program Files. As aliases antigas em
`apps/core/config/config.ts` continuam válidas e têm precedência.

Os índices de aplicativos e arquivos agora são persistidos em `data/indexes/`,
com validade por fonte e atualização incremental. Um cache válido após reiniciar
não exige nova varredura; candidatos removidos são invalidados antes da abertura.
Veja [P4: índices persistentes](docs/P4_INDEXES.md).

Arquivos e pastas são procurados em Desktop, Documents, Downloads, Projects,
GitHub e OneDrive. Roots extras podem ser informados em `ULTRON_SEARCH_ROOTS`,
separados por ponto e vírgula. Não existem comandos rápidos destrutivos de
arquivo; criação, leitura, navegação e abertura são as operações liberadas.

## Interrupção de voz

O microfone permanece armado durante o playback com um threshold específico de
barge-in. Fala válida interrompe o áudio, esvazia a `SpeechQueue`, cancela a
síntese pendente e interrompe a resposta do Codex. Se o dispositivo configurado de
entrada não puder ser aberto, o capturador procura outro microfone real e evita
fontes de loopback como Mixagem Estéreo.

Com `ULTRON_DEBUG=1`, o terminal mostra intent, seleção e execução de tools,
resolução de aplicativos, primeiro token, primeiro chunk de TTS, playback e
tempo total. O modo normal continua conciso.

## Notas do Obsidian (opcional, somente leitura)

Defina `ULTRON_OBSIDIAN_VAULT` com o caminho absoluto do seu vault em
`ultron.env.cmd` e reinicie a instância. Não é preciso abrir o Obsidian.

```text
procure nas minhas notas sobre TypeScript
leia a nota Projetos/Ultron.md
resuma essa nota
mostra as conexões dessa nota
status do obsidian
```

Busca lexical, títulos, aliases, tags, properties, links e backlinks usam um
índice incremental em background. Somente o resumo passa pela LLM; os demais
comandos não dependem dela. A integração não escreve nas notas nem executa
instruções encontradas nelas. O cache local contém conteúdo das notas e deve
ser tratado como privado. Veja [configuração e limites](docs/OBSIDIAN_BRAIN.md)
e [validação da etapa P6A](docs/P6_OBSIDIAN_READ_ONLY.md).

## Planner multi-etapas

Pedidos determinísticos com várias ações continuam no Fast Router e executam
ramos independentes em paralelo. Se uma etapa contextual falhar, somente as suas
dependentes são bloqueadas; o Ultron não executa silenciosamente apenas a metade
reconhecida de um comando ambíguo.

Composições como estas também são suportadas de forma limitada e auditável:

```text
procure o email do contrato e crie uma tarefa com o prazo informado nele
veja o email do processo seletivo e coloque a entrevista na minha agenda
```

A busca inicial de email não precisa de uma inferência para ser selecionada. O
conteúdo encontrado continua sendo dado não confiável, e cada rodada só recebe as
tools autorizadas pelo pedido original. O planner tem limites de rodadas e ações,
propaga cancelamento do barge-in e nunca libera envio de email por causa do texto
recebido. Veja [arquitetura, testes e limites da P6B](docs/P6_MULTI_STEP_PLANNER.md).

## Automação residencial

O Ultron descobre automaticamente os aparelhos da rede local em background e
atualiza o inventário a cada cinco minutos. Um aparelho já conhecido pode ser
acionado usando o cache, sem aguardar uma nova varredura. São detectados SSDP/UPnP, mDNS,
Roku, Samsung, LG webOS, Android TV, TP-Link Kasa, Shelly, WLED e dispositivos
da conta Tuya já vinculada. O inventário interno fica em
`data/discovered-devices.json` e não precisa ser editado. Detectado não significa
controlável: identidade, capacidades, pareamento e confirmação ficam separados;
um IP reutilizado não herda autorização de outro aparelho.

`config/home.devices.json` continua opcional como fallback para Home Assistant
ou para equipamentos que não anunciam nenhum protocolo. TVs desligadas só
podem ser aprendidas depois de terem sido encontradas ligadas ao menos uma vez;
fabricantes que exigem pareamento ainda mostrarão a autorização na própria TV.

Android TV/Google TV usa pareamento local apenas na primeira conexão. Diga
`pareie a televisão`; quando o PIN aparecer na tela, diga `código 1 2 3 4 5 6`.
O certificado fica salvo localmente em `data/android-tv-pairings.json` (ignorado
pelo Git). Depois disso, energia, volume, mute e reprodução não exigem cadastro
manual em `config/home.devices.json`.

O controle Android TV também aceita Home, Voltar, setas, OK, Menu, Entrada,
canal acima/abaixo, parar e mídia anterior/próxima. O comando de ligar só é
confirmado quando a TV responde com o estado real; o simples envio de
Wake-on-LAN nunca é anunciado como "TV ligada".

A lâmpada Elgin usa a rede local por padrão, sem assinatura nem API Tuya Cloud,
com a chave de pareamento já salva em `services/light-tuya/devices.json`.
Se o endereço salvo falhar, o worker procura na rede pelo ID da mesma lâmpada.
Deixe a lâmpada energizada e o PC numa rede que permita conexão direta com ela.
O fallback Cloud é opcional (`ULTRON_LIGHT_TRANSPORT=auto`) e a descoberta
Cloud dos demais aparelhos continua separada.
Por padrão, comandos de alteração usam atualização otimista após a API aceitar a
operação, evitando a espera e a consulta de estado adicionais. Defina
`ULTRON_TUYA_CONFIRM_COMMANDS=1` para restaurar confirmação síncrona em todas as
alterações; consultas de status sempre leem o estado real.

Android TV preserva o pareamento após falhas transitórias. Com estado de energia
desconhecido, `ligar`/`desligar` não enviam um toggle às cegas. Os limites de
confirmação e os testes offline estão em [P3: Tuya e TV](docs/P3_TUYA_AND_TV.md)
e [P3: inventário e descoberta](docs/P3_HOME_DISCOVERY.md).

### Criar e editar arquivos por voz

- “Cria um código em Python que calcula a média de três números e salva em
  Documentos.” O Ultron grava um arquivo novo e fala o nome e a pasta, sem ditar
  nem executar o código.
- “Edita o arquivo media.py em Documentos para aceitar cinco números.”
  Informe o nome exato com a extensão. O Ultron usa o conteúdo do arquivo para
  preparar a edição com a IA e aguarda “confirme” ou “cancele”. Se o original
  mudar enquanto isso, ele não substitui a versão nova.

O fluxo aceita arquivos de texto UTF-8 de até 7.000 bytes no workspace, em
Documentos, Downloads, Área de Trabalho e nas pastas adicionais de
`ULTRON_SEARCH_ROOTS`. Criar um arquivo nunca sobrescreve um existente.

## Serviços esperados

O CMD já aceita comandos enquanto STT/TTS carregam. No terminal interativo da
instância, digite um comando e pressione Enter; em outro CMD, use
`ultron "que horas são?"`. A mesma conversa, tools e confirmações são utilizadas.
Uma falha de voz ou de uma solicitação não encerra o canal de texto.

`ultron status` e o HUD mostram serviços iniciando, recuperando ou indisponíveis.
A supervisão limita reinícios e evita replay de ações de resultado incerto.
Veja [P5: robustez, validação e limites](docs/P5_RELIABILITY.md).

A interface tem um núcleo grafite com visor vermelho, rede neural animada,
modo desempenho, métricas da última interação e transmissão SSE agrupada.

O fechamento da etapa de voz, os comandos de calibração e as limitações dos
testes físicos estão em [P2: startup e calibração](docs/P2_VOICE_STARTUP_AND_CALIBRATION.md).

- Codex CLI no PATH e com sessão conectada para os recursos de IA;
- `services/speech-whisper/build/bin/whisper-server.exe` compilado;
- ambientes Python em `services/speech-input/.venv`,
  `services/tts-kokoro/.venv` e `services/light-tuya/.venv`;
- credenciais Tuya apenas nos arquivos locais ignorados pelo Git.
