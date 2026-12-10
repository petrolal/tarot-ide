> **Arquivo histórico (100% concluído)** — não ler no desenvolvimento rotineiro. Documentação viva consolidada em `docs/PROJECT_CONTEXT.md`, `docs/UPSTREAM_SYNC.md` e `docs/STABILITY_CHECKLIST.md`.

# Tarot IDE — Plano de Interoperabilidade Total com Kiro IDE & Kiro CLI

> **Objetivo**: Tornar o **Tarot IDE** 100% interoperável (*drop-in*) com repositórios e ambientes que utilizam o **Kiro IDE** (`.kiro/` e `~/.kiro/`), o **Kiro CLI** (`kiro-cli acp`) e os padrões abertos adotados pelo ecossistema (**Agent Plugins** `agent-plugins.org`, **Agent Skills** `agentskills.io`, **MCP** e **ACP**), preservando integralmente as invariantes do Tarot (`AGENTS.md` §2: *Extension-First*, **100% BYOA sobre os CLIs de IA instalados na máquina**, *Workspace Trust*, permissões fora do repositório, `shell: false`, CSP estrita e zero telemetria/nuvem).
>
> **Regra Inegociável (BYOA — Local AI CLI First)**: O Tarot IDE **sempre** executa IA exclusivamente através dos CLIs já instalados na máquina do usuário (`claude`, `codex`, `agy`, ou agentes ACP opcionais via `tarot.agents.custom`). Nenhum item deste plano pode chamar APIs de LLM diretamente, exigir chaves de API gerenciadas pelo Tarot ou exigir `kiro-cli` instalado: **todo artefato `.kiro/` deve funcionar sobre qualquer CLI local configurado na máquina**.
>
> **Regra de Marca em Produção (100% Agnóstico)**: O nome "Kiro" **nunca** aparece na UI de produção, configurações (`tarot.interop.externalTools.enabled`), catálogo de agentes, toasts, CSS de webviews ou nomes de arquivos gerados em `.tarot/`. A leitura de `.kiro/` opera como **fallback silencioso somente-leitura** junto a `CLAUDE.md`, `.cursor/rules/`, `.windsurfrules` e `.github/copilot-instructions.md`; o Tarot escreve exclusivamente em `.tarot/`.
>
> **Referência base**: [`KIRO_ARCHITECTURE_REFERENCE.md`](./KIRO_ARCHITECTURE_REFERENCE.md) · [`STABILITY_CHECKLIST.md`](./STABILITY_CHECKLIST.md) · Pesquisa direta em `kiro.dev/docs` (2026-12-09).
>
> Legenda: `📋 Pendente` · `🚧 Em andamento` · `✅ Concluído`.

---

## 1. Status Final (100% Concluído em 2026-12-09)

Todos os **23 itens (`KI-01`–`KI-23`)** deste plano foram implementados, verificados e publicados em `tarot-main`, somando-se à paridade funcional da Fase 7 (`M7.1`–`M7.10`) e ao fechamento do Release Gate `G2`:

- **Descoberta dual silenciosa & agnóstica**: controlada por `tarot.interop.externalTools.enabled` (padrão `true`), respeitando Workspace Trust e Safe Mode, com `.tarot/` sempre vencendo em caso de conflito e escrita exclusiva em `.tarot/`.
- **Marca 100% neutra em produção**: verificada automaticamente em `kiroInteropAndIgnore.test.ts` (zero menções a "Kiro" em `package.json`, `package.nls.json`, `ACP_AGENT_CATALOG` e `panel.css`).
- **100% BYOA**: validado sem qualquer dependência de `kiro-cli` (`512/512` testes unitários/contrato + `28/28` testes ao vivo `TAROT_REAL_CLI=1` cobrindo `claude`, `codex`, `agy` e `opencode` ACP).

---

## 2. Arquitetura de Interoperabilidade (5 Camadas)

### Camada 1 — Descoberta Dual em Tempo Real (`.tarot/` > `.kiro/` e `~/.tarot/` > `~/.kiro/`)

Permitir que cada serviço de descoberta leia `.kiro/` (workspace) e `~/.kiro/` (global) como fallback compatível lado a lado com `.tarot/`, sempre sob o controle da configuração agnóstica **`tarot.interop.externalTools.enabled`** (padrão `true`) e respeitando rigorosamente **Workspace Trust** e **Safe Mode**:

- **Precedência determinística**: quando um artefato com o mesmo ID/nome existir em `.tarot/` e em `.kiro/`, **`.tarot/` sempre vence**.
- **Escopo global vs. workspace**: `~/.kiro/` funciona como fallback global; `.kiro/` do workspace só é lido quando `vscode.workspace.isTrusted === true` e Safe Mode está inativo.
- **Escrita segura**: comandos de criação continuam gravando em `.tarot/` por padrão, exceto ao editar arquivos já existentes em `.kiro/` (ex.: marcar checkbox em `.kiro/specs/<slug>/tasks.md`).

| Artefato | Diretório Kiro | Serviço-alvo no Tarot (`extensions/tarot-core/src/`) |
| :--- | :--- | :--- |
| **Specs** | `.kiro/specs/<slug>/{requirements,bugfix,design,tasks}.md` | `specs/specService.ts`, `specs/taskCodeLensProvider.ts`, `specs/taskDecorations.ts`, `specs/markdownReviewCodeLensProvider.ts`, `cli/headlessRunner.ts` |
| **Steering** | `.kiro/steering/*.md`, `~/.kiro/steering/*.md` | `steering/steeringService.ts` (4 modos de inclusão + `#[[file:...]]`) |
| **Hooks** | `.kiro/hooks/*.json`, `~/.kiro/hooks/*.json`, legado `*.kiro.hook` | `hooks/hookEngine.ts`, `hooks/hookTypes.ts` |
| **Custom Agents** | `.kiro/agents/*.{json,md}`, `~/.kiro/agents/*.{json,md}` | `agents/customAgentService.ts` *(invariante M7.10 mantida: agentes de repo nunca injetam `allow`)* |
| **Skills** | `.kiro/skills/<id>/SKILL.md`, `~/.kiro/skills/<id>/SKILL.md` | `skills/skillsService.ts` (`agentskills.io`) |
| **Powers** | `.kiro/powers/<id>/`, `~/.kiro/powers/<id>/` | `powers/powersService.ts`, `powers/powersDoctor.ts` (`agent-plugins.org` + legado `POWER.md`) |
| **Workflows** | `.kiro/workflows/*.workflow.{json,yaml,yml}`, `~/.kiro/workflows/` | `workflows/recipeLoader.ts`, `cli/headlessRunner.ts` |
| **MCP** | `.kiro/settings/mcp.json`, `~/.kiro/settings/mcp.json` | `mcp/mcpConfigService.ts` |

---

### Camada 2 — Compatibilidade de Schemas & Formatos (`kiro.dev/docs`)

Correções pontuais nos parsers do Tarot para aceitar 100% dos arquivos reais gerados pelo Kiro IDE / Kiro CLI sem descarte silencioso de campos:

1. **Powers / Agent Plugins (`plugin.json` v1.0 & v1.1)**:
   - Aceitar `author` tanto como `string` quanto como objeto `{ "name": "..." }` (schema `agent-plugins.org`).
   - Carregar arquivos de steering opcionais em **`dev.kiro/*.md`** dentro de um Power bundle.
   - Carregar **`hooks.json`** (Agent Plugins 1.1) opcional de Powers ativos, respeitando Workspace Trust e política de permissões.
   - Suportar seção legada `Powers` em `~/.kiro/settings/mcp.json`.
2. **Hooks (`v1` & legado `.kiro.hook`)**:
   - Adicionar aliases de gatilho `PreTaskExec` → `PreTaskExecution` e `PostTaskExec` → `PostTaskExecution`.
   - Expandir a variável de template **`{{filePath}}`** em conjunto com `{{file}}` em `hookRunner.ts`.
   - Suportar leitura/normalização de arquivos legados `*.kiro.hook` (JSON de hook único pré-`v1`).
3. **Custom Agents (`.kiro/agents/*.{json,md}`)**:
   - Aceitar tanto `permissions: [...]` quanto `permissions: { rules: [...] }` (formato oficial documentado em `kiro.dev/docs/custom-agents`).
   - Resolver referências `resources: ["file://.kiro/..."]` confinadas ao `workspaceRoot`.
4. **Permissões (`~/.kiro/settings/permissions.yaml`)**:
   - **Nunca** mesclar automaticamente regras `allow` de outra ferramenta de forma silenciosa.
   - Oferecer comando explícito **`Tarot: Import Kiro Permissions`** com prévia/confirmação do usuário gravando no escopo externo do Tarot (`~/.tarot/settings/permissions.yaml`).

---

### Camada 3 — Interoperabilidade Profunda com `kiro-cli acp` *(opcional — quando `kiro-cli` estiver instalado na máquina)*

Evoluções no adaptador universal ACP (`agents/adapters/acpAdapter.ts` e `acpParser.ts`). `kiro-cli` permanece apenas **um CLI opcional** no pool BYOA (igual a `claude`, `codex`, `agy`, `opencode`, `goose`) — nenhuma outra camada depende dele:

1. **Persistência de sessão (`loadSession: true`)**: detectar `agentCapabilities.loadSession` no handshake `initialize` e reutilizar `session/load` entre turnos quando suportado.
2. **Anexos de imagem nativos (`promptCapabilities.image: true`)**: encaminhar anexos `#image` como blocos nativos de conteúdo no payload `session/prompt` quando o servidor ACP anunciar suporte.
3. **Extensões ACP do Kiro (`_kiro.dev/*` v2 e `agentCapabilities._meta.kiro.extensionMethods` v3)**:
   - Consumir notificações `_kiro.dev/metadata` para alimentar o medidor real de uso de janela de contexto.
   - Consumir `_kiro.dev/commands/available` e encaminhar comandos slash do `kiro-cli` via `_kiro.dev/commands/execute` (e autocomplete via `_kiro.dev/commands/options`) quando `kiro-cli` for o agente ativo.

---

### Camada 4 — Migração Bidirecional & Colaboração em Equipe (`.kiro/` ↔ `.tarot/`)

1. **`Tarot: Import Kiro Workspace (.kiro → .tarot)`**: copia e normaliza Specs, Steering, Hooks, Custom Agents, Skills, Powers, Workflows e `settings/mcp.json` para `.tarot/`, reescrevendo ponteiros `file://.kiro/` quando apropriado e validando via `powersDoctor` / `recipeValidator` / `parseHookFile`.
2. **`Tarot: Export Workspace to Kiro (.tarot → .kiro)`**: exporta artefatos compatíveis para `.kiro/` para equipes que combinam desenvolvedores em Tarot IDE e Kiro IDE no mesmo repositório.

---

### Camada 5 — Privacidade de Contexto, Padrão `agent-plugins.org`, Sandbox Local & Memória

Itens adicionais identificados na 2ª rodada de pesquisa sobre `kiro.dev/docs` e as especificações abertas `agent-plugins.org` 1.0/1.1 e `agentskills.io`:

1. **Enforcement real de `.kiroignore` & `.tarotignore` (Privacidade de Contexto — BYOA)**:
   - Hoje `permissions/policyEngine.ts` apenas protege `.tarotignore` contra escrita, mas **nenhum provedor de contexto ainda lê `.tarotignore` ou `.kiroignore`** (nem os equivalentes globais `~/.tarot/settings/tarotignore` e `~/.kiro/settings/kiroignore`).
   - Implementar um matcher de ignore compartilhado com separação honesta **enforced vs. advisory**: *enforced* nos provedores de contexto do Tarot (`#Codebase`, `#File`, `#Folder`, `#Git Diff`, chip de arquivo ativo) e na ponte de permissão (`permissionBridge.ts` para `claude` Supervised + ACP); *advisory* via instrução explícita no `systemContext` para leituras internas de CLIs sem ponte (`codex`, `agy`), além de incluir `**/.kiroignore` e `**/.kiro/settings/**` em `TAROT_INVARIANT_RULES`.
2. **MCP `disabledTools`, `streamable-http` e Tokens `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`**:
   - `mcpConfigService.ts` já suporta `autoApprove` e `disabled`, mas ainda **não suporta `disabledTools`** (bloqueio granular de ferramentas perigosas como `delete_repository` ou `force_push` sem desativar o servidor MCP inteiro).
   - Adicionar suporte explícito ao transporte `"type": "streamable-http"` e resolução confinada de `${PLUGIN_ROOT}` e `${PLUGIN_DATA}` (confinado ao diretório do plugin e `~/.tarot/plugin-data/<id>`), repassando configuração e restrições (`--disallowedTools` no `claude`, `mcpServers` no ACP, `permissionBridge.ts` e contexto para demais CLIs locais) sem jamais rodar um loop de LLM próprio na IDE.
3. **Compatibilidade & Migração de Agentes Legados Kiro 2.x (`toolsSettings` / `allowedTools` / `toolAliases`)**:
   - Repositórios antigos do Kiro CLI 2.x ainda usam `toolsSettings` (`allowedPaths`/`deniedPaths`), `allowedTools` e `toolAliases` em `.kiro/agents/*.json`.
   - Adicionar normalizador determinístico em leitura (convertendo `deniedPaths` em regras `deny` de `fs_read`/`fs_write`) e comando `/upgrade-agent` (migração determinística de schema, sem chamadas externas de LLM) preservando a invariante `M7.10` (nunca conceder `allow` vindo de arquivo do repositório).
4. **Expansão de Globs em `resources` e Ponte `knowledge://`**:
   - Expandir globs confinados ao `workspaceRoot` em `turnContextBuilder.ts` (`file://.kiro/steering/**/*.md`, `skill://.kiro/skills/**/SKILL.md`) em vez de aceitar apenas caminhos literais.
   - Conectar o esquema `knowledge://` à Knowledge Library local do Tarot Crew (`crew/crewService.ts`), injetando os trechos recuperados no prompt enviado ao CLI de IA ativo na máquina.
5. **Sandbox Local via OS no Linux (`bwrap` / Bubblewrap — Opt-in)**:
   - O Kiro usa isolamento em nível de SO (`bwrap` no Linux, `sandbox-exec` no macOS) controlado por `sandbox.required`, `sandbox.fs_mode` e `sandbox.network_mode`.
   - Como o Linux é o alvo **Stable** do Tarot e `permissionTypes.ts` já declara a capability `sandbox_network`, um wrapper opt-in com `bwrap` (`shell: false`) para comandos de hooks, watch handlers e servidores MCP `stdio` transforma restrições de filesystem e rede em isolamento real pelo kernel (sem interferir na autenticação/execução dos CLIs `claude`/`codex`/`agy` da máquina).
6. **Memória Local Cross-Session (`/memory` — BYOA)**:
   - O Kiro IDE passou a separar **Memory** (convenções aprendidas, achados de debug e preferências com controle de recall) do Steering estático.
   - Unificar `lessonsService.ts` em um store Markdown 100% local e auditável (`.tarot/memory/` + `~/.tarot/memory/`, zero nuvem) injetado no `systemContext` de **qualquer CLI local instalado na máquina** (`claude`, `codex`, `agy`, ACP), com captura explícita (`/memory`, botão *Save rule*) ou via o próprio CLI local ativo — nunca via API de LLM direta.
7. **Metadados de Spec (`.config.kiro`), Expansão Segura `${VAR}` no MCP (`approvedEnvVars`) e Saída JSON Estruturada de Hooks**:
   - **`.config.kiro`**: Specs criados pelo Kiro IDE v0.10+ incluem `.kiro/specs/<slug>/.config.kiro` com `specId`, `specType` (`"feature"` | `"bugfix"`) e `workflowType` (`"requirements-first"` | `"design-first"`). Ler esse arquivo permite ao Tarot exibir exatamente a ordem correta do stepper (`Design > Requirements > Task list` em `design-first`) sem adivinhar por heurística.
   - **MCP `${VAR_NAME}` + `tarot.mcp.approvedEnvVars` + `timeout`**: `mcp.json` do Kiro usa `${VAR_NAME}` em `env` e `headers` com **allowlist explícita de variáveis aprovadas** (impedindo exfiltração de `${AWS_SECRET_ACCESS_KEY}` ou `${GITHUB_TOKEN}` por repositórios clonados) além de `timeout` em ms — sem jamais logar valores expandidos.
   - **STDOUT JSON estruturado em Hooks**: suportar retorno JSON opcional (`continue`, `suppressOutput`, `systemMessage`, `additionalContext`) além de STDOUT texto puro e `exit 2`, roteando `additionalContext` para o CLI de IA local ativo e `systemMessage` para a UI.

---

## 3. Fora de Escopo (Invariantes `AGENTS.md` §2c & BYOA)

Permanecem explicitamente **fora de escopo**:
- Chamadas diretas a APIs de LLM / provedores em nuvem dentro da extensão (toda inferência continua passando exclusivamente pelos CLIs de IA instalados na máquina do usuário).
- Dependência obrigatória de `kiro-cli` para usar artefatos `.kiro/` (tudo em `.kiro/` deve funcionar com `claude`, `codex`, `agy` ou qualquer agente ACP).
- Login em conta cloud Kiro / AWS Builder ID / sincronização de memória em nuvem entre dispositivos.
- Políticas centralizadas AWS IAM Identity Center / Enterprise Console.
- Billing, créditos e modelos gerenciados em nuvem (o Tarot permanece 100% local e BYOA).

---

## 4. Checklist de Implementação

### Camada 1 — Descoberta Dual (`.tarot/` > `.kiro/`)
- [x] **KI-01 (P1) Configuração `tarot.interop.externalTools.enabled`** — flag global agnóstica de marca (padrão `true`) em `package.json`, `package.nls.json` e `config/tarotConfig.ts`, respeitando Workspace Trust e Safe Mode (controla descoberta somente-leitura de diretórios/regras/ignore de ferramentas externas junto a `.tarot/`, sem expor nomes de terceiros na UI). ✅ Concluído em 2026-12-09: setting `tarot.interop.externalTools.enabled` declarado em `package.json`/`package.nls.json`, exposto em `tarotConfig.ts`, sincronizado em `extension.ts` com [`config/kiroInterop.ts`](../extensions/tarot-core/src/config/kiroInterop.ts) e `steeringService.ts`, e invariant de marca neutra em produção verificada em [`kiroInteropAndIgnore.test.ts`](../extensions/tarot-core/src/test/kiroInteropAndIgnore.test.ts).
- [x] **KI-02 (P1) Specs em `.kiro/specs/`** — `specService.ts`, `taskCodeLensProvider.ts`, `taskDecorations.ts`, `markdownReviewCodeLensProvider.ts` e `cli/headlessRunner.ts` descobrem, exibem e executam Specs de `.kiro/specs/` com precedência `.tarot/specs/` > `.kiro/specs/`. ✅ Concluído em 2026-12-09: `TarotSpecService.listSpecs`/`loadSpecContext` descobrem `.kiro/specs/` (precedência `.tarot/specs/` > `.kiro/specs/`), prompts preservam o diretório `.kiro/specs/<slug>/`, CodeLenses (`taskCodeLensProvider.ts`, `markdownReviewCodeLensProvider.ts`), decorações (`taskDecorations.ts`), TreeView (`SpecsTreeProvider`), `specCommands.ts`, `@` mentions (`inlineMentionService.ts`) e CLI headless (`headlessRunner.ts`) suportam `.kiro/specs/` respeitando `tarot.interop.kiro.enabled`; testado em [`specService.test.ts`](../extensions/tarot-core/src/test/specService.test.ts).
- [x] **KI-03 (P1) Steering em `.kiro/steering/` e `~/.kiro/steering/`** — `steeringService.ts` descobre regras Kiro preservando os 4 modos (`always|fileMatch|manual|auto`) e `#[[file:...]]`, com suporte em *Import External Rules*. ✅ Concluído em 2026-12-09: `TarotSteeringService` descobre `~/.kiro/steering/` e `.kiro/steering/` com precedência `.tarot/` > `.kiro/`, preservando todos os 4 modos de inclusão e expansão `#[[file:...]]`, exposto em `discoverExternalRules()` (`source: 'kiro'`) e assistido no watcher de `SteeringTreeProvider`; testado em [`steeringService.test.ts`](../extensions/tarot-core/src/test/steeringService.test.ts).
- [x] **KI-04 (P1) Hooks em `.kiro/hooks/` e `~/.kiro/hooks/`** — `hookEngine.ts` carrega `*.json` e legado `*.kiro.hook` de `.kiro/hooks/` e `~/.kiro/hooks/` (respeitando Workspace Trust). ✅ Concluído em 2026-12-09: `TarotHookEngine` descobre `.kiro/hooks/` e `~/.kiro/hooks/` (`*.json` + `*.kiro.hook`) com precedência `.tarot/hooks/` > `.kiro/hooks/` por nome de hook e watcher atualizado em `HooksTreeProvider`; testado em [`hookEngine.test.ts`](../extensions/tarot-core/src/test/hookEngine.test.ts).
- [x] **KI-05 (P1) Custom Agents, Skills, Powers, Workflows e MCP em `.kiro/` e `~/.kiro/`** — descoberta dual em `customAgentService.ts`, `skillsService.ts`, `powersService.ts`, `recipeLoader.ts` e `mcpConfigService.ts` (precedência `.tarot/` > `.kiro/`; agentes de repo nunca escalam `allow`). ✅ Concluído em 2026-12-09: descoberta dual (`.tarot/` > `.kiro/`) implementada em `customAgentService.ts`, `skillsService.ts`, `powersService.ts`, `recipeLoader.ts`, `mcpConfigService.ts`, watchers de sidebar (`**/{.tarot,.kiro}/...`) e `cli/headlessRunner.ts` (`--trust` exigido para `.kiro/`), com `M7.10` preservado; testado em [`kiroDualDiscovery.test.ts`](../extensions/tarot-core/src/test/kiroDualDiscovery.test.ts).

### Camada 2 — Compatibilidade de Schemas & Formatos
- [x] **KI-06 (P1) Powers Agent Plugins 1.0/1.1 (`plugin.json`, `dev.kiro/`, `hooks.json`)** — aceitar `author` como objeto `{ name }`, carregar steering de `dev.kiro/*.md` e hooks opcionais de `hooks.json`, além da seção `Powers` em `~/.kiro/settings/mcp.json`. ✅ Concluído em 2026-12-09: `powersService.ts` suporta `author` objeto `{ name }`, steering `dev.kiro/*.md` e `hooks.json` opcional; `mcpConfigService.ts` carrega a seção legada `Powers`/`powers` de `~/.kiro/settings/mcp.json`; testado em [`kiroDualDiscovery.test.ts`](../extensions/tarot-core/src/test/kiroDualDiscovery.test.ts).
- [x] **KI-07 (P1) Aliases & Variáveis de Hooks Kiro** — aliases `PreTaskExec`/`PostTaskExec`, expansão de `{{filePath}}` em `hookRunner.ts` e parser para arquivos legados `*.kiro.hook`. ✅ Concluído em 2026-12-09: `PreTaskExec`/`PostTaskExec`/`fileEdited`/`fileCreated`/`fileDeleted` em [`hookTypes.ts`](../extensions/tarot-core/src/hooks/hookTypes.ts), migração em memória de `*.kiro.hook` (`when`/`then`) em [`hookMigration.ts`](../extensions/tarot-core/src/hooks/hookMigration.ts), e `expandHookCommandTemplate()` com shell-quoting seguro para `{{file}}`/`{{filePath}}` em [`hookRunner.ts`](../extensions/tarot-core/src/hooks/hookRunner.ts); testado em [`hookEngine.test.ts`](../extensions/tarot-core/src/test/hookEngine.test.ts).
- [x] **KI-08 (P1) Schema de Custom Agents Kiro** — suportar `permissions: { rules: [...] }` em `customAgentService.ts` e resolução confinada de `file://.kiro/...`. ✅ Concluído em 2026-12-09: `parseAgentPermissions()` aceita `permissions: { rules: [...] }` (com ou sem `version: 1`) e `resolveConfinedAgentFileResources()` em [`customAgentService.ts`](../extensions/tarot-core/src/agents/customAgentService.ts) (integrado em `turnContextBuilder.ts`) resolve `file://.kiro/...` com confinamento via `realpath`, respeito a `tarot.interop.kiro.enabled` e `.kiroignore`; testado em [`kiroDualDiscovery.test.ts`](../extensions/tarot-core/src/test/kiroDualDiscovery.test.ts).
- [x] **KI-09 (P2) Comando `Tarot: Import External User Permissions`** — importação explícita com prévia/confirmação modal de `permissions.yaml` externo (ex.: `~/.kiro/settings/permissions.yaml`) para `~/.tarot/settings/permissions.yaml` (nunca automática, UI agnóstica). ✅ Concluído em 2026-12-09: [`permissions/externalPermissionsImporter.ts`](../extensions/tarot-core/src/permissions/externalPermissionsImporter.ts) (`previewExternalPermissionsImport`, `applyExternalPermissionsImport`, deduplicação e serialização `version: 1`) e comando `tarot.permissions.importExternal` com prévia modal obrigatória em `extension.ts`; testado em [`externalPermissionsImporter.test.ts`](../extensions/tarot-core/src/test/externalPermissionsImporter.test.ts).

### Camada 3 — Protocolo `kiro-cli acp`
- [x] **KI-10 (P1) ACP `loadSession` & `promptCapabilities.image`** — reaproveitamento de sessão via `session/load` e envio nativo de imagens em `acpAdapter.ts`. ✅ Concluído em 2026-12-09: `parseAcpCapabilities()` e `buildAcpPromptContentBlocks()` em [`acpParser.ts`](../extensions/tarot-core/src/agents/adapters/acpParser.ts), `session/load` com fallback seguro para `session/new` e emissão de `acpSessionId` + blocos de imagem nativos em [`acpAdapter.ts`](../extensions/tarot-core/src/agents/adapters/acpAdapter.ts), persistido por sessão/agente em `agentPanelView.ts`; testado em [`acpParser.test.ts`](../extensions/tarot-core/src/test/acpParser.test.ts) e [`acpAdapter.test.ts`](../extensions/tarot-core/src/test/acpAdapter.test.ts).
- [x] **KI-11 (P2) Extensões ACP (`_kiro.dev/*` v2 e `_meta.kiro.extensionMethods` v3)** — consumo de `_kiro.dev/metadata` para medidor de contexto e ponte para `_kiro.dev/commands/available` (e equivalentes genéricos ACP). ✅ Concluído em 2026-12-09: `parseAcpCapabilities()` extrai `extensionMethods` e `parseAcpExtensionNotification()` em [`acpParser.ts`](../extensions/tarot-core/src/agents/adapters/acpParser.ts) + [`acpAdapter.ts`](../extensions/tarot-core/src/agents/adapters/acpAdapter.ts) emitem `contextUsagePercent`/`turnUsage` e `acpCommands` via eventos `status`; testado em [`acpParser.test.ts`](../extensions/tarot-core/src/test/acpParser.test.ts) e [`acpAdapter.test.ts`](../extensions/tarot-core/src/test/acpAdapter.test.ts).

### Camada 4 — Migração Bidirecional & Validação
- [x] **KI-12 (P2) `Tarot: Import External Workspace Config into .tarot/`** — cópia/normalização segura + relatório de validação (`recipeValidator`, `parseHookFile`, `parseMcpConfigJson`, upgrade de agentes legados preservando `M7.10` e merge de `.tarotignore`). ✅ Concluído em 2026-12-09: `importExternalWorkspaceToTarot()` em [`interop/workspaceMigration.ts`](../extensions/tarot-core/src/interop/workspaceMigration.ts) e comando agnóstico `tarot.workspace.importExternal` em `extension.ts`; testado em [`workspaceMigration.test.ts`](../extensions/tarot-core/src/test/workspaceMigration.test.ts).
- [x] **KI-13 (P2) `Tarot: Export .tarot/ Workspace Configuration`** — exportação limpa de artefatos compatíveis (com geração de `.config.kiro` quando exportado para `.kiro`, omitindo `sessions/`/`checkpoints/`/`memory/`) para colaboração em equipes híbridas. ✅ Concluído em 2026-12-09: `exportTarotWorkspace()` em [`interop/workspaceMigration.ts`](../extensions/tarot-core/src/interop/workspaceMigration.ts) e comando agnóstico `tarot.workspace.exportCompatible` em `extension.ts`; testado em [`workspaceMigration.test.ts`](../extensions/tarot-core/src/test/workspaceMigration.test.ts).
- [x] **KI-14 (P1) Suíte de Testes de Interoperabilidade & Validação ao Vivo** — testes unitários cobrindo todas as camadas (`KI-01`–`KI-13`) + smoke test de `kiro-cli acp` (`TAROT_REAL_CLI=1`) quando instalado. ✅ Concluído em 2026-12-09 (Lote P1 completo): suíte de integração drop-in `.kiro/` cobrindo todas as camadas em [`kiroDualDiscovery.test.ts`](../extensions/tarot-core/src/test/kiroDualDiscovery.test.ts), [`kiroInteropAndIgnore.test.ts`](../extensions/tarot-core/src/test/kiroInteropAndIgnore.test.ts), [`specService.test.ts`](../extensions/tarot-core/src/test/specService.test.ts), [`steeringService.test.ts`](../extensions/tarot-core/src/test/steeringService.test.ts), [`hookEngine.test.ts`](../extensions/tarot-core/src/test/hookEngine.test.ts), [`mcpConfigService.test.ts`](../extensions/tarot-core/src/test/mcpConfigService.test.ts), [`permissionBridge.test.ts`](../extensions/tarot-core/src/test/permissionBridge.test.ts) + testes de contrato ACP e smoke test opt-in `TAROT_REAL_CLI=1` para `kiro-cli` em [`acpAdapter.test.ts`](../extensions/tarot-core/src/test/acpAdapter.test.ts).

### Camada 5 — Descobertas Adicionais da 2ª Pesquisa (`kiro.dev/docs` + `agent-plugins.org`)
- [x] **KI-15 (P1) Enforcement de `.kiroignore` & `.tarotignore` (Privacidade de Contexto)** — carregar `.tarotignore`, `.kiroignore`, `~/.tarot/settings/tarotignore` e `~/.kiro/settings/kiroignore` para filtrar arquivos privados/segredos de `#Codebase`, `#File`, `#Folder`, `#Git Diff`, chip de arquivo ativo e `fs_read`; adicionar `**/.kiroignore` e `**/.kiro/settings/**` em `TAROT_INVARIANT_RULES` (`permissions/policyEngine.ts`). ✅ Concluído em 2026-12-09: [`context/ignoreService.ts`](../extensions/tarot-core/src/context/ignoreService.ts) (negação do repo nunca sobrescreve regra global), integrado em `contextProviders.ts`, `activeFileContext.ts`, `agentPanelView.ts`, `turnContextBuilder.ts` (guardrail *advisory* para o CLI local), `permissionsService.ts` (`fs_read` *enforced*) e `policyEngine.ts` (`TAROT_INVARIANT_RULES`); testado em [`kiroInteropAndIgnore.test.ts`](../extensions/tarot-core/src/test/kiroInteropAndIgnore.test.ts).
- [x] **KI-16 (P1) MCP `disabledTools`, `streamable-http` e Tokens `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`** — suportar `disabledTools` (bloqueio por ferramenta MCP no `mcpConfigService.ts` e `permissionBridge.ts`), transporte explícito `"type": "streamable-http"` e resolução confinada de `${PLUGIN_ROOT}` / `${PLUGIN_DATA}` (padrão `agent-plugins.org` 1.0/1.1, compatível com plugins Kiro/Cursor/Copilot/OpenAI/Google). ✅ Concluído em 2026-12-09: `mcpConfigService.ts` parseia `disabledTools`, `type: "streamable-http"` e resolve `${PLUGIN_ROOT}`/`${CLAUDE_PLUGIN_ROOT}`/`${PLUGIN_DATA}` (confinado via `sanitizePluginDataId` em `powersService.ts`), bloqueando ferramentas em `permissionBridge.ts` (ACP + Claude Supervised), `claudeAdapter.ts` (`--disallowedTools`) e `turnContextBuilder.ts`; testado em [`mcpConfigService.test.ts`](../extensions/tarot-core/src/test/mcpConfigService.test.ts) e [`permissionBridge.test.ts`](../extensions/tarot-core/src/test/permissionBridge.test.ts).
- [x] **KI-17 (P2) Suporte e Upgrade de Agentes Legados Kiro 2.x (`toolsSettings` / `allowedTools`)** — traduzir `toolsSettings.*.deniedPaths` (e comando `/upgrade-agent` para migrar agentes 2.x legados para `permissions.rules` sem conceder `allow` vindo de repo). ✅ Concluído em 2026-12-09: `normalizeLegacyAgentFields()` e `upgradeLegacyAgentJson()` em [`customAgentService.ts`](../extensions/tarot-core/src/agents/customAgentService.ts) traduzem `toolsSettings` (`deniedPaths`/`deniedCommands`) e `allowedTools` em leitura e via `/upgrade-agent` (`tarot.agents.upgradeLegacy`, sempre gravando em `.tarot/agents/` e preservando `M7.10` sem escalar `allow` de repo); testado em [`kiroDualDiscovery.test.ts`](../extensions/tarot-core/src/test/kiroDualDiscovery.test.ts).
- [x] **KI-18 (P2) Globs em `resources` (`file://.../**/*.md`, `skill://.../**/SKILL.md`) e Ponte `knowledge://`** — expandir globs confinados ao `workspaceRoot` em `turnContextBuilder.ts` e conectar `knowledge://` à Knowledge Library local do Tarot Crew. ✅ Concluído em 2026-12-09: `resolveConfinedAgentFileResources()` expande globs confinados (com `realpath`, limite por glob e filtro `.tarotignore`), `resolveAgentSkillResources()` expande globs `skill://`, e `resolveAgentKnowledgeResources()` conecta `knowledge://` a `TarotCrewService.queryKnowledge()` em [`customAgentService.ts`](../extensions/tarot-core/src/agents/customAgentService.ts), integrado em `turnContextBuilder.ts`, `agentPanelView.ts` e `extension.ts`; testado em [`kiroDualDiscovery.test.ts`](../extensions/tarot-core/src/test/kiroDualDiscovery.test.ts).
- [x] **KI-19 (P2) Sandbox Local via OS no Linux (`bwrap` / Bubblewrap — Opt-in)** — wrapper opcional com `bwrap` (`shell: false`) para comandos de hooks, watch handlers e servidores MCP `stdio` honrando `sandbox.required`, `sandbox.fs_mode`, `sandbox.network_mode` e a capability `sandbox_network` já declarada em `permissionTypes.ts`. ✅ Concluído em 2026-12-09: settings `tarot.sandbox.{enabled,required,fsMode,networkMode}` em `package.json`/`package.nls.json`/`tarotConfig.ts`, wrapper puro [`permissions/sandboxRunner.ts`](../extensions/tarot-core/src/permissions/sandboxRunner.ts) (`buildBwrapSpawnSpec`, `--unshare-net`, `--bind`/`--ro-bind`, `fail-closed` com `required: true`) integrado em `hookRunner.ts`, `watchHandlers.ts` e servidores MCP `stdio` em `extension.ts` (respeitando `sandbox_network`, sem tocar nos CLIs BYOA); testado em [`sandboxRunner.test.ts`](../extensions/tarot-core/src/test/sandboxRunner.test.ts).
- [x] **KI-20 (P3) Memória Local Cross-Session (`/memory`)** — store Markdown local e auditável (zero nuvem) unificando lições aprendidas (`lessonsService.ts`) e preferências recorrentes com controle de escopo (global/workspace) e opt-in de recall. ✅ Concluído em 2026-12-09: [`memory/memoryService.ts`](../extensions/tarot-core/src/memory/memoryService.ts) (`.tarot/memory/*.md` + `~/.tarot/memory/*.md`, modos `recall: always|relevant|off`, Safe Mode e Workspace Trust), setting `tarot.memory.autoRecall`, comando `tarot.memory.manage` e slash command `/memory` integrados em `turnContextBuilder.ts` para qualquer CLI local; testado em [`memoryService.test.ts`](../extensions/tarot-core/src/test/memoryService.test.ts).
- [x] **KI-21 (P1) Metadados de Spec `.config.kiro`** — ler `.kiro/specs/<slug>/.config.kiro` (`specId`, `specType`, `workflowType`: `requirements-first` vs `design-first`) em `specService.ts` para preservar a ordem exata do stepper e gravar `.config.kiro` ao exportar para `.kiro/`. ✅ Concluído em 2026-12-09 (leitura + stepper): `parseKiroSpecConfig()` / `readKiroSpecConfig()` em [`specService.ts`](../extensions/tarot-core/src/specs/specService.ts) expõem `specId`, `specType` e `workflowType` em `SpecInfo`/`LoadedSpecContext` (exportação coberta em `KI-13`); testado em [`specService.test.ts`](../extensions/tarot-core/src/test/specService.test.ts).
- [x] **KI-22 (P1) MCP `${VAR_NAME}` com Allowlist (`tarot.mcp.approvedEnvVars`) & `timeout`** — expandir `${VAR_NAME}` em `env`/`headers` do `mcp.json` exclusivamente para variáveis explicitamente aprovadas pelo usuário (nunca logar valores expandidos) e honrar `timeout` (ms). ✅ Concluído em 2026-12-09: setting `tarot.mcp.approvedEnvVars` (padrão `[]`) em `package.json`/`package.nls.json`/`tarotConfig.ts`, `expandApprovedMcpEnvVars()` + `timeoutMs` em [`mcpConfigService.ts`](../extensions/tarot-core/src/mcp/mcpConfigService.ts) e sincronizado em `extension.ts` para MCP stdio/remote no ACP sem nunca expor valores expandidos; testado em [`mcpConfigService.test.ts`](../extensions/tarot-core/src/test/mcpConfigService.test.ts).
- [x] **KI-23 (P2) Saída JSON Estruturada em Hooks (`continue`, `suppressOutput`, `systemMessage`, `additionalContext`)** — interpretar JSON estruturado no STDOUT de hooks `command` em `hookEngine.ts` (além de texto puro e `exit 2`), mantendo total compatibilidade com hooks Kiro/Claude sobre qualquer CLI local. ✅ Concluído em 2026-12-09: `parseStructuredHookStdout()` em [`hookEngine.ts`](../extensions/tarot-core/src/hooks/hookEngine.ts) suporta `continue`/`decision: "block"`, `stopReason`/`reason`, `suppressOutput`, `systemMessage` (exibido na UI via `agentPanelView.ts`) e `additionalContext`/`hookSpecificOutput.additionalContext` em `runHooksForTrigger` e `runGitEventHooks`; testado em [`hookEngine.test.ts`](../extensions/tarot-core/src/test/hookEngine.test.ts).

---

## 5. Ordem Recomendada de Execução

1. **Lote P1 — Drop-in Core & Privacidade**: `KI-01 → KI-15 → KI-02 (+ KI-21) → KI-03 → KI-04 → KI-05 → KI-06 → KI-07 → KI-08 → KI-16 (+ KI-22)`
2. **Lote P1 — Protocolo ACP & Validação**: `KI-10 → KI-14`
3. **Lote P2/P3 — Extensões Avançadas & Migração**: `KI-09 → KI-11 → KI-12 → KI-13 → KI-17 → KI-18 → KI-19 → KI-20 → KI-23`

---

## 6. Critérios de Verificação (DoD — 100% Verificados em 2026-12-09)

- [x] `pnpm exec gulp compile-extension:tarot-core` sem erros (0 erros TS) e `node --test "extensions/tarot-core/out/test/**/*.test.js"` 100% verde (**512/512** + **28/28** ao vivo com `TAROT_REAL_CLI=1`).
- [x] `node extensions/tarot-core/esbuild.mts` limpo; manifestos JSON (`package.json`, `package.nls.json`) válidos.
- [x] Nenhuma violação de `AGENTS.md` §2 (`! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin`).
- [x] Workspace não confiável (`trusted = false`) e Safe Mode **nunca** leem nem executam nada de `.tarot/` nem de `.kiro/`.
- [x] Agentes de workspace (`.tarot/agents/`, `.kiro/agents/`, e `/upgrade-agent`) nunca podem injetar regras `allow` (apenas `deny`/`ask`, invariante `M7.10`).
- [x] Arquivos cobertos por `.tarotignore` / `.kiroignore` nunca vazam para contexto de prompt montado pelo Tarot nem são sobrescritos por agentes; negação de repo nunca sobrescreve regra global.
- [x] **Invariante BYOA & Marca Neutra preservadas**: nenhuma funcionalidade introduz chamadas diretas a SDKs/APIs de LLM nem exige `kiro-cli`, e nenhum nome "Kiro" aparece em UI/settings/catálogo/CSS de produção.
