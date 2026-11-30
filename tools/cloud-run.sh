#!/bin/bash
# The deploy steps .github/workflows/deploy.yml runs (it replaced tools/deploy.sh). Each is a subcommand:
#
#   tools/cloud-run.sh deploy <service> <database> <service-account> [public-url]   deploy $IMAGE there, then check it
#   tools/cloud-run.sh smoke <url>      make an account, sync, and delete it again (staging only)
#   tools/cloud-run.sh backup           export the public site's Firestore to gs://$PROJECT-backups
#   tools/cloud-run.sh check <url>      the public address reports $VERSION
#
# Settings come from the environment: PROJECT, REGION, IMAGE (an image digest), VERSION (what /api/health
# must report as `build`), and the optional KANA_LOG_DAYS, KANA_CONTACT, KANA_DONATE_URL, KANA_PROXY_NETS.
# gcloud must already be signed in (the workflow uses Workload Identity Federation).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PROJECT:?}" "${REGION:?}" "${VERSION:?}"
json() { node -pe "const j = JSON.parse(require('fs').readFileSync(0)); $1"; }

deploy() { # service database service-account [public-url]
  : "${IMAGE:?}"
  local SERVICE_NAME=$1 DB=$2 SA=$3 PUBLIC=${4:-} URL GOT CODE
  # Variables are separated by '|' (gcloud's ^|^ form), since the network list itself has commas.
  local ENV="^|^KANA_STORE=firestore|TRUST_PROXY=1|GOOGLE_CLOUD_PROJECT=$PROJECT|KANA_FIRESTORE_DB=$DB|APP_VERSION=$VERSION"
  ENV="$ENV|KANA_LOG_DAYS=${KANA_LOG_DAYS:-30}"
  if [ -n "${KANA_CONTACT:-}" ]; then ENV="$ENV|KANA_CONTACT=$KANA_CONTACT"; fi
  if [ -n "${KANA_DONATE_URL:-}" ]; then ENV="$ENV|KANA_DONATE_URL=$KANA_DONATE_URL"; fi
  if [ -n "${KANA_PROXY_NETS:-}" ]; then ENV="$ENV|KANA_PROXY_NETS=$KANA_PROXY_NETS"; fi
  if [ -n "$PUBLIC" ]; then ENV="$ENV|KANA_PUBLIC_URL=$PUBLIC"; fi
  # The same settings tools/deploy.sh used, except --allow-unauthenticated: the services are already public, and
  # the deploy account may update them but not change who can call them (it has no setIamPolicy).
  gcloud run deploy "$SERVICE_NAME" --image="$IMAGE" --project="$PROJECT" --region="$REGION" \
    --service-account="$SA@$PROJECT.iam.gserviceaccount.com" \
    --min-instances=0 --max-instances=3 --cpu=1 --memory=512Mi --concurrency=80 --timeout=60 \
    --set-env-vars="$ENV" --quiet
  URL=$(gcloud run services describe "$SERVICE_NAME" --project="$PROJECT" --region="$REGION" --format='value(status.url)')
  GOT=$(curl -fsS "$URL/api/health" | json 'j.build')
  if [ "$GOT" != "$VERSION" ]; then echo "::error::$URL says it's running $GOT, not $VERSION."; exit 1; fi
  # An unknown sign-in is looked up in Firestore: 401 means the service can read its database.
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer not-a-real-token-0000000000' "$URL/api/me")
  if [ "$CODE" != 401 ]; then echo "::error::$URL couldn't check a sign-in (HTTP $CODE): see its logs."; exit 1; fi
  echo "$URL is running $VERSION."
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "url=$URL" >> "$GITHUB_OUTPUT"; fi
}

smoke() { # url: make an account, sync, and delete it again, as the service itself would
  local URL=$1 NAME PW TOKEN
  NAME="smoke-$(node -e 'console.log(require("crypto").randomBytes(4).toString("hex"))')"
  PW=$(node -e 'console.log(require("crypto").randomBytes(12).toString("base64url"))')
  TOKEN=$(curl -fsS -H 'Content-Type: application/json' -d "{\"username\":\"$NAME\",\"password\":\"$PW\"}" "$URL/api/signup" | json 'j.token')
  echo "::add-mask::$TOKEN"
  curl -fsS -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"client":99,"progress":{"v":4,"gen":0,"cards":{"あ|read":{"level":1,"due":1,"ok":1,"bad":0,"last":1,"t":1,"at":1}},"log":{}}}' \
    "$URL/api/sync" | json 'if (!j.progress.cards["あ|read"]) throw new Error("sync lost the card"); "synced"' >/dev/null
  curl -fsS -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$URL/api/delete-account" >/dev/null
  echo "Made an account on staging, synced it and deleted it."
}

backup() { # the public site's database, before it gets a new release (the bucket keeps exports 60 days)
  gcloud firestore export "gs://$PROJECT-backups/before-${VERSION//+/_}-$(date -u +%Y%m%d-%H%M%S)" \
    --database='(default)' --project="$PROJECT" --quiet
}

check() { # url: the public address (Firebase Hosting in front of the service) reports this release
  local URL=$1 GOT
  GOT=$(curl -fsS "$URL/api/health" | json 'j.build')
  if [ "$GOT" != "$VERSION" ]; then echo "::error::$URL says it's running $GOT, not $VERSION."; exit 1; fi
  echo "$URL is running $VERSION."
}

case "${1:-}" in
  deploy) shift; deploy "$@" ;;
  smoke) shift; smoke "$@" ;;
  backup) backup ;;
  check) shift; check "$@" ;;
  *) echo "Usage: tools/cloud-run.sh deploy|smoke|backup|check …"; exit 1 ;;
esac
