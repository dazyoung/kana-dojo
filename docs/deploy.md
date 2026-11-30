# Deploying

Every merge to `main` deploys, through `.github/workflows/deploy.yml` (the Akari projects standard: merging is
deploying). It replaced `tools/deploy.sh`.

## What a deploy does

1. **CI** (`ci.yml`, the same check every pull request runs): the store tests against SQLite and the Firestore
   emulator, shellcheck, the workflows' lint, and the image starting and answering.
2. **Staging** (GitHub environment `staging`): builds one image from the commit and pushes it to the
   `kana-dojo` Artifact Registry repository (tagged with the commit, and with the version for a tagged release).
   Deploys it to the staging service with the staging database and account, checks that `/api/health` reports
   this build and that a made-up sign-in gets a 401 (so the service can read Firestore), then makes, syncs and
   deletes a throwaway account.
3. **Public site** (GitHub environment `production`): exports the public database to `gs://<project>-backups`
   (kept 60 days), deploys the **same image digest** to the public service with the same checks, and checks that
   `https://<FIREBASE_SITE>.web.app` reports it too.

The version the site reports is worked out the way the server does it (`server/version.js`): `0.9.1` for the
commit tagged `v0.9.1`, `0.9.1+dev.1a2b3c4` for later commits.

Run it by hand from Actions → Deploy → Run workflow:

- **Redeploy:** leave `ref` empty.
- **Roll back:** give an earlier commit or tag (`v0.9.0`) as `ref`. It goes through staging and the backup first,
  like any deploy.
- **Staging only:** tick "Stop after staging".

The workflow only updates the two existing Cloud Run services; it never creates one or changes who may call it.

## One-time setup (Darren)

Until this is done, deploys are skipped (the `KANA_DEPLOY` variable isn't `true`), and CI still runs.

1. With `local/gcp.env` filled in (as for `tools/gcp-setup.sh`), `gcloud` signed in as a project owner and `gh`
   signed in, run:

   ```bash
   tools/gcp-github-setup.sh
   ```

   It creates:
   - a workload identity pool `github` with a provider `kana-dojo` that accepts only GitHub's tokens for
     `dazyoung/kana-dojo` on `refs/heads/main`;
   - the `kana-dojo-deploy` service account, which only those runs may use, with `roles/run.developer` on the
     two services, `roles/iam.serviceAccountUser` on `kana-dojo-run` and `kana-dojo-staging-run`,
     `roles/artifactregistry.writer` on the `kana-dojo` repository, `roles/datastore.importExportAdmin` on the
     `(default)` database only, and object create/read on the backup bucket;
   - the repository **secrets** `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA` (secrets so they are masked
     in this public repository's logs), and the **variables** `GCP_REGION`, `KANA_SERVICE`,
     `KANA_STAGING_SERVICE`, `KANA_STAGING_DATABASE`, `KANA_LOG_DAYS`, and `FIREBASE_SITE`, `KANA_CONTACT`,
     `KANA_DONATE_URL`, `KANA_PROXY_NETS` where set.

2. Optional: in Settings → Environments → `production`, add yourself as a required reviewer if you want to
   approve each public deploy after staging (Akari's standard is that a merge deploys without one).

3. Turn deploys on:

   ```bash
   gh variable set KANA_DEPLOY --repo dazyoung/kana-dojo --body true
   ```

   Then run the Deploy workflow by hand once to check it end to end.

Nothing in the workflow needs `local/gcp.env` or a key file, and the build no longer uses Cloud Build: the image is
built on the GitHub runner. The project's default compute account keeps the roles `tools/gcp-setup.sh` gave it for
Cloud Build; they can go if nothing else builds there.
