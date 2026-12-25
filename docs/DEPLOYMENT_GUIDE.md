# Production Deployment Guide (Generic Ubuntu VPS)

## 1. Prerequisites on Ubuntu 24.04 LTS

```bash
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-plugin certbot
sudo systemctl enable --now docker
```

## 2. Configure Production Environment

1. Clone your repository onto the server (e.g. `/opt/docledger`).
2. Copy `.env.example` to `.env` and fill strong production secrets:
   - `DJANGO_DEBUG=False`
   - `DJANGO_SECRET_KEY=<64-char-random-secret>`
   - `ALLOWED_HOSTS=yourdomain.example`
   - `CORS_ALLOWED_ORIGINS=https://yourdomain.example`
   - `GEMINI_API_KEY=<server-api-key>`
   - `POSTGRES_PASSWORD=<strong-db-password>`

## 3. Obtain TLS Certificates (Let's Encrypt)

```bash
sudo certbot certonly --standalone -d yourdomain.example
```
Update `nginx/nginx.conf` to add a `listen 443 ssl;` server block referencing `/etc/letsencrypt/live/yourdomain.example/fullchain.pem` and `privkey.pem`, redirecting HTTP port 80 to HTTPS.

## 4. Launch Production Stack & Run Migrations

```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml exec backend python manage.py migrate
docker compose -f docker-compose.prod.yml exec backend python manage.py collectstatic --noinput
docker compose -f docker-compose.prod.yml exec backend python manage.py createsuperuser
```

## 5. Health Checks, Backups & Recovery

- **Health Check**: `curl -f https://yourdomain.example/api/health/`
- **PostgreSQL Backup**:
  ```bash
  docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > backup_$(date +%F).sql
  ```
- **Restore**:
  ```bash
  cat backup_YYYY-MM-DD.sql | docker compose -f docker-compose.prod.yml exec -T postgres psql -U "$POSTGRES_USER" "$POSTGRES_DB"
  ```

## 6. Deploying Frontend and Backend Separately

If deploying Next.js independently (e.g. dedicated Node host) and Django/Celery on a compute node:
1. Build `frontend/` with `NEXT_PUBLIC_API_BASE_URL=https://api.yourdomain.example/api`.
2. Add `https://app.yourdomain.example` to `CORS_ALLOWED_ORIGINS` on the Django backend.
3. Keep PostgreSQL, Redis, and Celery workers private within the backend VPC.
