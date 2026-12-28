<div align="center">

# Digital Flowers — Floricultura em Código

**Ateliê interativo e plataforma web para montar buquês 3D em arte ASCII/partículas, cartas com lacre animado, trilha sonora via Spotify e links privados com proteção opcional por PIN.**

Inspirado em animações procedurais românticas em código, construído 100% em **TypeScript** com arquitetura em camadas, **MongoDB**, motor gráfico **WebGL2 / Three.js + Shaders GLSL** em tempo real e deploy unificado em **K3s (Oracle VM ARM64)**.

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22+-339933?style=for-the-badge&logo=node.js&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?style=for-the-badge&logo=fastify&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-8_Atlas-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Three.js](https://img.shields.io/badge/Three.js-WebGL2-000000?style=for-the-badge&logo=three.js&logoColor=white)

![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-4-3E67B1?style=flat-square&logo=zod&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-5-6E9F18?style=flat-square&logo=vitest&logoColor=white)
![ESLint](https://img.shields.io/badge/ESLint-9_Strict-4B32C3?style=flat-square&logo=eslint&logoColor=white)
![K3s](https://img.shields.io/badge/K3s-Oracle_ARM64-FFC61C?style=flat-square&logo=kubernetes&logoColor=black)
![Cloudflare Tunnel](https://img.shields.io/badge/Cloudflare-Tunnel-F38020?style=flat-square&logo=cloudflare&logoColor=white)

</div>

---

## 📋 Sumário

- [Tecnologias](#-tecnologias)
- [Módulos e Funcionalidades](#-módulos-e-funcionalidades)
- [Arquitetura em Camadas](#-arquitetura-em-camadas)
- [Estrutura do Monorepo](#-estrutura-do-monorepo)
- [Segurança (OWASP Top 10 / ASVS)](#-segurança-owasp-top-10--asvs)
- [Instalação e Execução Local](#-instalação-e-execução-local)
- [Variáveis de Ambiente](#-variáveis-de-ambiente)
- [Scripts npm](#-scripts-npm)
- [Catálogo de Endpoints](#-catálogo-de-endpoints)
- [Testes Automatizados](#-testes-automatizados)
- [Deploy K3s (ARM64) & CI/CD](#-deploy-k3s-arm64--cicd)

---

## 🛠 Tecnologias

| Camada | Tecnologias |
| :--- | :--- |
| **Domínio (`@digital-flowers/domain`)** | TypeScript strict, Zod 4, guardas anti-NoSQLi, catálogo paramétrico inicial |
| **Motor 3D/ASCII (`@digital-flowers/engine`)** | Three.js, WebGL2, Shaders GLSL customizados, `UnrealBloomPass`, `MediaRecorder` |
| **API (`@digital-flowers/api`)** | Node.js 22+ (ESM), Fastify 5, `@fastify/static` 11, Helmet, CORS, Cookie, Rate Limit |
| **Banco de Dados** | MongoDB 8+ / MongoDB Atlas (`mongodb` driver oficial v8, índices únicos e TTL) |
| **Segurança & Auth** | `node:crypto` `scrypt` (RFC 7914), sessões stateful SHA-256, `HttpOnly` + CSRF |
| **Frontend (`@digital-flowers/web`)** | React 19, Vite 6, Tailwind CSS v4, React Router 7, Lucide Icons |
| **Qualidade & Testes** | Vitest 5, `mongodb-memory-server`, ESLint 9 (`strictTypeChecked`) |
| **Infra & Deploy** | Docker multi-stage (ARM64, sem Nginx), K3s, Traefik, Cloudflare Tunnel, GitHub Actions |

---

## 🚀 Módulos e Funcionalidades

1. **Catálogo Botânico 100% Paramétrico (Zero Hardcode):**
   - Não existe `if (flower === 'rose')` no motor. Cada espécie é um documento no MongoDB contendo parâmetros matemáticos (`botanicalForm`, `petalLayers`, `petalsPerLayer`, `radialHarmonic`, `cupCurvature`, `spiralTwist`, `bloomSpread`, `centerStyle`, `stemCurvature`, `leafPairs`, `leafShape`, `headCount`).
   - Seed inicial idempotente com **16 espécies de flores** (*Rosa Clássica, Tulipa Aveludada, Girassol Dourado, Lírio Stargazer, Orquídea da Lua, Peônia Rosada, Margarida do Campo, Lavanda de Provença, Flor de Cerejeira, Dália Carmim, Cravo Aveludado, Copo-de-Leite, Lírio-Aranha Vermelho, Mosquitinho/Gipsófila, Hortênsia Imperial e Flor de Lótus*), **9 paletas**, **5 embrulhos**, **4 laços**, **4 lacres**, **3 conjuntos ASCII** e **8 templates de cena**.
2. **Motor Gráfico WebGL2 / Three.js com Animações Combináveis (`60 FPS`):**
   - Pós-processamento ASCII sobre silhueta 3D suavizada de alta definição (`fine` / `balanced` / `bold`), **3 modos gráficos** (`ascii-3d`, `particles`, `hybrid`), **Bloom/Glow** ajustável, exposição e cenários de fundo personalizáveis (incluindo cor hex livre).
   - **Estúdio de Animações Combináveis:** misture livremente qualquer introdução (*Envelope + Carta*, *Vórtice de Pétalas*, *Caules Crescendo*, *Direto no Buquê*), estilo de abertura, borboletas 3D (*Morpho Azul*, *Enxame Dourado*, *Enxame da Paleta*), coreografia de câmera (*Balanço*, *Macro Close-up*, *Giro 360°*, *Subida Dramática*), **pétalas 3D caindo**, **vaga-lumes dourados**, **céu estrelado**, **constelação de coração** e **órbita 360° + zoom interativo**.
3. **Autenticação Local + Google OAuth 2.0 (Auto-Cadastro):**
   - Login por e-mail/senha (`scrypt` RFC 7914) ou **Continuar com Google** (OAuth 2.0 Authorization Code + PKCE S256 + verificação criptográfica RS256 via Google JWKS nativa em `node:crypto`), criando a conta de criador automaticamente no primeiro acesso ou vinculando contas existentes pelo e-mail verificado.
4. **Ateliê da Floricultura (`/`) & Laboratório de Catálogo:**
   - Estúdio responsivo (Desktop e Mobile) com 8 presets inspirados em vídeos, controle individual de escala/paleta/quantidade por flor, **Catálogo Lab** para cadastrar novas flores e paletas 3D ao vivo, e exportação para **vídeo (MP4 / WebM)**, **PNG** e **QR Code SVG**.
5. **Experiência Privada (`/g/:shareToken`) com Autoplay Musical Garantido:**
   - Tela cheia mobile-first (`100dvh`) com link aleatório de 256 bits e proteção opcional por **pergunta secreta / PIN**.
   - Seletor visual de **Waveform & Melhores Trechos** no Ateliê com resolução server-side de prévias de refrão (Spotify + iTunes/Deezer) e player nativo sincronizado ao toque em *"Toque para abrir seu presente"*, garantindo início automático da música no iOS, Android e Desktop (com fallback Spotify Embed).

---

## 🏗 Arquitetura em Camadas

O projeto roda em produção como **um único container Node.js/Fastify (sem Nginx)**: a API atende `/api/v1/*`, `/healthz` e `/readyz`, e serve diretamente o bundle compilado de `apps/web/dist` via `@fastify/static` (seguindo o mesmo padrão do `painel-vm`).

```mermaid
flowchart LR
    USER["Navegador / Celular"] --> CF["Cloudflare Tunnel (TLS)"]
    CF --> TRAEFIK["Traefik Ingress (K3s)"]
    TRAEFIK --> APP["Container Único: digital-flowers\nFastify 5 + @fastify/static"]

    subgraph API["Camadas da API (apps/api)"]
        R["routes"] --> C["controllers"]
        C --> S["services"]
        S --> REP["repositories"]
        MW["middlewares\n(NoSQLi, Auth, CSRF, Rate Limit)"] -.-> R
        SC["schemas (Zod 4)"] -.-> C
    end

    APP --> API
    APP --> SPA["apps/web/dist\nReact 19 + Three.js"]
    REP --> MONGO[("MongoDB Atlas\n(users, sessions, catalog_*, gifts, audit_logs)")]
    S --> SPOTIFY["Spotify Web API\n(Proxy OAuth2)"]
```

---

## 📁 Estrutura do Monorepo

```text
digital-flowers/
├── .github/workflows/
│   └── deploy.yml                # CI/CD: verify -> build ARM64 -> push Docker Hub -> K3s rollout
├── deploy/
│   ├── DEPLOY.md                 # Guia completo de provisionamento e operação no K3s
│   ├── namespace.yaml            # Namespace digital-flowers-prod
│   ├── digital-flowers.yaml      # Deployment + Service unificados (non-root)
│   ├── digital-flowers-ingress.yaml
│   ├── digital-flowers-configmap.example.yaml
│   └── digital-flowers-secrets.example.yaml
├── packages/
│   ├── domain/                   # Schemas Zod 4, guardas anti-NoSQLi e dataset inicial
│   └── engine/                   # Geradores botânicos 3D, shaders GLSL, timeline e exportador
├── apps/
│   ├── api/                      # Backend em camadas (config, database, schemas, repositories, services, middlewares, controllers, routes, scripts)
│   └── web/                      # Frontend React 19 + Vite 6 + Tailwind CSS v4
├── Dockerfile                    # Build multi-stage nativo (zero QEMU Node, zero Nginx)
├── docker-compose.yml            # MongoDB 8 local opcional para desenvolvimento
├── eslint.config.mjs             # ESLint 9 strictTypeChecked
└── tsconfig.base.json            # TypeScript strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes
```

---

## 🔒 Segurança (OWASP Top 10 / ASVS)

- **Armazenamento de Segredos (A02):** `scrypt` nativo do `node:crypto` (RFC 7914, `N=32768`, `r=8`, `p=1`, salt aleatório de 16 bytes e comparação em tempo constante com `timingSafeEqual`).
- **Sessões & CSRF (A07):** sessões stateful no MongoDB armazenando apenas SHA-256 do token; cookies `HttpOnly`, `SameSite=Lax`, `Secure` em produção; header `X-CSRF-Token` validado contra o cookie e o hash da sessão em rotas mutáveis.
- **Anti-NoSQL Injection (A03):** hook `preValidation` rejeita recursivamente qualquer chave contendo `$`, `.`, `\0` ou chaves de *prototype pollution* (`__proto__`, `constructor`, `prototype`) no `body`, `query` e `params`.
- **Anti-IDOR & Privacidade (A01):** toda operação autenticada filtra estritamente por `ownerId`; DTOs públicos nunca expõem `ownerId`, `passcodeHash`, `shareTokenHash` ou metadados internos.
- **Bloqueio de Força Bruta & Rate Limit (A04/A07):** limites globais e dedicados para login e desbloqueio de presentes com lockout temporário após exceder `maxAttempts`.
- **Hardening HTTP (A05):** `@fastify/helmet` com CSP estrita, `Cache-Control: no-store` em `/api/*`, `trustProxy: ['loopback', 'uniquelocal']`, container executando como usuário não-root (`dfapp:1001`) e `npm audit --omit=dev` verificado no CI com **0 vulnerabilidades**.

---

## 💻 Instalação e Execução Local

### Pré-requisitos
- **Node.js 22+** e **npm 10+**
- **MongoDB Atlas** ou **Docker** (para o `docker-compose.yml` local)

```bash
# 1. Configure as variáveis de ambiente
cp .env.example .env

# 2. (Opcional) Suba o MongoDB 8 local via Docker
docker compose up -d

# 3. Instale dependências
npm install

# 4. Popule o catálogo dinâmico e crie seu usuário admin
npm run seed:api
npm run bootstrap:admin

# 5. Rode API e Web em modo desenvolvimento (em dois terminais)
npm run dev:api
npm run dev:web
```

Acesse `http://localhost:5173` para abrir o Ateliê.

---

## ⚙️ Variáveis de Ambiente

Todas as configurações ficam documentadas em [.env.example](.env.example) (zero fallbacks inseguros no código):

| Variável | Descrição |
| :--- | :--- |
| `NODE_ENV`, `API_HOST`, `API_PORT`, `LOG_LEVEL` | Modo de execução (`development` / `test` / `production`), bind e nível de log |
| `MONGODB_URI`, `MONGODB_DB_NAME` | URI de conexão (Atlas `mongodb+srv://...` ou local) e nome do banco |
| `SESSION_SECRET`, `SESSION_TTL_HOURS` | Segredo aleatório (mín. 32 chars) e duração da sessão |
| `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME` | Nomes dos cookies de sessão e proteção CSRF |
| `ALLOW_PUBLIC_REGISTRATION` | `false` por padrão (modo privado de criador único) |
| `CORS_ALLOWED_ORIGINS`, `PUBLIC_APP_URL` | Allowlist de origens permitidas e URL pública |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `SPOTIFY_EMBED_ORIGIN` | Credenciais do app Spotify (server-side) e origem permitida do embed |
| `RATE_LIMIT_MAX_GLOBAL`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_AUTH`, `RATE_LIMIT_MAX_UNLOCK` | Limites de taxa globais e sensíveis |
| `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` | Usadas apenas no script idempotente `bootstrap:admin` |

---

## 📦 Scripts npm

| Script | Descrição |
| :--- | :--- |
| `npm run build` | Compila `domain`, `engine`, `api` e o bundle Vite de `web` |
| `npm run typecheck` | Executa `tsc --noEmit` estrito nos 4 workspaces |
| `npm run lint` | Executa ESLint 9 (`strictTypeChecked`) em `src/` e `tests/` |
| `npm test` | Executa todas as suítes Vitest (`domain`, `engine`, `api`, `web`) |
| `npm run dev:api` / `npm run dev:web` | Inicia API e frontend em modo desenvolvimento |
| `npm run seed:api` | Popula/atualiza de forma idempotente o catálogo no MongoDB |
| `npm run bootstrap:admin` | Cria o usuário admin inicial a partir das env vars |

---

## 🔌 Catálogo de Endpoints

| Método | Rota | Acesso | Descrição |
| :--- | :--- | :--- | :--- |
| `GET` | `/healthz` | Público | Liveness probe |
| `GET` | `/readyz` | Público | Readiness probe (valida ping no MongoDB) |
| `POST` | `/api/v1/auth/login` | Público (rate limit) | Autentica e cria sessão + cookies `HttpOnly`/CSRF |
| `POST` | `/api/v1/auth/register` | Controlado por env | Registro (bloqueado quando `ALLOW_PUBLIC_REGISTRATION=false`) |
| `POST` | `/api/v1/auth/logout` | Auth + CSRF | Revoga sessão no MongoDB e limpa cookies |
| `GET` | `/api/v1/auth/me` | Auth | Dados públicos do usuário autenticado |
| `GET` | `/api/v1/catalog/flowers` | Público | Lista espécies paramétricas de flores |
| `POST` / `PUT` | `/api/v1/catalog/flowers[/:slug]` | Auth + CSRF | Cadastra ou atualiza espécies dinamicamente |
| `GET` | `/api/v1/catalog/assets` | Público | Lista paletas, embrulhos, laços, lacres, glifos e cenas |
| `POST` | `/api/v1/catalog/assets` | Auth + CSRF | Cadastra novo asset de catálogo |
| `GET` / `POST` | `/api/v1/gifts` | Auth (+ CSRF) | Lista e cria presentes do usuário autenticado |
| `GET` / `PUT` / `DELETE` | `/api/v1/gifts/:id` | Auth (+ CSRF, owner) | Consulta, edita ou exclui presente próprio |
| `POST` | `/api/v1/gifts/:id/publish` | Auth + CSRF (owner) | Publica e gera link secreto de alta entropia |
| `GET` | `/api/v1/public/gifts/:shareToken` | Público | Retorna DTO sanitizado (ou estado `locked: true` com pergunta) |
| `POST` | `/api/v1/public/gifts/:shareToken/unlock` | Público (rate limit) | Valida PIN/resposta com lockout anti-força-bruta |
| `GET` | `/api/v1/spotify/status` | Auth | Status de configuração da integração Spotify |
| `GET` | `/api/v1/spotify/search` | Auth (rate limit) | Busca faixas no Spotify via proxy seguro |

---

## 🧪 Testes Automatizados

**36 testes** cobrindo todos os pacotes do monorepo:

- **`packages/domain` (8 testes):** schemas Zod, catálogo padrão e guarda anti-NoSQLi.
- **`packages/engine` (7 testes):** nuvens de pontos determinísticas para todas as 12 flores, 4 arranjos, embrulhos, laços, lacres, timelines e gerador de Código Vivo.
- **`apps/api` (19 testes com `mongodb-memory-server`):** health/cache/404, auth/CSRF/rate-limit, tentativas reais de NoSQL injection, idempotência do catálogo, CRUD + isolamento anti-IDOR + unlock/lockout de PIN e proxy Spotify com cache OAuth2.
- **`apps/web` (2 testes):** resolução dinâmica de cenas e validação segura de links/IDs do Spotify.

---

## 🚢 Deploy K3s (ARM64) & CI/CD

Consulte [deploy/DEPLOY.md](deploy/DEPLOY.md) para o passo a passo completo de cluster, secrets e seed/bootstrap.

- **Pipeline (`.github/workflows/deploy.yml`):** a cada push em `main`, executa `verify` (`build`, `typecheck`, `lint`, `test`, `npm audit --omit=dev --audit-level=high`) → `build-and-push` (imagem única `linux/arm64` no Docker Hub) → `deploy` via SSH atualizando o deployment no K3s com `rollout status`.
- **Produção:** `https://flores.luisfelipe.dpdns.org` (K3s + Traefik + Cloudflare Tunnel + MongoDB Atlas).

---

<div align="center">

Feito com TypeScript, matemática botânica e café ☕

</div>
