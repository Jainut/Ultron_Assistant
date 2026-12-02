@echo off
rem Copie este arquivo para ultron.env.cmd e ajuste os valores locais.

rem Perfil metálico leve. Use clean para preservar o áudio seco.
set "ULTRON_TTS_PROFILE=ultron"
set "ULTRON_TTS_PITCH_STEPS=-2.0"
set "ULTRON_TTS_SPEED=0.96"

rem Codex reaproveita o login atual. Ajuste somente se precisar sobrescrever.
rem set "ULTRON_CODEX_PATH=C:\caminho\codex.exe"
rem set "ULTRON_CODEX_MODEL="
rem Vazio = large-v3-turbo Q5 quando disponível, senão medium/small.
set "ULTRON_WHISPER_MODEL="
set "ULTRON_WHISPER_THREADS=4"
set "ULTRON_WHISPER_LANGUAGE=pt"
set "ULTRON_WHISPER_BEAM_SIZE=4"
set "ULTRON_WHISPER_BEST_OF=2"
set "ULTRON_WHISPER_NO_SPEECH_THRESHOLD=0.5"
set "ULTRON_WHISPER_TERMS=Ultron,Visual Studio Code,VS Code,Zen Browser,Spotify,YouTube,GitHub,Supabase,Vercel,Render,Node.js,TypeScript"

rem Ajustes de microfone, endpoint adaptativo e WebRTC VAD.
set "ULTRON_INPUT_DEVICE=17"
set "ULTRON_ENDPOINT_MIN_MS=440"
set "ULTRON_ENDPOINT_TARGET_MS=560"
set "ULTRON_ENDPOINT_MAX_MS=800"
set "ULTRON_MIN_VOICED_MS=120"
set "ULTRON_VAD_ENABLED=1"
set "ULTRON_VAD_MODE=2"
set "ULTRON_SPEECH_THRESHOLD=0.015"
set "ULTRON_BARGE_SPEECH_THRESHOLD=0.035"
set "ULTRON_BARGE_START_BLOCKS=2"
set "ULTRON_MAX_SPEECH_SECONDS=20"

rem Referência acústica conservadora para não confundir o TTS com barge-in.
set "ULTRON_ECHO_REFERENCE_ENABLED=1"
set "ULTRON_ECHO_DELAY_MIN_MS=0"
set "ULTRON_ECHO_DELAY_MAX_MS=250"
set "ULTRON_ECHO_DELAY_STEP_MS=5"
set "ULTRON_ECHO_CORRELATION_THRESHOLD=0.97"
set "ULTRON_ECHO_RESIDUAL_RATIO_THRESHOLD=0.18"
set "ULTRON_ECHO_TELEMETRY_INTERVAL_MS=1000"

rem 0 usa confirmação otimista no daemon Tuya; 1 relê o estado a cada comando.
set "ULTRON_TUYA_CONFIRM_COMMANDS=0"
rem A lampada usa a rede local. Use auto apenas se quiser fallback para Tuya Cloud.
set "ULTRON_LIGHT_TRANSPORT=local"

rem Roots adicionais para busca de arquivos, separados por ponto e vírgula.
set "ULTRON_SEARCH_ROOTS="

rem Opcional: caminho absoluto do vault Obsidian. Vazio desativa a integração.
rem Somente leitura; o cache derivado fica em data/indexes/, fora do vault.
set "ULTRON_OBSIDIAN_VAULT="

rem Integrações Google (OAuth Desktop). Não commite credenciais reais.
set "ULTRON_GOOGLE_CLIENT_ID="
set "ULTRON_GOOGLE_CLIENT_SECRET="
set "ULTRON_GOOGLE_TIME_ZONE=America/Sao_Paulo"
rem Opcional: sobrescreve os scopes padrão de Gmail/Tasks/Calendar.
set "ULTRON_GOOGLE_SCOPES="

rem Outlook Mail + Microsoft To Do + Outlook Calendar (OAuth Desktop).
rem Não commite credenciais reais.
rem Use o Application (client) ID de um app público registrado no Microsoft Entra.
set "ULTRON_MICROSOFT_CLIENT_ID="
set "ULTRON_MICROSOFT_CLIENT_SECRET="
set "ULTRON_MICROSOFT_TENANT=common"
set "ULTRON_MICROSOFT_TIME_ZONE=America/Sao_Paulo"
rem Opcional: o Ultron inclui offline_access automaticamente.
set "ULTRON_MICROSOFT_SCOPES="
set "ULTRON_MICROSOFT_TASK_LIST_ID="
set "ULTRON_MICROSOFT_CALENDAR_ID="

rem Com ambos os Client IDs, Gmail continua o email padrão e To Do/Outlook
rem Calendar usam Microsoft. Sem Google, Outlook Mail também fica disponível.
rem Use google ou microsoft para sobrescrever cada domínio separadamente.
set "ULTRON_MAIL_PROVIDER="
set "ULTRON_TASK_PROVIDER="
set "ULTRON_CALENDAR_PROVIDER="

rem Defina como 1 somente para investigar desempenho e integrações.
set "ULTRON_DEBUG=0"
