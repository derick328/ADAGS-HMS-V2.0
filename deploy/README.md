# Deploy ADAGS HMS on an Ubuntu VPS

This setup runs the React frontend, Java backend, PostgreSQL, Redis, RustFS,
and Caddy. In the standalone setup Caddy publishes ports and manages HTTPS.
On a VPS that already runs Nginx, the Nginx overlay keeps Nginx on ports 80/443.

## 1. DNS and host prerequisites

Create these DNS `A` records pointing to the VPS public IPv4 address:

| Name | Hostname |
| --- | --- |
| `@` | `adags.co.tz` |
| `adagshms` | `adagshms.adags.co.tz` |
| `files` | `files.adags.co.tz` |

If the VPS also has a public IPv6 address, add matching `AAAA` records only
when IPv6 traffic reaches this VPS. Open inbound TCP 80 and 443, and UDP 443
if desired for HTTP/3. Keep 5432, 6379, 9000, 9001, and 8080 closed.
The server must have Docker Engine with the Compose plugin installed. Follow
the [official Ubuntu instructions](https://docs.docker.com/engine/install/ubuntu/).
No separate Java or Node installation is needed on the VPS. The Nginx overlay
requires an existing Nginx installation.

## 2. Fetch the intended code

Clone the repository, or update the existing checkout. Select the branch
that contains the changes you intend to deploy. Local uncommitted changes on
a development computer are not present in a VPS clone.

```bash
git clone git@github.com:derick328/ADAGS-HMS-V2.0.git
cd ADAGS-HMS-V2.0
git branch --show-current
```

For a private repository, give the VPS a read-only GitHub deploy key. Do not
copy a personal SSH private key onto the VPS.

## 3. Set secrets

```bash
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

Set distinct, strong values for `DB_PASSWORD`, `MINIO_ROOT_PASSWORD`, and
`ADAGS_BOOTSTRAP_ADMIN_PASSWORD`. Set `MINIO_ROOT_USER` to a non-default
identifier. Keep the `MINIO_ROOT_*` names in the environment file: Compose
passes them to RustFS and to the Java application's S3 client. Do not commit
`.env.production`; it is ignored by Git. The bootstrap password is required
on the first database migration and should be changed after the first login.

## 4. Build and start

```bash
sudo docker compose --env-file .env.production -f compose.production.yml config --quiet
sudo docker compose --env-file .env.production -f compose.production.yml up -d --build
sudo docker compose --env-file .env.production -f compose.production.yml ps
sudo docker compose --env-file .env.production -f compose.production.yml logs --tail=100 backend caddy
```

If this VPS already runs Nginx on ports 80 and 443, add
`-f compose.nginx.yml` after `-f compose.production.yml` in each command.
That overlay binds Caddy only to `127.0.0.1:18080`; configure the existing
Nginx server blocks for the app and file hostnames to proxy to that port,
preserving the `Host` header. Nginx remains responsible for HTTPS.

For a VPS with Nginx, `deploy/nginx-adags.conf` is an HTTP site
template. Copy it into `/etc/nginx/sites-available/`, enable it in
`/etc/nginx/sites-enabled/`, and run `nginx -t` before reloading Nginx.
After all three DNS records resolve to this VPS, run Certbot's Nginx integration
for `adags.co.tz`, `adagshms.adags.co.tz`, and `files.adags.co.tz` to add HTTPS.

For a standalone deployment, wait for Caddy to obtain HTTPS certificates.
For an Nginx deployment, complete the Certbot step above. Then check the
public health endpoint:

```bash
curl -fsS https://adagshms.adags.co.tz/actuator/health
```

Then open `https://adagshms.adags.co.tz`, log in with the bootstrap admin,
and change its password. Verify a lab attachment download too: it exercises
the separate file hostname and signed S3 URL.

## Change an existing deployment to adagshms.adags.co.tz

1. Add an `A` record named `adagshms` pointing to the VPS public IPv4 address.
   Keep the existing `@` and `files` records. Wait until public resolvers
   return the VPS address for the new hostname.
2. Add a new Nginx server block for `adagshms.adags.co.tz` that proxies to
   `127.0.0.1:18080` and preserves the `Host` header, alongside the existing
   sites. Run `sudo nginx -t`, reload Nginx, and issue its certificate with
   `sudo certbot --nginx -d adagshms.adags.co.tz`.
3. Back up the existing `.env.production` and `deploy/Caddyfile.nginx`. Set
   `APP_DOMAIN=adagshms.adags.co.tz` in `.env.production`; leave
   `FILES_DOMAIN=files.adags.co.tz`. Add the `adags.co.tz` redirect from this
   repository's `deploy/Caddyfile.nginx`. Validate Caddy and recreate only
   the `caddy` service with the Nginx Compose overlay.
4. Confirm `https://adagshms.adags.co.tz/actuator/health` reports `UP`,
   `https://adags.co.tz` redirects to the new hostname, and sign-in and an
   attachment download work. Commit the repository changes so the next CI
   deployment preserves the redirects and checks the configured app hostname.

The Nginx overlay redirects `adags.co.tz` and `adagshms.derutech.com` to the new app hostname
and continues to serve existing signed URLs on `files.adagshms.derutech.com`.
Keep the old Nginx site and its HTTPS certificate while those links may be used.

## Updates and backups

Before an update, back up PostgreSQL and the storage volume together. The
database holds application records; RustFS holds uploaded attachments. Redis
stores sessions, so a Redis loss signs users out. Caddy's volume stores TLS
certificates. Keep backups outside this VPS and test a restore.

```bash
git pull --ff-only
sudo docker compose --env-file .env.production -f compose.production.yml up -d --build
sudo docker compose --env-file .env.production -f compose.production.yml logs --tail=100 backend caddy
```

Flyway runs database migrations when the backend starts. Check migration logs
before returning the app to clinical use. Never run `docker compose down -v`:
the `-v` option deletes the database and object-storage volumes.

If an older deployment already contains MinIO data, do not mount that volume
as RustFS storage. Migrate its objects through the S3 API before switching.

For automatic deployment after successful GitHub Actions checks, see
`deploy/ci-cd.md`.
