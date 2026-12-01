DeLunaTech — Projetador de Aplicativos (protótipo v1)

Arquivos:
- index.html: aplicativo/questionário
- manifest.json: configuração PWA
- sw.js: cache offline básico

Como testar:
1. Abra index.html no navegador para testar o questionário e salvamento local.
2. Para testar instalação e Service Worker/PWA, sirva a pasta por HTTPS ou localhost (ex.: Live Server no VS Code).
3. Preencha, revise e use “Gerar documento do projeto”.
4. A exportação atual gera um arquivo TXT estruturado. “Imprimir / Salvar PDF” permite imprimir a revisão da tela; a função de impressão está em protótipo e deverá ser refinada na próxima etapa.

Dados:
- Respostas são salvas em localStorage neste navegador/dispositivo.
- Não há API, login, servidor ou custo externo.

Observação:
- Este protótipo implementa o questionário com os textos reconstruídos a partir do conteúdo validado no contexto do projeto. A próxima revisão deve conferir fidelidade textual integral de cada bloco e melhorar o documento de saída (formatado, com campos de decisões do aluno, sugestões e pendências separadas).
