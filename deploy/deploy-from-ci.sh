#!/usr/bin/env bash
set -euo pipefail

expected_sha=${1:?Pass the tested Git commit SHA}
if [[ ! $expected_sha =~ ^[0-9a-f]{40}$ ]]; then
    echo "Invalid Git commit SHA" >&2
    exit 1
fi

repo_dir=/home/derick/ADAGS-HMS-V2.0
deploy_branch=phase0/admin-sidebar-and-permission-catalogue

cd "$repo_dir"
mkdir -p "$HOME/.local/state/adags"
exec 9>"$HOME/.local/state/adags/deploy.lock"
flock 9

if [[ $(git branch --show-current) != "$deploy_branch" ]]; then
    echo "VPS checkout is not on $deploy_branch" >&2
    exit 1
fi
if [[ ! -f .env.production ]]; then
    echo "Missing .env.production on the VPS" >&2
    exit 1
fi
app_domain=$(sed -n 's/^APP_DOMAIN=//p' .env.production | tail -n 1)
if [[ -z "$app_domain" ]]; then
    echo "APP_DOMAIN is missing from .env.production" >&2
    exit 1
fi

GIT_TERMINAL_PROMPT=0 git fetch --no-tags origin "$deploy_branch"
if [[ $(git rev-parse FETCH_HEAD) != "$expected_sha" ]]; then
    echo "A newer commit is now on the deploy branch; skipping this run" >&2
    exit 1
fi

# The VPS may contain local edits from an earlier manual deployment. Save
# tracked and untracked files before fast-forwarding. Git leaves ignored files
# out of a --include-untracked stash; verify the VPS-only environment file is
# ignored so it remains in place. Do this after the SHA check, so an obsolete
# CI run never changes the VPS checkout.
if ! git check-ignore -q -- .env.production; then
    echo ".env.production must be ignored before deployment" >&2
    exit 1
fi
if [[ -n $(git status --porcelain) ]]; then
    stash_label="adags-ci-predeploy-${expected_sha}-$(date -u +%Y%m%dT%H%M%SZ)"
    git -c user.name='ADAGS CI' -c user.email='ci@localhost' \
        stash push --include-untracked -m "$stash_label"
    if [[ -n $(git status --porcelain) ]]; then
        echo "VPS checkout is still dirty after saving local changes; refusing to deploy" >&2
        exit 1
    fi
    echo "Saved VPS checkout changes in Git stash: $stash_label"
fi
git merge --ff-only FETCH_HEAD
if [[ $(git rev-parse HEAD) != "$expected_sha" ]]; then
    echo "VPS checkout did not reach the tested commit" >&2
    exit 1
fi

compose=(docker compose --env-file .env.production -f compose.production.yml -f compose.nginx.yml)
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build

# A cold backend build can need more than a minute to finish Spring startup
# and Flyway validation on the VPS. Give it three minutes before failing.
for attempt in {1..90}; do
    if curl -fsS --max-time 5 -H "Host: $app_domain" \
        http://127.0.0.1:18080/actuator/health 2>/dev/null | grep -q '"status":"UP"'; then
        "${compose[@]}" ps
        echo "Deployed $expected_sha successfully"
        exit 0
    fi
    sleep 2
done

"${compose[@]}" logs --tail=100 backend >&2
echo "Deployment health check failed" >&2
exit 1
