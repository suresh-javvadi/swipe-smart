#!/bin/bash
# Prepares a Google Cloud project for .github/workflows/deploy.yml. Run it once in
# Google Cloud Shell, with the project selected. Safe to run again.
set -euo pipefail
REPO=suresh-javvadi/swipe-smart
REGION=asia-southeast1 # Singapore, next to the Neon database

PROJECT=$(gcloud config get-value project 2> /dev/null)
[ -n "$PROJECT" ] && [ "$PROJECT" != "(unset)" ] || { echo "Select a project first: gcloud config set project PROJECT_ID"; exit 1; }
NUMBER=$(gcloud projects describe "$PROJECT" --format 'value(projectNumber)')
echo "Setting up project $PROJECT"

gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com

if ! gcloud secrets describe database-url > /dev/null 2>&1; then
  read -rsp "Paste the database address from Neon (it will not be shown): " url; echo
  case "$url" in
    *-pooler*) echo "That is the pooled address. In Neon, turn connection pooling off and copy it again."; exit 1 ;;
    postgresql://*:*@*/*) ;;
    *) echo "That does not look like a database address. It starts with postgresql://"; exit 1 ;;
  esac
  printf %s "$url" | gcloud secrets create database-url --replication-policy automatic --data-file=-
  unset url
fi

# Where the built app is kept. Only the newest two versions stay, to remain within the free storage.
gcloud artifacts repositories describe swipesmart --location "$REGION" > /dev/null 2>&1 ||
  gcloud artifacts repositories create swipesmart --location "$REGION" --repository-format docker
policy=$(mktemp)
cat > "$policy" << 'JSON'
[
  { "name": "delete-old", "action": { "type": "Delete" }, "condition": { "tagState": "any", "olderThan": "1d" } },
  { "name": "keep-two", "action": { "type": "Keep" }, "mostRecentVersions": { "keepCount": 2 } }
]
JSON
gcloud artifacts repositories set-cleanup-policies swipesmart --location "$REGION" --policy "$policy" --no-dry-run
rm "$policy"

# Two identities: the running app can only read the database address; the deployer can only deploy.
for name in app deploy; do
  gcloud iam service-accounts describe "swipesmart-$name@$PROJECT.iam.gserviceaccount.com" > /dev/null 2>&1 ||
    gcloud iam service-accounts create "swipesmart-$name"
done
sleep 10 # A new account is not known everywhere at once.
APP="swipesmart-app@$PROJECT.iam.gserviceaccount.com"
DEPLOY="swipesmart-deploy@$PROJECT.iam.gserviceaccount.com"
for who in "$APP" "$DEPLOY"; do
  gcloud secrets add-iam-policy-binding database-url --member "serviceAccount:$who" --role roles/secretmanager.secretAccessor > /dev/null
done
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$DEPLOY" --role roles/run.admin --condition None > /dev/null
gcloud artifacts repositories add-iam-policy-binding swipesmart --location "$REGION" --member "serviceAccount:$DEPLOY" --role roles/artifactregistry.writer > /dev/null
gcloud iam service-accounts add-iam-policy-binding "$APP" --member "serviceAccount:$DEPLOY" --role roles/iam.serviceAccountUser > /dev/null

# Lets the main branch of this one GitHub project act as the deployer, without a stored key.
gcloud iam workload-identity-pools describe github --location global > /dev/null 2>&1 ||
  gcloud iam workload-identity-pools create github --location global
gcloud iam workload-identity-pools providers describe swipe-smart --location global --workload-identity-pool github > /dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc swipe-smart --location global --workload-identity-pool github \
    --issuer-uri https://token.actions.githubusercontent.com \
    --attribute-mapping 'google.subject=assertion.sub,attribute.repository=assertion.repository' \
    --attribute-condition "assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO" > /dev/null

echo
echo "Done. Add these two variables (not secrets) in GitHub: Settings > Secrets and variables > Actions > Variables"
echo "  GCP_PROJECT_ID      $PROJECT"
echo "  GCP_PROJECT_NUMBER  $NUMBER"
echo "Then run: Actions > Test and deploy > Run workflow. The app's address will be:"
echo "  https://swipesmart-$NUMBER.$REGION.run.app"
