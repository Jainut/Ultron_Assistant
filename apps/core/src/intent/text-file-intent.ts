export function textFileIntent(input: string): "create" | "edit" | null {
    const text = input.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
        .trim().replace(/^ultron[,: ]+/, "");
    const beginsWith = (verbs: string): boolean => new RegExp(
        "^(?:(?:por favor|agora|ei)\\s*[,;:]?\\s+)*(?:(?:voce\\s+)?(?:pode|poderia|consegue|quero que voce|preciso que voce)\\s+)?(?:" + verbs + ")\\b",
    ).test(text);
    const file = /\b(?:arquivos?|codigo|script|programa|documentos?|desktop|downloads|area de trabalho|aqui|nesta pasta)\b|\.(?:py|txt|md|js|ts|html|css|csv|json)\b/.test(text);
    const extension = /\.(?:py|txt|md|js|ts|html|css|csv|json)\b|\bponto (?:py|txt|md|js|ts|html|css|csv|json)\b/.test(text);
    if (beginsWith("edita|edite|editar|altera|altere|alterar|corrige|corrija|corrigir|modifica|modifique|modificar|atualiza|atualize|atualizar") &&
        (extension || /\barquivo\b/.test(text))) return "edit";
    if (!file) return null;
    if (beginsWith("salva|salve|salvar|grava|grave|gravar") ||
        (beginsWith("cria|crie|criar|gera|gere|gerar|escreve|escreva|escrever|faz|faca|fazer|monta|monte|montar") &&
        (/\barquivo\b/.test(text) || extension || /\b(?:salva|salve|salvar|grava|grave|gravar)\b/.test(text)))) return "create";
    return null;
}
