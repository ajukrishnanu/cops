# Terraform: study notes

> ✅ = used in COPS · 📘 = good to know

## What and why
Terraform describes infrastructure as code (HCL files). `terraform apply` makes the real cloud match the
code; `terraform destroy` removes it. Benefits: reproducible, reviewable in pull requests, documented by
definition, no forgotten console clicks, easy to tear down ✅.

## Core workflow
```bash
terraform init      # download providers, configure the backend (state location)
terraform fmt       # format code          terraform validate   # check syntax/types
terraform plan      # show what WOULD change (+ create, ~ update, -/+ replace, - destroy)
terraform apply     # do it (asks "yes" unless -auto-approve)
terraform destroy   # delete everything in this stack
terraform output    # print outputs        terraform state list  # what is managed
```
**Always read the plan.** `-/+` (replace) on a database means data loss.

## Language basics ✅
```hcl
resource "aws_s3_bucket" "web" {            # TYPE "LOCAL_NAME"
  bucket = "${local.name}-web-${local.account_id}"
}
data "aws_caller_identity" "current" {}      # read existing info, creates nothing
variable "api_image_tag" { type = string }   # input
locals { name = var.project }                # computed values
output "app_url" { value = "https://..." }   # result
```
- References build the **dependency graph**: `aws_s3_bucket.web.arn` makes Terraform create the bucket
  first. `depends_on` only for hidden dependencies ✅.
- `count = var.alert_email == "" ? 0 : 1` ✅ conditional resource; access with `[0]`; `try(x[0].arn, null)`.
- `for_each` 📘: one resource per map/set item, keyed by name (safer than count for lists that change).
- `dynamic "notification" { for_each = [50, 80, 100] ... }` ✅ repeat nested blocks.
- Functions: `cidrsubnet()` ✅, `jsonencode()` ✅ (IAM policies, container definitions), `merge()` ✅,
  `slice()` ✅, `tostring()` ✅, `try()` ✅, `format()`, `lookup()`.
- `lifecycle { ignore_changes = [desired_count] }` ✅ (autoscaling owns it), `prevent_destroy` 📘,
  `create_before_destroy` 📘.
- Heredoc `<<-JS ... JS` ✅ for inline code.

## Providers ✅
Plugins that talk to APIs: `hashicorp/aws ~> 6.0`, `hashicorp/random`. `~> 6.0` = any 6.x, never 7.
`.terraform.lock.hcl` pins exact versions and checksums. **Commit it** so everyone (and CI) uses the same.
`default_tags` ✅ tags every AWS resource.

## State ✅ (the most important concept)
Terraform records what it created in **state** (resource IDs, attributes, **including secrets** such as
generated passwords).
- Local state (`terraform.tfstate`) is fine alone (✅ bootstrap stack), but breaks with teams and CI.
- **Remote state** ✅ in S3: shared, versioned, encrypted. `use_lockfile = true` ✅ (Terraform ≥1.10) gives
  S3-native **locking**, so two applies can't run at once. Older setups used a DynamoDB table.
- Partial backend config ✅: `backend "s3" {}` in code, values from `-backend-config` (script) or `backend.hcl`.
- Never edit state by hand. Use `terraform state mv/rm`, `terraform import` / `import {}` blocks 📘,
  `moved {}` blocks 📘 when renaming resources.
- **Drift:** someone changes a resource in the console, and the next `plan` shows the difference. Avoid
  console changes to managed resources.

## Stacks / environments
- ✅ Two root modules (**bootstrap** long-lived, **app** disposable) with separate states: blast radius
  and lifetimes differ.
- 📘 Environments: same code with different `tfvars` and state keys (`dev/app.tfstate`, `prod/app.tfstate`),
  or separate accounts. Workspaces exist but are discouraged for env separation.
- 📘 Modules: reusable packages (`module "vpc" { source = "terraform-aws-modules/vpc/aws" }`). COPS uses plain
  resources so every piece is visible while learning; a team would use modules for VPC/ECS/RDS.

## Secrets in Terraform ✅
- `random_password` → Secrets Manager: the value never appears in code, but **is** in state, so protect
  the state bucket ✅.
- Better when possible: let AWS own the secret (`manage_master_user_password` ✅ for RDS).
- Mark outputs `sensitive = true` 📘; never `output` a password.

## Testing and quality 📘
`terraform fmt -check` and `validate` ✅ in CI; `tflint` (provider-aware lint), `checkov`/`tfsec`/`trivy config`
(security misconfigurations), `terraform test` (native tests), Infracost (cost diff on PRs), Atlantis /
HCP Terraform (plan on PR, apply on merge).

## Terraform vs others
| Tool | Language | Notes |
|---|---|---|
| **Terraform** ✅ / OpenTofu | HCL | multi-cloud, biggest ecosystem; OpenTofu = open-source fork |
| AWS CDK | TypeScript/Python/… | real code, generates CloudFormation; AWS only |
| CloudFormation | YAML/JSON | native AWS, state managed by AWS |
| Pulumi | TS/Python/Go | real code, multi-cloud |

## Common mistakes
- Not reading the plan (replacing a database). Committing `terraform.tfstate` or `.tfvars` with secrets.
- Clicking changes in the console for managed resources (drift).
- Using `count` with a list whose order changes (resources get recreated); prefer `for_each`.
- Forgetting the lock file → different provider versions in CI.

## Interview-style questions
1. What is state and why remote state + locking? · 2. plan vs apply? What does `-/+` mean?
3. count vs for_each? · 4. How do you handle secrets? · 5. How do you manage multiple environments?
6. What is drift and how do you detect it? · 7. Terraform vs CloudFormation vs CDK?
