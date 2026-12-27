# Guia de Deploy em K3s (Oracle VM ARM64) — Digital Flowers

Arquitetura unificada (sem Nginx): um único container Node.js/Fastify serve tanto a API (`/api/v1/*`) quanto o SPA React compilado (`apps/web/dist`) via `@fastify/static`, exatamente como no `painel-vm`.

---

## 1. Secrets necessários no GitHub

Em **Settings → Secrets and variables → Actions**:
- `DOCKERHUB_USER`: usuário do Docker Hub
- `DOCKERHUB_PASS`: token de acesso do Docker Hub
- `SSH_HOST`: IP ou domínio da VM Oracle
- `SSH_USER`: usuário SSH (ex.: `ubuntu`)
- `SSH_PRIVATE_KEY`: chave privada SSH correspondente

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

# 3. Ajuste CHANGE_ME_DOCKERHUB_USER em deploy/digital-flowers.yaml e aplique:
sudo k3s kubectl apply -f deploy/digital-flowers.yaml
sudo k3s kubectl apply -f deploy/digital-flowers-ingress.yaml
```

> Ajuste o host `flores.luisfelipe.dpdns.org` em `deploy/digital-flowers-ingress.yaml` e `digital-flowers-configmap.yaml` caso queira usar outro subdomínio.

---

## 3. Seed do catálogo & criação do usuário admin

Após o pod `digital-flowers` estar `Running`:

```bash
sudo k3s kubectl exec -it -n digital-flowers-prod deploy/digital-flowers -- node apps/api/dist/scripts/seed-catalog.js
sudo k3s kubectl exec -it -n digital-flowers-prod deploy/digital-flowers -- node apps/api/dist/scripts/bootstrap-admin.js
```

---

## 4. Pipeline CI/CD (`.github/workflows/deploy.yml`)

A cada push em `main`:
1. `verify`: `npm ci`, `npm run build`, `npm run typecheck`, `npm run lint`, `npm test` e `npm audit --omit=dev --audit-level=high`.
2. `build-and-push`: build nativo **ARM64** da imagem única `digital-flowers` (`./Dockerfile`) e push para Docker Hub com tags `:latest` e `:${SHORT_SHA}`.
3. `deploy`: SSH na VM Oracle executando `set image`, `rollout restart`, `rollout status --timeout=180s` e `get pods`.
