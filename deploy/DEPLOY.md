# Guia de Deploy em K3s (Oracle VM ARM64) — Digital Flowers

Arquitetura unificada (sem Nginx): um único container Node.js/Fastify serve tanto a API (`/api/v1/*`) quanto o SPA React compilado (`apps/web/dist`) via `@fastify/static`, exatamente como no `painel-vm`.

O tráfego HTTPS é terminado pelo **Cloudflare Tunnel (`kube-system/cloudflared`)** e encaminhado ao **Traefik** (`kubernetes.io/ingress.class: traefik`), seguindo exatamente o mesmo padrão de `rotardv-prod`, `rotardv-qa` e `tools`.

---

## 1. Secrets necessários no GitHub

Em **Settings → Secrets and variables → Actions**:
- `DOCKERHUB_USER`: `luisdev18`
- `DOCKERHUB_PASS`: token de acesso do Docker Hub
- `SSH_HOST`: `137.131.135.233`
- `SSH_USER`: `ubuntu`
- `SSH_PRIVATE_KEY`: conteúdo completo de `Documents/vm-chaves/ssh-key-2026-07-28.key`

---

## 2. Manifests iniciais no cluster K3s

```bash
# 1. Namespace
sudo k3s kubectl apply -f deploy/namespace.yaml

# 2. Copie e preencha ConfigMap e Secrets (nunca commite valores reais!)
cp deploy/digital-flowers-configmap.example.yaml digital-flowers-configmap.yaml
cp deploy/digital-flowers-secrets.example.yaml digital-flowers-secrets.yaml
# Gere SESSION_SECRET com: openssl rand -base64 48
sudo k3s kubectl apply -f digital-flowers-configmap.yaml
sudo k3s kubectl apply -f digital-flowers-secrets.yaml

# 3. Aplique Deployment/Service + Ingress Traefik (banco roda no MongoDB Atlas via MONGODB_URI):
sudo k3s kubectl apply -f deploy/digital-flowers.yaml
sudo k3s kubectl apply -f deploy/digital-flowers-ingress.yaml
```

> **MongoDB Atlas:** libere o IP **`137.131.135.233`** em **Atlas → Network Access** para permitir a conexão da VM.
> **Google OAuth 2.0:** adicione `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` em `digital-flowers-secrets` e cadastre a URI de redirecionamento autorizada `https://flores.luisfelipe.dpdns.org/api/v1/auth/google/callback` no Google Cloud Console. No primeiro login com Google, a conta de criador é criada automaticamente.
> Ajuste o host `flores.luisfelipe.dpdns.org` em `deploy/digital-flowers-ingress.yaml` e `digital-flowers-configmap.yaml` caso queira usar outro subdomínio.

---

## 3. Seed do catálogo & criação do usuário admin

Após o primeiro deploy no GitHub Actions concluir (`pod digital-flowers Running`):

```bash
sudo k3s kubectl exec -it -n digital-flowers-prod deploy/digital-flowers -- node apps/api/dist/scripts/seed-catalog.js
sudo k3s kubectl exec -it -n digital-flowers-prod deploy/digital-flowers -- node apps/api/dist/scripts/bootstrap-admin.js
```

Para consultar a senha inicial gerada automaticamente no cluster (execute apenas na sua VM):

```bash
sudo k3s kubectl get secret digital-flowers-secrets -n digital-flowers-prod -o jsonpath='{.data.ADMIN_BOOTSTRAP_PASSWORD}' | base64 -d; echo
```

---

## 4. Pipeline CI/CD (`.github/workflows/deploy.yml`)

A cada push em `main`:
1. `verify`: `npm ci`, `npm run build`, `npm run typecheck`, `npm run lint`, `npm test` e `npm audit --omit=dev --audit-level=high`.
2. `build-and-push`: build nativo **ARM64** da imagem única `luisdev18/digital-flowers` (`./Dockerfile`) e push para Docker Hub com tags `:latest` e `:${SHORT_SHA}`.
3. `deploy`: SSH na VM Oracle executando `set image`, `rollout restart`, `rollout status --timeout=180s` e `get pods`.
