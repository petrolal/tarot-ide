/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { getGlobalKiroDir, getWorkspaceKiroDir, isKiroInteropEnabled } from '../config/kiroInterop';
import { HookDefinition, parseHookFile } from '../hooks/hookTypes';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';
import { McpServerConfig, parseMcpConfigJson, sanitizePluginDataId } from '../mcp/mcpConfigService';
import { parseYamlLite } from '../permissions/yamlLite';
import { parseGitSkillUrl, SkillDefinition, TarotSkillsService } from '../skills/skillsService';

export type PowerScope = 'workspace' | 'global';

export interface PowerPluginManifest {
	readonly name: string;
	readonly description: string;
	readonly keywords: readonly string[];
	readonly version?: string;
	readonly author?: string;
}

export interface PowerDefinition {
	readonly id: string;
	readonly manifest: PowerPluginManifest;
	readonly scope: PowerScope;
	readonly dirPath: string;
	readonly manifestPath: string;
	readonly skills: readonly SkillDefinition[];
	readonly mcpServers: readonly McpServerConfig[];
	/** KI-06: Optional steering Markdown loaded from `dev.kiro/*.md` inside a Kiro Power bundle. */
	readonly steeringContext?: string;
	/** KI-06: Optional Agent Plugins 1.1 hooks loaded from `hooks.json` inside a Power bundle. */
	readonly hooks?: readonly HookDefinition[];
}

export interface PowerActivationResult {
	readonly activePowers: readonly PowerDefinition[];
	readonly skills: readonly SkillDefinition[];
	readonly mcpServers: readonly McpServerConfig[];
	readonly hooks?: readonly HookDefinition[];
	readonly summaryContext?: string;
}

export interface CuratedPowerTemplate {
	readonly id: string;
	readonly name: string;
	readonly version: string;
	readonly author: string;
	readonly description: string;
	readonly keywords: readonly string[];
	readonly skillName: string;
	readonly skillDescription: string;
	readonly skillBodyPtBr: string;
}

/** Offline curated starter Powers available for 1-click installation (zero remote endpoints). */
export const CURATED_POWERS_CATALOG: readonly CuratedPowerTemplate[] = [
	{
		id: 'git-workflow',
		name: 'Git & PR Workflow',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Conventional Commits, atomic branching, diff hygiene, and pre-PR checklists.',
		keywords: ['git', 'commit', 'pr', 'pull request', 'rebase', 'branch', 'merge'],
		skillName: 'git-workflow',
		skillDescription: 'Boas práticas de commits atômicos, revisão de diff e preparação de Pull Requests.',
		skillBodyPtBr: [
			'# Power: Git & PR Workflow',
			'',
			'## Regras de Execução',
			'1. Mantenha commits atômicos, coesos e com mensagens no padrão Conventional Commits em inglês (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`).',
			'2. Antes de commitar, inspecione `git status` e `git diff --stat` para evitar arquivos temporários ou segredos.',
			'3. Em revisões pré-PR, valide regressões, cobertura de testes, segurança e impacto em contratos públicos.',
		].join('\n'),
	},
	{
		id: 'testing-tdd',
		name: 'Testing & TDD Discipline',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Red-Green-Refactor loop, deterministic unit tests, and regression harnesses.',
		keywords: ['test', 'tests', 'tdd', 'unit test', 'coverage', 'jest', 'vitest', 'node:test', 'mocha'],
		skillName: 'testing-tdd',
		skillDescription: 'Fluxo Red-Green-Refactor, isolamento de dependências e testes determinísticos.',
		skillBodyPtBr: [
			'# Power: Testing & TDD Discipline',
			'',
			'## Regras de Execução',
			'1. Para bugs, reproduza a falha em um teste automatizado antes de corrigir o código.',
			'2. Prefira funções puras e injeção de dependências para manter testes rápidos e sem flakiness.',
			'3. Cubra caminhos felizes, bordas (vazio, limites, caracteres especiais) e caminhos de erro/segurança.',
		].join('\n'),
	},
	{
		id: 'security-audit',
		name: 'Security & AppSec Audit',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'OWASP Top 10 checks, injection prevention, SSRF/path traversal guards, and CSP hygiene.',
		keywords: ['security', 'appsec', 'xss', 'ssrf', 'csrf', 'csp', 'injection', 'auth', 'vulnerability'],
		skillName: 'security-audit',
		skillDescription: 'Auditoria de segurança focada em injeção, SSRF, path traversal, CSP e gestão de segredos.',
		skillBodyPtBr: [
			'# Power: Security & AppSec Audit',
			'',
			'## Checklist Obrigatório',
			'1. Nunca concatene entrada do usuário em comandos de shell (`shell: false` obrigatório) ou consultas SQL.',
			'2. Valide confinamento de caminhos (`path.resolve` + verificação de prefixo) em toda operação de escrita/remoção.',
			'3. Em webviews e front-end, aplique CSP estrita com `nonce` e jamais injete HTML bruto com dados não confiáveis (prefira `textContent` e DOM seguro).',
			'4. Nunca registre tokens, chaves de API ou credenciais em logs ou arquivos versionados.',
		].join('\n'),
	},
	{
		id: 'docs-architect',
		name: 'Docs & ADR Architect',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Architecture Decision Records (ADRs), C4/Mermaid diagrams, and concise technical documentation.',
		keywords: ['docs', 'documentation', 'adr', 'readme', 'architecture', 'mermaid', 'diagram'],
		skillName: 'docs-architect',
		skillDescription: 'Escrita de ADRs, diagramas Mermaid claros e documentação sincronizada com o código.',
		skillBodyPtBr: [
			'# Power: Docs & ADR Architect',
			'',
			'## Diretrizes',
			'1. Documente decisões arquiteturais no formato ADR (Contexto, Decisão, Alternativas, Consequências).',
			'2. Use diagramas Mermaid válidos (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`) com rótulos entre aspas quando houver símbolos.',
			'3. Mantenha exemplos executáveis e caminhos de arquivo verificados contra o estado atual do repositório.',
		].join('\n'),
	},
	{
		id: 'api-design',
		name: 'API & Contract Design',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'REST/OpenAPI/GraphQL schema design, backwards compatibility, pagination, and error envelopes.',
		keywords: ['api', 'rest', 'openapi', 'swagger', 'graphql', 'endpoint', 'schema', 'webhook'],
		skillName: 'api-design',
		skillDescription: 'Design de contratos REST/GraphQL, versionamento, paginação e tratamento consistente de erros.',
		skillBodyPtBr: [
			'# Power: API & Contract Design',
			'',
			'## Diretrizes',
			'1. Garanta compatibilidade retroativa ao evoluir payloads (prefira campos aditivos opcionais).',
			'2. Padronize envelopes de erro com código semântico, mensagem acionável e status HTTP adequado.',
			'3. Valide todos os parâmetros de entrada na fronteira com schemas explícitos e limites de paginação.',
		].join('\n'),
	},
	{
		id: 'performance-profiling',
		name: 'Performance Profiling',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Measure before optimizing: flame graphs, Big-O review, N+1 queries, and memory leaks.',
		keywords: ['performance', 'profiling', 'latency', 'memory leak', 'n+1', 'slow', 'optimization', 'benchmark'],
		skillName: 'performance-profiling',
		skillDescription: 'Diagnóstico de performance baseado em medição, não em suposição — perfis, Big-O e consultas N+1.',
		skillBodyPtBr: [
			'# Power: Performance Profiling',
			'',
			'## Regras de Execução',
			'1. Nunca otimize sem medir primeiro — colete um profile (CPU/memória/flame graph) ou benchmark antes e depois de qualquer mudança.',
			'2. Procure por complexidade quadrática ou pior em loops sobre dados de tamanho variável, e consultas N+1 em camadas de dados.',
			'3. Diferencie otimizações que reduzem complexidade algorítmica das que só reduzem constantes — priorize as primeiras quando o input pode crescer.',
			'4. Documente o ganho medido (antes/depois) no resumo da mudança, não apenas a alteração em si.',
		].join('\n'),
	},
	{
		id: 'accessibility-a11y',
		name: 'Accessibility (a11y)',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Semantic HTML, ARIA, keyboard navigation, color contrast, and screen-reader-friendly UI.',
		keywords: ['accessibility', 'a11y', 'aria', 'screen reader', 'wcag', 'contrast', 'keyboard navigation'],
		skillName: 'accessibility-a11y',
		skillDescription: 'Construção de interfaces acessíveis: HTML semântico, ARIA correta, navegação por teclado e contraste adequado.',
		skillBodyPtBr: [
			'# Power: Accessibility (a11y)',
			'',
			'## Checklist Obrigatório',
			'1. Prefira elementos HTML semânticos nativos (`button`, `nav`, `label`) a `div`/`span` com `role` e `onClick` reimplementando comportamento padrão.',
			'2. Toda ação interativa deve ser alcançável e operável só por teclado (Tab, Enter, Espaço, Esc), com foco visível.',
			'3. Nunca transmita informação só por cor — garanta contraste mínimo WCAG AA e um indicador textual/de ícone redundante.',
			'4. Use atributos ARIA apenas para complementar semântica que o HTML nativo não cobre, nunca para substituí-la.',
		].join('\n'),
	},
	{
		id: 'database-design',
		name: 'Database & Schema Design',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Normalization, indexing strategy, migrations, transactions, and data integrity constraints.',
		keywords: ['database', 'sql', 'schema', 'migration', 'index', 'transaction', 'postgres', 'mysql', 'orm'],
		skillName: 'database-design',
		skillDescription: 'Modelagem de dados consistente: normalização, índices, migrações reversíveis e integridade transacional.',
		skillBodyPtBr: [
			'# Power: Database & Schema Design',
			'',
			'## Diretrizes',
			'1. Toda migração de schema deve ser reversível (up/down) e testada contra um banco com dados de exemplo antes de aplicar em produção.',
			'2. Garanta integridade via constraints do próprio banco (FK, UNIQUE, NOT NULL, CHECK) — não confie só em validação na aplicação.',
			'3. Adicione índices com base em padrões de consulta reais (`EXPLAIN`/plano de execução), evitando tanto a falta quanto o excesso de índices.',
			'4. Envolva múltiplas escritas relacionadas em uma transação; nunca deixe estado parcialmente consistente em caso de falha.',
		].join('\n'),
	},
	{
		id: 'frontend-react',
		name: 'Frontend Component Architecture',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Component composition, state colocation, memoization, and render-performance pitfalls (React/Vue/Svelte).',
		keywords: ['react', 'vue', 'svelte', 'component', 'hooks', 'render', 'frontend', 'props', 'state'],
		skillName: 'frontend-component-architecture',
		skillDescription: 'Composição de componentes, colocação de estado e armadilhas comuns de performance de render.',
		skillBodyPtBr: [
			'# Power: Frontend Component Architecture',
			'',
			'## Diretrizes',
			'1. Mantenha estado o mais próximo possível de onde é usado (colocation) — suba para um estado global só quando múltiplos componentes não-relacionados precisarem dele.',
			'2. Prefira composição de componentes pequenos e focados a um componente monolítico com muitas props condicionais.',
			'3. Evite recriar funções/objetos inline em props que disparam re-render de componentes memoizados; meça antes de memoizar preventivamente.',
			'4. Trate efeitos colaterais (fetch, subscriptions) com limpeza explícita para evitar leaks ao desmontar o componente.',
		].join('\n'),
	},
	{
		id: 'css-styling',
		name: 'CSS & Responsive Styling',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Layout systems (flex/grid), responsive breakpoints, specificity management, and design tokens.',
		keywords: ['css', 'style', 'flexbox', 'grid', 'responsive', 'breakpoint', 'tailwind', 'design token'],
		skillName: 'css-styling',
		skillDescription: 'Layout responsivo com flex/grid, gestão de especificidade e uso consistente de design tokens.',
		skillBodyPtBr: [
			'# Power: CSS & Responsive Styling',
			'',
			'## Diretrizes',
			'1. Prefira Flexbox/Grid a posicionamento absoluto ou floats para layouts responsivos.',
			'2. Centralize cores, espaçamentos e tipografia em variáveis/design tokens — evite valores mágicos espalhados pelo CSS.',
			'3. Mantenha a especificidade de seletores baixa e previsível; evite `!important` exceto para sobrescrever estilos de terceiros.',
			'4. Teste o layout nos breakpoints mínimo e máximo declarados, não só no tamanho de tela em que foi desenhado.',
		].join('\n'),
	},
	{
		id: 'error-handling-observability',
		name: 'Error Handling & Observability',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Structured logging, error boundaries, retry/backoff, and actionable alerting without noise.',
		keywords: ['error handling', 'logging', 'observability', 'retry', 'backoff', 'alerting', 'tracing', 'monitoring'],
		skillName: 'error-handling-observability',
		skillDescription: 'Tratamento de erro estruturado, logging acionável e estratégias de retry sem mascarar falhas reais.',
		skillBodyPtBr: [
			'# Power: Error Handling & Observability',
			'',
			'## Diretrizes',
			'1. Nunca engula um erro silenciosamente (`catch` vazio) — logue com contexto suficiente para diagnosticar sem precisar reproduzir.',
			'2. Diferencie erros recuperáveis (retry com backoff exponencial e limite máximo) de erros definitivos que devem propagar e falhar rápido.',
			'3. Logs estruturados (campos, não strings concatenadas) e níveis corretos (error/warn/info) — logs barulhentos escondem o que importa.',
			'4. Erros voltados ao usuário final devem ser acionáveis; detalhes técnicos internos vão para o log, não para a mensagem exibida.',
		].join('\n'),
	},
	{
		id: 'ci-cd-pipelines',
		name: 'CI/CD Pipeline Design',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Fast feedback loops, caching, parallelization, and safe deployment strategies (canary/blue-green).',
		keywords: ['ci', 'cd', 'pipeline', 'github actions', 'deploy', 'canary', 'blue-green', 'rollback'],
		skillName: 'ci-cd-pipelines',
		skillDescription: 'Pipelines de CI/CD rápidos e confiáveis, com estratégia de deploy segura e rollback claro.',
		skillBodyPtBr: [
			'# Power: CI/CD Pipeline Design',
			'',
			'## Diretrizes',
			'1. Otimize para feedback rápido: rode os testes mais prováveis de falhar e mais rápidos primeiro; pararalelize o que for independente.',
			'2. Use cache de dependências/build de forma determinística, com uma chave de cache que reflita exatamente o que invalida o cache.',
			'3. Todo pipeline de deploy precisa de um caminho de rollback claro e testado — não só um caminho de avanço.',
			'4. Prefira estratégias de deploy gradual (canary/blue-green) a substituição direta para mudanças de risco elevado.',
		].join('\n'),
	},
	{
		id: 'code-review-quality',
		name: 'Code Review & Quality Bar',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'What to actually flag in review: correctness, security, and readability — not bikeshedding.',
		keywords: ['code review', 'quality', 'readability', 'style', 'pr review', 'feedback', 'linting'],
		skillName: 'code-review-quality',
		skillDescription: 'Foco de revisão de código em corretude, segurança e legibilidade, evitando bikeshedding estilístico.',
		skillBodyPtBr: [
			'# Power: Code Review & Quality Bar',
			'',
			'## Prioridade de Revisão (nesta ordem)',
			'1. Corretude: a lógica faz o que o PR descreve? Há casos de borda não tratados?',
			'2. Segurança: há injeção, exposição de segredo, ou dado não confiável tratado como confiável?',
			'3. Manutenibilidade: nomes claros, funções com uma responsabilidade, sem duplicação relevante.',
			'4. Estilo/formatação só quando não há lint automático cobrindo — nunca bloqueie um PR por preferência pessoal de estilo.',
		].join('\n'),
	},
	{
		id: 'refactoring-legacy',
		name: 'Refactoring Legacy Code',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Safe incremental refactors with a test net first, strangler-fig pattern, and no big-bang rewrites.',
		keywords: ['refactor', 'legacy', 'technical debt', 'strangler fig', 'migration', 'rewrite'],
		skillName: 'refactoring-legacy',
		skillDescription: 'Refatoração incremental e segura de código legado, com rede de testes antes de qualquer mudança estrutural.',
		skillBodyPtBr: [
			'# Power: Refactoring Legacy Code',
			'',
			'## Regras de Execução',
			'1. Antes de refatorar código sem testes, escreva testes de caracterização que capturem o comportamento ATUAL (mesmo que imperfeito).',
			'2. Prefira mudanças pequenas e reversíveis (strangler fig) a uma reescrita completa de uma vez (big-bang rewrite).',
			'3. Separe commits de refatoração pura (sem mudança de comportamento) de commits que mudam comportamento — nunca misture os dois.',
			'4. Nunca refatore e corrija um bug no mesmo commit; corrija o bug primeiro (com teste de regressão), depois refatore.',
		].join('\n'),
	},
	{
		id: 'concurrency-async',
		name: 'Concurrency & Async Correctness',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Race conditions, deadlocks, promise/async pitfalls, and safe shared-state patterns.',
		keywords: ['concurrency', 'async', 'race condition', 'deadlock', 'promise', 'mutex', 'thread', 'parallel'],
		skillName: 'concurrency-async',
		skillDescription: 'Detecção e prevenção de condições de corrida, deadlocks e armadilhas comuns em código assíncrono.',
		skillBodyPtBr: [
			'# Power: Concurrency & Async Correctness',
			'',
			'## Checklist Obrigatório',
			'1. Identifique todo estado compartilhado entre operações concorrentes e garanta acesso serializado (lock/mutex/fila) ou torne-o imutável.',
			'2. Em código assíncrono, nunca ignore uma Promise/Future rejeitada silenciosamente — toda cadeia async precisa de tratamento de erro.',
			'3. Cuidado com ordem de aquisição de locks/recursos em operações que seguram mais de um — a ordem inconsistente causa deadlock.',
			'4. Prefira operações idempotentes quando houver possibilidade de retry concorrente do mesmo trabalho.',
		].join('\n'),
	},
	{
		id: 'i18n-l10n',
		name: 'Internationalization (i18n/l10n)',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Externalized strings, pluralization, date/number/currency formatting, and RTL-safe layout.',
		keywords: ['i18n', 'l10n', 'internationalization', 'localization', 'translation', 'pluralization', 'rtl'],
		skillName: 'i18n-l10n',
		skillDescription: 'Externalização de strings, pluralização correta, formatação de data/número/moeda e layout seguro para RTL.',
		skillBodyPtBr: [
			'# Power: Internationalization (i18n/l10n)',
			'',
			'## Diretrizes',
			'1. Nunca concatene fragmentos de string traduzidos com lógica de posição fixa — a ordem de palavras varia entre idiomas.',
			'2. Externalize toda string visível ao usuário para um catálogo de tradução; nunca deixe texto hardcoded na UI de produção.',
			'3. Use as APIs de formatação locale-aware da plataforma para datas, números e moeda — nunca formate manualmente com template strings.',
			'4. Trate pluralização com as regras do locale (singular/plural/zero podem variar), não com `count === 1 ? "" : "s"`.',
		].join('\n'),
	},
	{
		id: 'containers-devops',
		name: 'Containers & DevOps Hardening',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Minimal images, non-root users, secret management, and resource limits for containers.',
		keywords: ['docker', 'container', 'kubernetes', 'devops', 'dockerfile', 'compose', 'secrets', 'resource limits'],
		skillName: 'containers-devops',
		skillDescription: 'Imagens de contêiner mínimas e seguras: usuário não-root, segredos fora da imagem, limites de recurso.',
		skillBodyPtBr: [
			'# Power: Containers & DevOps Hardening',
			'',
			'## Checklist Obrigatório',
			'1. Use imagens base mínimas (slim/alpine/distroless) e multi-stage build para não levar ferramentas de build para a imagem final.',
			'2. Nunca rode o processo principal como root dentro do contêiner; crie e use um usuário sem privilégios.',
			'3. Segredos nunca vão para dentro da imagem (nem em `ARG`/`ENV` no Dockerfile) — injete em runtime via secret manager ou variáveis de ambiente do orquestrador.',
			'4. Declare limites de CPU/memória explícitos para todo serviço em produção, evitando que um contêiner afete os demais do mesmo host.',
		].join('\n'),
	},
	{
		id: 'cli-tooling',
		name: 'CLI Tool Design',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Argument parsing, helpful errors, exit codes, non-interactive mode, and shell-safe execution.',
		keywords: ['cli', 'command line', 'argv', 'flags', 'exit code', 'shell', 'terminal tool'],
		skillName: 'cli-tooling',
		skillDescription: 'Design de ferramentas de linha de comando: parsing de argumentos robusto, exit codes corretos e execução segura de shell.',
		skillBodyPtBr: [
			'# Power: CLI Tool Design',
			'',
			'## Diretrizes',
			'1. Retorne exit code 0 só em sucesso real; use códigos distintos para diferentes classes de falha quando scripts precisarem diferenciar.',
			'2. Mensagens de erro devem dizer o que deu errado E o que fazer a seguir — nunca só um stack trace cru para o usuário final.',
			'3. Sempre que o processo chamar outro comando, use `spawn`/`execve` com `shell: false` e array de argumentos — nunca interpole entrada do usuário em uma string de shell.',
			'4. Suporte um modo não-interativo explícito (flag `--yes`/`--non-interactive`) para uso em scripts e CI, sem prompts bloqueantes.',
		].join('\n'),
	},
	{
		id: 'state-management',
		name: 'Application State Management',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Single source of truth, derived state, normalized shape, and avoiding redundant/stale copies.',
		keywords: ['state', 'state management', 'redux', 'store', 'normalization', 'derived state', 'single source of truth'],
		skillName: 'state-management',
		skillDescription: 'Modelagem de estado de aplicação com fonte única de verdade, estado derivado e forma normalizada.',
		skillBodyPtBr: [
			'# Power: Application State Management',
			'',
			'## Diretrizes',
			'1. Mantenha uma única fonte de verdade por informação — nunca duplique o mesmo dado em dois lugares do estado que podem dessincronizar.',
			'2. Prefira computar valores derivados (totais, filtros, contagens) a partir do estado base em vez de armazená-los e mantê-los sincronizados manualmente.',
			'3. Normalize coleções (por id, não arrays aninhados) quando houver atualização frequente de itens individuais.',
			'4. Isole efeitos colaterais (chamadas de rede, persistência) da lógica pura de transição de estado para manter ambos testáveis isoladamente.',
		].join('\n'),
	},
	{
		id: 'dependency-management',
		name: 'Dependency & Supply-Chain Hygiene',
		version: '1.0.0',
		author: 'Tarot IDE',
		description: 'Lockfile discipline, vulnerability triage, minimal dependency surface, and version pinning strategy.',
		keywords: ['dependency', 'dependencies', 'lockfile', 'npm', 'package', 'vulnerability', 'supply chain', 'cve'],
		skillName: 'dependency-management',
		skillDescription: 'Higiene de dependências: lockfile consistente, triagem de vulnerabilidades e superfície mínima de pacotes.',
		skillBodyPtBr: [
			'# Power: Dependency & Supply-Chain Hygiene',
			'',
			'## Diretrizes',
			'1. Sempre commite o lockfile e instale com o comando que respeita ele exatamente (`--frozen-lockfile`/`npm ci`), nunca gerando um novo lockfile em CI.',
			'2. Antes de adicionar uma dependência nova, avalie se o ganho justifica a superfície de risco — prefira a biblioteca padrão quando suficiente.',
			'3. Ao triar uma vulnerabilidade reportada, avalie se o código do projeto realmente exercita o caminho vulnerável antes de tratar como urgente.',
			'4. Atualize dependências em lotes pequenos e testáveis, não em uma atualização massiva única difícil de revisar ou revertir.',
		].join('\n'),
	},
];

function sanitizePowerId(raw: string): string {
	return raw.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^\.+/, '');
}

/** Parses a Power `plugin.json` manifest (Agent Plugins format). Pure — unit-testable. */
export function parsePowerManifest(raw: unknown, fallbackName: string): PowerPluginManifest | undefined {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName;
	const description = typeof obj.description === 'string' ? obj.description.trim() : '';
	const keywords = Array.isArray(obj.keywords)
		? obj.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0).map(k => k.trim().toLowerCase())
		: [];
	const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : undefined;
	// KI-06: Support both string `"author": "Tarot IDE"` and `agent-plugins.org` object `"author": { "name": "Supabase" }`.
	let author: string | undefined;
	if (typeof obj.author === 'string' && obj.author.trim()) {
		author = obj.author.trim();
	} else if (obj.author && typeof obj.author === 'object' && !Array.isArray(obj.author)) {
		const authorName = (obj.author as Record<string, unknown>).name;
		if (typeof authorName === 'string' && authorName.trim()) {
			author = authorName.trim();
		}
	}
	return { name, description, keywords, version, author };
}

/** Parses a legacy/compat `POWER.md` manifest with YAML frontmatter. Pure — unit-testable. */
export function parsePowerMarkdown(raw: string, fallbackName: string): {
	readonly manifest: PowerPluginManifest;
	readonly body: string;
} {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return {
			manifest: { name: fallbackName, description: '', keywords: [] },
			body: raw.trim(),
		};
	}
	let meta: Record<string, unknown> = {};
	try {
		const parsed = parseYamlLite(match[1]);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			meta = parsed as Record<string, unknown>;
		}
	} catch {
		// Ignore malformed frontmatter
	}
	const manifest = parsePowerManifest(meta, fallbackName) ?? { name: fallbackName, description: '', keywords: [] };
	return { manifest, body: match[2].trim() };
}

/**
 * Activates Powers on demand when the prompt mentions any of their declared `keywords` (or
 * `/power:<id>`, `#<id>`, `/<id>`), and naturally deactivates them on subsequent turns when the
 * topic changes. Pure — unit-testable.
 */
export function matchPowersForPrompt(powers: readonly PowerDefinition[], prompt: string): PowerActivationResult {
	const promptLower = prompt.toLowerCase();
	const activePowers: PowerDefinition[] = [];

	for (const power of powers) {
		const idLower = power.id.toLowerCase();
		const escapedId = idLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const explicit = new RegExp(`(?:^|\\s)(?:/power:|#|/)${escapedId}(?:\\b|$)`, 'i').test(promptLower);
		const keywordHit = power.manifest.keywords.some(kw => {
			const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			return new RegExp(`(?:^|[^a-z0-9_])${escaped}(?:[^a-z0-9_]|$)`, 'i').test(promptLower);
		});
		if (explicit || keywordHit) {
			activePowers.push(power);
		}
	}

	const skills = activePowers.flatMap(p => p.skills);
	const mcpServers = activePowers.flatMap(p => p.mcpServers);
	const hooks = activePowers.flatMap(p => p.hooks ?? []);
	const steeringSections = activePowers
		.filter(p => Boolean(p.steeringContext))
		.map(p => `#### Power Steering (${p.manifest.name})\n${p.steeringContext}`);
	const header = activePowers.length > 0
		? `Active Powers: ${activePowers.map(p => `${p.manifest.name} (${p.skills.length} skills, ${p.mcpServers.length} MCP servers)`).join(', ')}`
		: undefined;
	const summaryContext = header
		? [header, ...steeringSections].join('\n\n')
		: undefined;

	return { activePowers, skills, mcpServers, hooks, summaryContext };
}

/**
 * Discovers, installs, creates and removes Powers (`plugin.json` or `POWER.md` + optional
 * `skills/` + optional `mcp.json`) from `.tarot/powers/` (workspace) and `~/.tarot/powers/`
 * (global).
 */
export class TarotPowersService {
	constructor(private readonly skillsService: TarotSkillsService) { }

	getGlobalPowersDir(): string {
		return path.join(os.homedir(), '.tarot', 'powers');
	}

	getGlobalKiroPowersDir(): string {
		return path.join(getGlobalKiroDir(), 'powers');
	}

	getWorkspacePowersDir(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'powers');
	}

	getWorkspaceKiroPowersDir(workspaceRoot: string): string {
		return path.join(getWorkspaceKiroDir(workspaceRoot), 'powers');
	}

	getCuratedCatalog(): readonly CuratedPowerTemplate[] {
		return CURATED_POWERS_CATALOG;
	}

	/**
	 * `trusted` is mandatory (TD-16, AGENTS.md §2d): workspace powers under `.tarot/powers/` and
	 * `.kiro/powers/` are skipped unless `trusted === true`, even if a caller passes a real `workspaceRoot`.
	 */
	async discover(
		workspaceRoot: string | undefined,
		trusted: boolean,
		options?: { readonly includeKiro?: boolean },
	): Promise<PowerDefinition[]> {
		if (isTarotSafeModeActive()) {
			return [];
		}
		const includeKiro = options?.includeKiro ?? isKiroInteropEnabled();
		const byId = new Map<string, PowerDefinition>();
		if (includeKiro) {
			for (const p of await this.readPowersDir(this.getGlobalKiroPowersDir(), 'global')) {
				byId.set(p.id.toLowerCase(), p);
			}
		}
		for (const p of await this.readPowersDir(this.getGlobalPowersDir(), 'global')) {
			byId.set(p.id.toLowerCase(), p);
		}
		if (workspaceRoot && trusted) {
			if (includeKiro) {
				for (const p of await this.readPowersDir(this.getWorkspaceKiroPowersDir(workspaceRoot), 'workspace')) {
					byId.set(p.id.toLowerCase(), p);
				}
			}
			for (const p of await this.readPowersDir(this.getWorkspacePowersDir(workspaceRoot), 'workspace')) {
				byId.set(p.id.toLowerCase(), p);
			}
		}
		return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
	}

	async readSinglePower(powerDir: string, id: string, scope: PowerScope): Promise<PowerDefinition | undefined> {
		const pluginFile = path.join(powerDir, 'plugin.json');
		const powerMdFile = path.join(powerDir, 'POWER.md');
		let manifest: PowerPluginManifest | undefined;
		let manifestPath = pluginFile;
		let inlinePowerSkill: SkillDefinition | undefined;

		try {
			const raw = JSON.parse(await fs.readFile(pluginFile, 'utf8'));
			manifest = parsePowerManifest(raw, id);
		} catch {
			// Try POWER.md fallback
			try {
				const rawMd = await fs.readFile(powerMdFile, 'utf8');
				const parsedMd = parsePowerMarkdown(rawMd, id);
				manifest = parsedMd.manifest;
				manifestPath = powerMdFile;
				if (parsedMd.body) {
					inlinePowerSkill = {
						id,
						name: parsedMd.manifest.name,
						description: parsedMd.manifest.description,
						scope: 'power',
						dirPath: powerDir,
						skillFilePath: powerMdFile,
						body: parsedMd.body,
						hasScripts: false,
						hasReferences: false,
					};
				}
			} catch {
				return undefined;
			}
		}

		if (!manifest) {
			return undefined;
		}
		const dirSkills = await this.skillsService.readSkillsDir(path.join(powerDir, 'skills'), 'power');
		const skills = inlinePowerSkill && dirSkills.length === 0 ? [inlinePowerSkill] : dirSkills;
		let mcpServers: McpServerConfig[] = [];
		try {
			const mcpPath = path.join(powerDir, 'mcp.json');
			const mcpRaw = JSON.parse(await fs.readFile(mcpPath, 'utf8'));
			const pluginDataDir = path.join(os.homedir(), '.tarot', 'plugin-data', sanitizePluginDataId(id));
			mcpServers = parseMcpConfigJson(mcpRaw, mcpPath, scope, {
				pluginContext: { pluginRoot: powerDir, pluginDataDir },
			}).servers;
		} catch {
			// Optional mcp.json
		}

		// KI-06: Optional Kiro Power steering files under `dev.kiro/*.md`
		let steeringContext: string | undefined;
		try {
			const devKiroDir = path.join(powerDir, 'dev.kiro');
			const mdEntries = (await fs.readdir(devKiroDir, { withFileTypes: true }))
				.filter(e => e.isFile() && e.name.toLowerCase().endsWith('.md'))
				.sort((a, b) => a.name.localeCompare(b.name));
			const parts: string[] = [];
			for (const entry of mdEntries) {
				const content = (await fs.readFile(path.join(devKiroDir, entry.name), 'utf8')).trim();
				if (content) {
					parts.push(content);
				}
			}
			if (parts.length > 0) {
				steeringContext = parts.join('\n\n');
			}
		} catch {
			// Optional dev.kiro/
		}

		// KI-06: Optional Agent Plugins 1.1 `hooks.json` (accepts v1 file, legacy object, or bare array)
		let hooks: readonly HookDefinition[] | undefined;
		try {
			const hooksPath = path.join(powerDir, 'hooks.json');
			const hooksRaw = JSON.parse(await fs.readFile(hooksPath, 'utf8'));
			const collectedHooks: HookDefinition[] = [];
			if (Array.isArray(hooksRaw)) {
				for (const item of hooksRaw) {
					const single = parseHookFile(item, hooksPath, scope);
					if (single.hooks.length > 0) {
						collectedHooks.push(...single.hooks);
					} else if (item && typeof item === 'object') {
						const wrapped = parseHookFile({ version: 'v1', hooks: [item] }, hooksPath, scope);
						collectedHooks.push(...wrapped.hooks);
					}
				}
			} else {
				const parsedHooks = parseHookFile(hooksRaw, hooksPath, scope);
				collectedHooks.push(...parsedHooks.hooks);
			}
			if (collectedHooks.length > 0) {
				hooks = collectedHooks;
			}
		} catch {
			// Optional hooks.json
		}

		return { id, manifest, scope, dirPath: powerDir, manifestPath, skills, mcpServers, steeringContext, hooks };
	}

	private async readPowersDir(dirPath: string, scope: PowerScope): Promise<PowerDefinition[]> {
		let entries;
		try {
			entries = await fs.readdir(dirPath, { withFileTypes: true });
		} catch {
			return [];
		}
		const results: PowerDefinition[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory()) {
				continue;
			}
			const powerDir = path.join(dirPath, entry.name);
			const def = await this.readSinglePower(powerDir, entry.name, scope);
			if (def) {
				results.push(def);
			}
		}
		return results;
	}

	/** Installs a Power from a local folder containing `plugin.json` or `POWER.md`. */
	async installFromLocalFolder(sourceDir: string, targetRootDir: string, overrideId?: string): Promise<PowerDefinition> {
		const hasPlugin = await fs.access(path.join(sourceDir, 'plugin.json')).then(() => true).catch(() => false);
		const hasPowerMd = await fs.access(path.join(sourceDir, 'POWER.md')).then(() => true).catch(() => false);
		if (!hasPlugin && !hasPowerMd) {
			throw new Error('Power folder must contain plugin.json or POWER.md.');
		}
		const folderName = sanitizePowerId(overrideId ?? path.basename(sourceDir));
		if (!folderName || folderName === '.' || folderName === '..') {
			throw new Error('Invalid power identifier.');
		}
		const targetRootAbs = path.resolve(targetRootDir);
		const destDir = path.resolve(targetRootAbs, folderName);
		if (!destDir.startsWith(targetRootAbs + path.sep)) {
			throw new Error('Power destination escapes the powers directory.');
		}
		await fs.mkdir(targetRootAbs, { recursive: true });
		await fs.cp(sourceDir, destDir, {
			recursive: true,
			force: true,
			filter: src => path.basename(src) !== '.git',
		});
		const scope: PowerScope = targetRootAbs === path.resolve(this.getGlobalPowersDir()) ? 'global' : 'workspace';
		const installed = await this.readSinglePower(destDir, folderName, scope);
		if (!installed) {
			throw new Error('Installed power manifest could not be parsed.');
		}
		return installed;
	}

	/**
	 * Installs a Power from a public GitHub/GitLab URL (optionally with `/tree/<branch>/<subpath>`)
	 * using `git clone --depth 1` with `{ shell: false }` and hardened URL validation.
	 */
	async installFromGitUrl(rawUrl: string, targetRootDir: string): Promise<PowerDefinition> {
		const parsed = parseGitSkillUrl(rawUrl);
		if (!parsed) {
			throw new Error('Provide a valid https:// GitHub or GitLab repository URL.');
		}
		const gitPath = await resolveBinaryPath('git');
		if (!gitPath) {
			throw new Error('git was not found on PATH.');
		}
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-power-import-'));
		try {
			const cloneArgs = ['clone', '--depth', '1'];
			if (parsed.branch) {
				cloneArgs.push('--branch', parsed.branch);
			}
			cloneArgs.push('--', parsed.repoUrl, tmpDir);
			const res = await execSimple(gitPath, cloneArgs, 60_000);
			if (res.exitCode !== 0) {
				throw new Error(res.stderr.trim() || `git clone failed (exit ${res.exitCode}).`);
			}
			const tmpRootAbs = path.resolve(tmpDir);
			const sourceDir = parsed.subpath ? path.resolve(tmpRootAbs, parsed.subpath) : tmpRootAbs;
			if (sourceDir !== tmpRootAbs && !sourceDir.startsWith(tmpRootAbs + path.sep)) {
				throw new Error('Power subpath escapes the cloned repository.');
			}
			const fallbackName = parsed.subpath ? undefined : parsed.repoName;
			return await this.installFromLocalFolder(sourceDir, targetRootDir, fallbackName);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
		}
	}

	/** Materializes a Power from `CURATED_POWERS_CATALOG` into `targetRootDir`. */
	async installCuratedPower(powerId: string, targetRootDir: string): Promise<PowerDefinition> {
		const template = CURATED_POWERS_CATALOG.find(p => p.id === powerId);
		if (!template) {
			throw new Error(`Curated power "${powerId}" not found.`);
		}
		const targetRootAbs = path.resolve(targetRootDir);
		const destDir = path.resolve(targetRootAbs, template.id);
		if (!destDir.startsWith(targetRootAbs + path.sep)) {
			throw new Error('Power destination escapes the powers directory.');
		}
		const skillDir = path.join(destDir, 'skills', template.skillName);
		await fs.mkdir(skillDir, { recursive: true });
		const manifestObj = {
			name: template.name,
			version: template.version,
			author: template.author,
			description: template.description,
			keywords: [...template.keywords],
		};
		await fs.writeFile(path.join(destDir, 'plugin.json'), JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');
		const skillMd = [
			'---',
			`name: ${template.skillName}`,
			`description: ${template.skillDescription}`,
			'---',
			'',
			template.skillBodyPtBr,
			'',
		].join('\n');
		await fs.writeFile(path.join(skillDir, 'SKILL.md'), skillMd, 'utf8');
		const scope: PowerScope = targetRootAbs === path.resolve(this.getGlobalPowersDir()) ? 'global' : 'workspace';
		const installed = await this.readSinglePower(destDir, template.id, scope);
		if (!installed) {
			throw new Error('Failed to load installed curated power.');
		}
		return installed;
	}

	/** Creates a custom Power scaffold (`plugin.json` + `skills/<id>/SKILL.md`) with path confinement. */
	async createPowerTemplate(
		targetRootDir: string,
		rawId: string,
		description: string,
		keywords: readonly string[],
	): Promise<PowerDefinition> {
		const folderName = sanitizePowerId(rawId);
		if (!folderName || folderName === '.' || folderName === '..') {
			throw new Error('Invalid power identifier.');
		}
		const targetRootAbs = path.resolve(targetRootDir);
		const destDir = path.resolve(targetRootAbs, folderName);
		if (!destDir.startsWith(targetRootAbs + path.sep)) {
			throw new Error('Power destination escapes the powers directory.');
		}
		const skillDir = path.join(destDir, 'skills', folderName);
		await fs.mkdir(skillDir, { recursive: true });
		const cleanKeywords = keywords.map(k => k.trim().toLowerCase()).filter(Boolean);
		const manifestObj = {
			name: folderName,
			version: '0.1.0',
			description: description.trim() || `Power personalizado ${folderName}.`,
			keywords: cleanKeywords.length > 0 ? cleanKeywords : [folderName],
		};
		await fs.writeFile(path.join(destDir, 'plugin.json'), JSON.stringify(manifestObj, null, 2) + '\n', 'utf8');
		const skillMd = [
			'---',
			`name: ${folderName}`,
			`description: ${manifestObj.description}`,
			'---',
			'',
			`# Power: ${folderName}`,
			'',
			'## Instruções',
			'1. Descreva aqui as regras de domínio ativadas sob demanda por este Power.',
			'2. Opcionalmente adicione `mcp.json` na raiz do Power para acoplar servidores MCP.',
			'',
		].join('\n');
		await fs.writeFile(path.join(skillDir, 'SKILL.md'), skillMd, 'utf8');
		const scope: PowerScope = targetRootAbs === path.resolve(this.getGlobalPowersDir()) ? 'global' : 'workspace';
		const created = await this.readSinglePower(destDir, folderName, scope);
		if (!created) {
			throw new Error('Failed to load created power.');
		}
		return created;
	}

	/** Safely removes an installed Power after verifying strict containment inside allowed roots. */
	async uninstallPower(powerDir: string, allowedRoots: readonly string[]): Promise<void> {
		const targetAbs = path.resolve(powerDir);
		const isContained = allowedRoots.some(root => {
			const rootAbs = path.resolve(root);
			return targetAbs !== rootAbs && targetAbs.startsWith(rootAbs + path.sep);
		});
		if (!isContained) {
			throw new Error('Refusing to uninstall power outside allowed powers directories.');
		}
		await fs.rm(targetAbs, { recursive: true, force: false });
	}
}
