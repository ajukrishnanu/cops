# CI/CD and deployment strategies: study notes

> ✅ = used in COPS · 📘 = good to know

## Terms
- **CI (Continuous Integration):** every push or PR is built and tested automatically ✅ (`ci.yml`).
- **CD (Continuous Delivery/Deployment):** every change that passes CI *can* (delivery) or *does*
  (deployment) go to production automatically ✅ (`deploy.yml` after CI on main).
- **Pipeline:** the ordered stages: lint → test → build → scan → deploy → verify.

## COPS pipeline ✅
```
PR / push ─► CI: backend build + unit tests │ frontend build │ image build + Trivy scan │ terraform fmt/validate
main + CI green ─► Deploy (environment "production", optional manual approval)
                   OIDC → AWS role → scripts/deploy.sh (same script you run locally)
```
Same script locally and in CI ✅: no "works in CI only" differences.

## GitHub Actions basics
```yaml
on: [pull_request, push]        # triggers; also workflow_dispatch (button), workflow_run (after another workflow) ✅, schedule
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4         # reusable action
      - run: npm ci && npm test           # shell command
```
- Jobs run in parallel unless `needs:`. `concurrency:` ✅ prevents overlapping deploys.
- `permissions:` ✅: least privilege for the GITHUB_TOKEN; `id-token: write` lets the job request an OIDC token.
- `vars.X` (non-secret config) ✅ vs `secrets.X` (encrypted). Environments ✅ add protection rules (reviewers, branches).
- Caching: `setup-node` npm cache ✅, Docker layer cache `cache-from: type=gha` ✅.
- 📘 Pin third-party actions to a commit SHA for supply-chain safety; Dependabot can update them.

## OIDC instead of access keys ✅
Old way: create an IAM user, paste its access keys into GitHub secrets. Keys are long-lived and can leak.
OIDC: GitHub issues a signed token per run ("repo X, branch main"). AWS trusts GitHub's identity provider
and lets that token assume a role **only if** the conditions match (`sub = repo:owner/cops:ref:refs/heads/main`) ✅.
Credentials last an hour and there's nothing to rotate or leak.

## Supply-chain and quality gates
- ✅ Unit tests, ✅ builds, ✅ image vulnerability scan (Trivy fails on fixable HIGH/CRITICAL),
  ✅ ECR scan on push, ✅ immutable image tags = git SHA (traceability: which commit is running?).
- 📘 Lint (ESLint), type-check, coverage thresholds, SAST (CodeQL), dependency review, SBOM generation,
  image signing (cosign), `terraform plan` posted as a PR comment, Infracost.

## Deployment strategies
| Strategy | How | COPS |
|---|---|---|
| Recreate | stop old, start new → downtime | archived EC2 version |
| **Rolling** | replace tasks gradually, keep capacity ≥ 100% | ✅ ECS (min 100%, max 200%) |
| Blue/green | full new environment, switch traffic at once, instant rollback | 📘 ECS + CodeDeploy, or ALB weighted target groups |
| Canary | send 5-10% of traffic to the new version, watch metrics, then all | 📘 CodeDeploy / ALB weights / Lambda aliases |
| Feature flags | deploy code dark, enable per user | 📘 LaunchDarkly, AppConfig |

**Automatic rollback** ✅: the ECS deployment circuit breaker reverts if new tasks keep failing health checks.

## Database changes in CD ✅
- Migrations run **before** new code serves traffic (init container) ✅, under a lock ✅.
- **Expand / contract:** add a nullable column → deploy code that writes both → backfill → switch reads →
  remove old column in a later release. Each step works with the previous app version, so rollbacks stay safe.

## Environments 📘
dev → staging (production-like, smoke tests) → prod. Promote the **same image** through them; never rebuild
per environment.

## Interview-style questions
1. CI vs CD? · 2. Why OIDC rather than access keys? · 3. Rolling vs blue/green vs canary?
4. How do you roll back? What about the database? · 5. Why tag images with the git SHA?
6. What should block a deploy?
