# Task Queue Herdr

Mod nativo do Herdr para manter filas independentes por terminal de agente, aprovar tarefas individualmente e acompanhar estados e entregas.

## Requisitos

- Herdr Desktop com `herdr-app` e `hc` disponíveis no `PATH`.
- Um agente reconhecido pelo Herdr. Ele só recebe uma mensagem quando você aprova a execução da tarefa.
- Git instalado e disponível no ambiente do agente para usar as opções de Commit e Push.

Não há dependências externas. O layout `task-queue` mantém a interface do Herdr e encaixa a fila em um painel fixo à direita. Os dados ficam junto ao mod instalado em `~/.config/herdr-app/mods/task-queue-herdr/.task-queue-herdr.json`. O arquivo oculto é criado no primeiro salvamento.

## Instalar

Instale **os dois itens** abaixo. Copie a pasta inteira do mod para `mods`; copie o arquivo JSON de layout para `layouts`:

```text
Este repositório: task-queue-herdr/       →   Herdr: ~/.config/herdr-app/mods/task-queue-herdr/
Este repositório: layouts/task-queue.json  →   Herdr: ~/.config/herdr-app/layouts/task-queue.json
```

No Windows, `~` corresponde a `C:\Users\<seu-usuário>`. Faça estas cópias:

1. Copie a pasta `task-queue-herdr` deste repositório para `%USERPROFILE%\.config\herdr-app\mods\`. O resultado deve ser `%USERPROFILE%\.config\herdr-app\mods\task-queue-herdr\main.js` e `...\mod.json`.
2. Copie o arquivo `layouts/task-queue.json` deste repositório para `%USERPROFILE%\.config\herdr-app\layouts\task-queue.json`. Crie a pasta `layouts` se ela ainda não existir.

Dentro da pasta `task-queue-herdr`, `main.js` e `mod.json` devem ficar diretamente no primeiro nível:

```text
task-queue-herdr/
├── main.js
├── mod.json
├── jsconfig.json
├── icons/
│   └── ícones SVG da interface
├── agent/
│   └── agent-bridge.js
├── controller/
│   └── queue-controller.js
├── queue/
│   ├── task-model.js
│   └── task-types.d.ts
├── storage/
│   └── queue-storage.js
├── ui/
│   └── queue-view.js
├── types/
│   └── gpui-kit.d.ts
└── .task-queue-herdr.json  (criado pelo mod ao salvar a primeira alteração)
```

O arquivo `.task-queue-herdr.json` será criado automaticamente nessa mesma pasta ao salvar a primeira alteração. No repositório, o código do mod fica em `task-queue-herdr/`; após a instalação, a pasta precisa se chamar `task-queue-herdr` dentro de `mods/` do Herdr.

Ao atualizar o mod, copie a pasta inteira para preservar a nova estrutura de módulos. Mantenha `.task-queue-herdr.json` na raiz da pasta instalada; ele contém as filas e tarefas salvas.

Depois de copiar os itens, valide o mod e selecione o layout novo. No Windows PowerShell, com o Herdr aberto, execute:

```powershell
herdr-app check "$env:USERPROFILE\.config\herdr-app\mods\task-queue-herdr"
herdr-app --% do layout.switch {"name":"task-queue"}
```

O comando `mod.open` abre uma janela flutuante; não o use para mostrar o painel fixo. Se preferir, pressione `Ctrl+Shift+L` no Herdr para alternar layouts até `task-queue`.

No Linux/macOS, execute com o Herdr aberto:

```sh
herdr-app check ~/.config/herdr-app/mods/task-queue-herdr
herdr-app do layout.switch '{"name":"task-queue"}'
```

O layout `task-queue` conserva a barra lateral, as abas, os terminais e a barra de status do layout Herdr padrão. Ele reserva uma coluna redimensionável de 430 px à direita para o mod. Nesse layout, a coluna substitui o painel lateral de Files/Changes; o layout Herdr original continua disponível para você alternar de volta. A lista de agentes usa o reconhecimento nativo do Herdr e inclui Antigravity quando ele aparece na lista nativa de agentes.

## Uso

As opções Git aparecem como ícones no canto inferior direito dos cartões da fila. Clique nos símbolos de Commit e Push para alterná-los antes de a tarefa ficar Ready; ativar Push também ativa Commit, e desativar Commit desativa Push. As opções ficam desativadas quando o projeto não tem repositório Git ou remote origin correspondente. Em Entregues, os ícones registram as opções usadas e ficam somente para consulta.

1. Selecione um agente reconhecido pelo Herdr. A fila acompanha o agente selecionado; os botões no cabeçalho também permitem trocar de agente. Cada terminal tem uma fila independente.
2. Clique em **+ Nova tarefa**. Informe título e Prompt. Commit fica disponível em repositórios Git. Push só fica disponível quando existe origin e, ao ativá-lo, Commit também é ativado.
3. Reordene os itens da seção **Fila** arrastando-os. Durante o arrasto, o cartão de origem fica atenuado e a posição de destino é destacada. A ordem da lista define a prioridade. O botão **×** abre uma confirmação; ao confirmar, remove permanentemente só aquela tarefa. Clique no X novamente ou em **Cancelar** para fechar a confirmação.
4. Clique em **Iniciar fila**. Com a fila parada, as tarefas ficam no estado padrão Queued (idle, sem indicador colorido). Ao iniciar ou retomar, todas as tarefas pendentes passam para Waiting (laranja). Aprovar uma tarefa muda seu estado para Ready (verde) e a move para o grupo do topo na ordem dos cliques; se não houver execução em andamento, a primeira Ready começa imediatamente. As próximas aprovadas começam uma por vez quando a tarefa atual termina.
5. Depois de aprovar, a tarefa aparece em **Agora**. O painel mostra o estado do agente e as mensagens de processamento. Expanda uma tarefa na fila ou em Entregues para consultar o Prompt.
6. O mod acompanha o estado do terminal e detecta o fim do turno para concluir a tarefa e avançar a fila. O painel informa quando está lendo a resposta, salvando o estado ou preparando a próxima tarefa. Se o agente não confirmar o início em 30 segundos, a tarefa passa a Blocked.
7. Se a resposta final terminar com `Impedimento:`, a tarefa passa a `Blocked` e aparece em **Agora**. Se terminar com `Preciso de decisão:`, passa a `Awaiting Approval` e permanece na mesma posição da fila, com um indicador e o botão **Continuar**. Use **Retomar tarefa** ou **Continuar** para responder ao agente.
8. O agente recebe título e Prompt em texto normal. A resposta final começa com Entrega: e não usa JSON.

**Parar fila** impede que outra tarefa comece e não interrompe a tarefa atual. Todas as tarefas pendentes, inclusive as Ready, voltam ao padrão Queued e perdem a aprovação; a tarefa que já está em execução continua em Agora. Ao retomar, todas as pendentes voltam para Waiting e precisam de aprovação individual novamente.

## O que fica salvo

O mod salva as filas em JSON no arquivo oculto .task-queue-herdr.json, dentro da pasta instalada do mod. O arquivo guarda título, Prompt, opções Git, estado, ordem, resumo e histórico. Ao migrar dados antigos, description é transferido para prompt e os campos legados de etapas são removidos.

## Estrutura do código

- `main.js` registra a view do mod.
- `controller/queue-controller.js` controla o estado da interface e coordena as ações.
- `ui/queue-view.js` monta o painel e o diálogo de nova tarefa.
- `queue/task-model.js` define tarefas, estados, prioridades e prompts; `queue/task-types.d.ts` descreve os tipos do domínio.
- `storage/queue-storage.js` carrega e salva o JSON persistente.
- `agent/agent-bridge.js` envia prompts ao terminal e acompanha o turno do agente.

`types/gpui-kit.d.ts` é a declaração de tipos do módulo nativo `gpui-kit`, usada pelo editor para entender APIs como `View` e `div`. Ela não é uma dependência de runtime nem é carregada pelo mod. O `herdr-app check` pode gerar cópias auxiliares ao lado dos arquivos que importam `gpui-kit`; essas cópias são artefatos do verificador e ficam ignoradas pelo Git. A cópia mantida pelo projeto fica somente em `types/`.

## Comunicação e finalização

O mod envia o Prompt e as opções Git selecionadas ao terminal do agente. O comando hc send submete a mensagem com Enter; --if idle evita enviá-la durante outro turno. O progresso é acompanhado pelo estado do agente no Herdr e pela resposta final em texto normal, sem instruções de checklist.

Ao terminar, o agente deve responder em texto normal com uma linha `Entrega: resumo`. Para pedir uma decisão, deve usar `Preciso de decisão: pergunta`; para informar um impedimento, `Impedimento: motivo`. O mod usa essas linhas para escolher entre `Done`, `Awaiting Approval` e `Blocked`.

## Limites conhecidos e recuperação

- O Herdr não oferece um canal dedicado de eventos para mods; o acompanhamento usa o estado do turno retornado pelo `hc` e as linhas finais em texto normal.
- O comando de interrupção envia o sinal de parada do Herdr ao terminal. Se o agente não responder ao sinal, confirme o estado no chat antes de aprovar a tarefa novamente.
- Ao cancelar uma aprovação enquanto o prompt está sendo enviado, o mod interrompe o terminal imediatamente e envia outra interrupção quando o envio termina. Se o prompt ficou no campo de texto, limpe-o manualmente no chat.
- Uma tarefa cancelada volta para Waiting quando a fila está ativa (ou Queued quando parada), abaixo da última tarefa Ready; tarefas apenas em Waiting não definem essa posição.
- Se você cancelou a solicitação no chat, mas ela continua em `In Progress`, clique em **×** em **Agora**. O mod envia `hc interrupt` ao terminal e, se o comando for aceito, devolve a tarefa à fila preservando o progresso marcado.
- Remover pelo **×** de uma tarefa na seção **Fila** é permanente após confirmar; isso não interrompe tarefas em execução.
- As filas são separadas pela identificação do terminal do Herdr. Se um agente for aberto em outro terminal, será uma fila diferente.
- Se o painel não atualizar após substituir `main.js`, reinicie o Herdr. A reinicialização preserva o arquivo de dados.
- O mod atende um projeto por instalação. A detecção Git usa a pasta do terminal selecionado; Commit exige repositório Git, e Push exige um remote origin. Push inclui commits.
