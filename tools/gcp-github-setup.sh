#!/bin/bash
# One-time setup that lets GitHub Actions deploy Kana Dojo (.github/workflows/deploy.yml). Run it once after
# tools/gcp-setup.sh, with gcloud signed in as a project owner and gh signed in to GitHub. Safe to run again.
#
# GitHub signs in to Google Cloud keylessly (Workload Identity Federation): only workflow runs in
# dazyoung/kana-dojo on main may act as the kana-dojo-deploy service account, and that account may only:
#   - update the two existing Cloud Run services (roles/run.developer on each, not on the project),
#   - run them as their own accounts (roles/iam.serviceAccountUser on kana-dojo-run and kana-dojo-staging-run),
#   - push images to the kana-dojo repository (roles/artifactregistry.writer on that repository),
#   - export the public database to the backup bucket (roles/datastore.importExportAdmin on "(default)" only,
#     and object create/read on gs://$PROJECT-backups).
# It cannot create services, change who may call them, read the databases or touch anything else in the project.
#
# The last step sets the repository's secrets and variables. Deploys start only once KANA_DEPLOY is true, which
# this script leaves for you to set (it prints the command).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -f local/gcp.env ]; then echo "Copy tools/gcp.env.example to local/gcp.env and fill it in."; exit 1; fi
# shellcheck source=tools/gcp.env.example
source local/gcp.env
P="$PROJECT"
GH_REPO=dazyoung/kana-dojo
POOL=github
PROVIDER=kana-dojo
DEPLOY_SA="kana-dojo-deploy@$P.iam.gserviceaccount.com"
NUMBER=$(gcloud projects describe "$P" --format='value(projectNumber)')

echo "== APIs"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project="$P"

echo "== Workload identity pool and provider (only $GH_REPO, only main)"
if ! gcloud iam workload-identity-pools describe "$POOL" --location=global --project="$P" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions" --project="$P"
fi
CONDITION="assertion.repository == '$GH_REPO' && assertion.ref == 'refs/heads/main'"
if ! gcloud iam workload-identity-pools providers describe "$PROVIDER" --workload-identity-pool="$POOL" \
    --location=global --project="$P" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --workload-identity-pool="$POOL" \
    --location=global --project="$P" --display-name="$GH_REPO" \
    --issuer-uri=https://token.actions.githubusercontent.com \
    --attribute-mapping=google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref \
    --attribute-condition="$CONDITION"
else
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER" --workload-identity-pool="$POOL" \
    --location=global --project="$P" --attribute-condition="$CONDITION" >/dev/null
fi
WIF_PROVIDER="projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER"

echo "== The deploy account"
if ! gcloud iam service-accounts describe "$DEPLOY_SA" --project="$P" >/dev/null 2>&1; then
  gcloud iam service-accounts create kana-dojo-deploy --display-name="Kana Dojo deploys (GitHub Actions)" --project="$P"
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --project="$P" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$GH_REPO" \
  --quiet >/dev/null
for SVC in "$SERVICE" "$STAGING_SERVICE"; do
  gcloud run services add-iam-policy-binding "$SVC" --region="$REGION" --project="$P" \
    --member="serviceAccount:$DEPLOY_SA" --role=roles/run.developer --quiet >/dev/null
done
for RUN_SA in kana-dojo-run kana-dojo-staging-run; do
  gcloud iam service-accounts add-iam-policy-binding "$RUN_SA@$P.iam.gserviceaccount.com" --project="$P" \
    --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser --quiet >/dev/null
done
gcloud artifacts repositories add-iam-policy-binding kana-dojo --location="$REGION" --project="$P" \
  --member="serviceAccount:$DEPLOY_SA" --role=roles/artifactregistry.writer --quiet >/dev/null
gcloud projects add-iam-policy-binding "$P" --member="serviceAccount:$DEPLOY_SA" \
  --role=roles/datastore.importExportAdmin --quiet \
  --condition="expression=resource.name == \"projects/$P/databases/(default)\",title=export-public-only" >/dev/null
# Straight to the Cloud Storage API, as in tools/gcp-setup.sh (`gcloud storage` crashes on Python 3.14).
BUCKET="$P-backups"
AUTH=(-H "Authorization: Bearer $(gcloud auth print-access-token)" -H 'Content-Type: application/json')
API=https://storage.googleapis.com/storage/v1
curl -fsS "${AUTH[@]}" "$API/b/$BUCKET/iam" | MEMBER="serviceAccount:$DEPLOY_SA" node -e '
  const p = JSON.parse(require("fs").readFileSync(0));
  for (const role of ["roles/storage.objectCreator", "roles/storage.legacyBucketReader"]) {
    let b = (p.bindings = p.bindings || []).find((x) => x.role === role);
    if (!b) p.bindings.push(b = { role, members: [] });
    if (!b.members.includes(process.env.MEMBER)) b.members.push(process.env.MEMBER);
  }
  process.stdout.write(JSON.stringify(p));' |
  curl -fsS -X PUT "${AUTH[@]}" --data-binary @- "$API/b/$BUCKET/iam" >/dev/null

echo "== GitHub: secrets (masked in logs) and variables for $GH_REPO"
gh secret set GCP_PROJECT_ID --repo "$GH_REPO" --body "$P"
gh secret set GCP_WIF_PROVIDER --repo "$GH_REPO" --body "$WIF_PROVIDER"
gh secret set GCP_DEPLOY_SA --repo "$GH_REPO" --body "$DEPLOY_SA"
gh variable set GCP_REGION --repo "$GH_REPO" --body "$REGION"
gh variable set KANA_SERVICE --repo "$GH_REPO" --body "$SERVICE"
gh variable set KANA_STAGING_SERVICE --repo "$GH_REPO" --body "$STAGING_SERVICE"
gh variable set KANA_STAGING_DATABASE --repo "$GH_REPO" --body "$STAGING_DATABASE"
gh variable set KANA_LOG_DAYS --repo "$GH_REPO" --body "${KANA_LOG_DAYS:-30}"
for NAME in FIREBASE_SITE KANA_CONTACT KANA_DONATE_URL KANA_PROXY_NETS; do
  if [ -n "${!NAME:-}" ]; then gh variable set "$NAME" --repo "$GH_REPO" --body "${!NAME}"
  else gh variable delete "$NAME" --repo "$GH_REPO" >/dev/null 2>&1 || true; fi
done

echo "Done. To turn deploys on (the next push to main deploys): gh variable set KANA_DEPLOY --repo $GH_REPO --body true"
