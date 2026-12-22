#!/usr/bin/env bash
# Stop and start the cops AWS stack between study sessions, so you don't pay for it while it's idle.
#
#   scripts/aws-dev.sh status         what is running right now
#   scripts/aws-dev.sh pause          ECS -> 0 tasks, stop RDS              (~$1.2/day left: ALB + cache)
#   scripts/aws-dev.sh stop  [-y]     pause + DELETE the ALB and the cache  (~$0.15/day left: storage, secrets)
#   scripts/aws-dev.sh start          bring back whatever is missing/stopped, then run 1 API task
#
# What `stop` deletes is recreated by `start` with the same settings, looked up by name:
#   - ALB `cops-alb`: same subnets, security group, 403 default, X-Origin-Verify rule, drop-invalid-headers.
#     The header value is kept in SSM Parameter Store `/cops/origin-secret` (SecureString, free tier).
#     A new ALB gets a new DNS name: `start` updates any CloudFront origin that pointed at the old one.
#   - Valkey `cops-cache`: same node type, subnet group, security group, TLS, AUTH token from
#     Secrets Manager `cops/cache-auth-token`. If its endpoint changes, `start` registers a new task
#     definition revision with the new REDIS_HOST.
# Kept (cheap or free): VPC, security groups, target group, ECS cluster/service/task definitions,
# RDS storage (stopped), secrets, ECR, S3, CloudFront, logs, IAM.
#
# RDS starts itself again after 7 days stopped. Run `stop` or `pause` again after that.
# Needs: aws CLI v2 (logged in as cops-admin), jq.
set -euo pipefail

REGION=ap-south-1
CLUSTER=cops
SERVICE=cops-api
DB_ID=cops-db
CACHE_ID=cops-cache
ALB_NAME=cops-alb
TG_NAME=cops-api
ORIGIN_PARAM=/cops/origin-secret
CACHE_SECRET=cops/cache-auth-token
CACHE_NODE_TYPE=cache.t3.micro      # cache.t4g.micro had no capacity in ap-south-1a
CACHE_ENGINE_VERSION=8.2
CACHE_PARAM_GROUP=default.valkey8
CACHE_AZ=ap-south-1a                # empty = let AWS choose
SERVICE_MAX=3

export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION AWS_PAGER="" ORIGIN_PARAM

TMP=$(mktemp -d)
chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT

log()  { printf '\n==> %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

# ---------- lookups (print "missing" / empty when a resource doesn't exist) ----------
rds_status()   { aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].DBInstanceStatus' --output text 2>/dev/null || echo missing; }
cache_status() { aws elasticache describe-replication-groups --replication-group-id "$CACHE_ID" --query 'ReplicationGroups[0].Status' --output text 2>/dev/null || echo missing; }
cache_endpoint() { aws elasticache describe-replication-groups --replication-group-id "$CACHE_ID" --query 'ReplicationGroups[0].NodeGroups[0].PrimaryEndpoint.Address' --output text; }
alb_arn()      { aws elbv2 describe-load-balancers --names "$ALB_NAME" --query 'LoadBalancers[0].LoadBalancerArn' --output text 2>/dev/null || true; }
alb_dns()      { aws elbv2 describe-load-balancers --names "$ALB_NAME" --query 'LoadBalancers[0].DNSName' --output text 2>/dev/null || true; }
tg_arn()       { aws elbv2 describe-target-groups --names "$TG_NAME" --query 'TargetGroups[0].TargetGroupArn' --output text; }
svc_field()    { aws ecs describe-services --cluster "$CLUSTER" --services "$SERVICE" --query "services[0].$1" --output text; }
sg_id() {
  local vpc
  vpc=$(aws elbv2 describe-target-groups --names "$TG_NAME" --query 'TargetGroups[0].VpcId' --output text)
  aws ec2 describe-security-groups --filters "Name=vpc-id,Values=$vpc" "Name=group-name,Values=$1" \
    --query 'SecurityGroups[0].GroupId' --output text
}

# wait_status LABEL GETTER WANTED [FAIL_STATE...]: poll every 15 s, up to 30 min
wait_status() {
  local label=$1 getter=$2 want=$3 s last="" i f
  shift 3
  for ((i = 0; i < 120; i++)); do
    s=$($getter)
    [[ $s != "$last" ]] && info "$label: $s" && last=$s
    [[ $s == "$want" ]] && return 0
    for f in "$@"; do [[ $s == "$f" ]] && die "$label ended in state '$s'"; done
    sleep 15
  done
  die "timed out waiting for $label to be $want"
}

# ---------- ECS ----------
ecs_scale() { # ecs_scale N: set auto scaling min to N and desired to N (desired=0 stops all tasks)
  aws application-autoscaling register-scalable-target --service-namespace ecs \
    --scalable-dimension ecs:service:DesiredCount --resource-id "service/$CLUSTER/$SERVICE" \
    --min-capacity "$1" --max-capacity "$SERVICE_MAX" >/dev/null
  aws ecs update-service --cluster "$CLUSTER" --service "$SERVICE" --desired-count "$1" "${@:2}" >/dev/null
  info "desired tasks -> $1, waiting until the service is stable (a few minutes)"
  aws ecs wait services-stable --cluster "$CLUSTER" --services "$SERVICE"
  info "ECS: $(svc_field runningCount) running"
}

# ---------- RDS ----------
rds_stop() {
  local s; s=$(rds_status)
  case $s in
    stopped|stopping) info "RDS already $s" ;;
    available) aws rds stop-db-instance --db-instance-identifier "$DB_ID" >/dev/null; info "RDS stopping (keeps data; AWS restarts it after 7 days)" ;;
    starting|modifying|backing-up|rebooting)
      wait_status RDS rds_status available
      aws rds stop-db-instance --db-instance-identifier "$DB_ID" >/dev/null; info "RDS stopping" ;;
    *) die "RDS is '$s', not stopping it" ;;
  esac
}
rds_start() { # starts it, does not wait
  local s; s=$(rds_status)
  case $s in
    available|starting) info "RDS $s" ;;
    stopping) wait_status RDS rds_status stopped; aws rds start-db-instance --db-instance-identifier "$DB_ID" >/dev/null; info "RDS starting" ;;
    stopped) aws rds start-db-instance --db-instance-identifier "$DB_ID" >/dev/null; info "RDS starting (5-10 min)" ;;
    *) die "RDS is '$s'" ;;
  esac
}

# ---------- ALB ----------
save_origin_secret() { # copy the X-Origin-Verify value from the live ALB rule into SSM
  local alb=$1 listener
  listener=$(aws elbv2 describe-listeners --load-balancer-arn "$alb" --query 'Listeners[?Port==`80`].ListenerArn | [0]' --output text)
  aws elbv2 describe-rules --listener-arn "$listener" --output json | jq -e '
      [.Rules[].Conditions[] | select(.Field == "http-header" and .HttpHeaderConfig.HttpHeaderName == "X-Origin-Verify")
       | .HttpHeaderConfig.Values[0]][0] // empty
      | {Name: env.ORIGIN_PARAM, Value: ., Type: "SecureString", Overwrite: true}' >"$TMP/param.json" \
    || die "no X-Origin-Verify rule on $ALB_NAME; not deleting it"
  aws ssm put-parameter --cli-input-json "file://$TMP/param.json" >/dev/null
  rm -f "$TMP/param.json"
  info "origin secret saved to SSM $ORIGIN_PARAM"
}

alb_delete() {
  local alb; alb=$(alb_arn)
  if [[ -z $alb || $alb == None ]]; then info "ALB already deleted"; return; fi
  save_origin_secret "$alb"
  aws elbv2 delete-load-balancer --load-balancer-arn "$alb"
  aws elbv2 wait load-balancers-deleted --load-balancer-arns "$alb"
  info "ALB deleted (target group $TG_NAME kept)"
}

alb_create() {
  local alb subnets sg tg listener secret
  alb=$(alb_arn)
  if [[ -n $alb && $alb != None ]]; then info "ALB exists: $(alb_dns)"; return; fi

  secret=$(aws ssm get-parameter --name "$ORIGIN_PARAM" --with-decryption --query Parameter.Value --output text 2>/dev/null) \
    || die "SSM $ORIGIN_PARAM not found. Store your ORIGIN_SECRET first:
  aws ssm put-parameter --name $ORIGIN_PARAM --type SecureString --value <ORIGIN_SECRET>"
  # The ALB goes in the same public subnets as the ECS tasks.
  read -r -a subnets <<<"$(svc_field 'networkConfiguration.awsvpcConfiguration.subnets' | tr '\t' ' ')"
  sg=$(sg_id cops-alb)
  tg=$(tg_arn)

  alb=$(aws elbv2 create-load-balancer --name "$ALB_NAME" --type application --scheme internet-facing \
    --ip-address-type ipv4 --subnets "${subnets[@]}" --security-groups "$sg" \
    --tags Key=Project,Value=cops --query 'LoadBalancers[0].LoadBalancerArn' --output text)
  info "ALB creating, waiting until active (2-4 min)"
  aws elbv2 wait load-balancer-available --load-balancer-arns "$alb"
  aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$alb" \
    --attributes Key=routing.http.drop_invalid_header_fields.enabled,Value=true >/dev/null

  listener=$(aws elbv2 create-listener --load-balancer-arn "$alb" --protocol HTTP --port 80 \
    --default-actions 'Type=fixed-response,FixedResponseConfig={StatusCode=403,ContentType=text/plain,MessageBody=Forbidden}' \
    --query 'Listeners[0].ListenerArn' --output text)
  # Built in a private temp file so the secret never appears on a command line.
  SECRET=$secret LISTENER=$listener TG=$tg jq -n '{
      ListenerArn: env.LISTENER, Priority: 10,
      Conditions: [{Field: "http-header", HttpHeaderConfig: {HttpHeaderName: "X-Origin-Verify", Values: [env.SECRET]}}],
      Actions: [{Type: "forward", TargetGroupArn: env.TG}]}' >"$TMP/rule.json"
  aws elbv2 create-rule --cli-input-json "file://$TMP/rule.json" >/dev/null
  rm -f "$TMP/rule.json"
  info "ALB ready: $(alb_dns)"
}

cloudfront_repoint() { # point CloudFront origins that used an old cops-alb DNS name at the new one
  local new=$1 id etag ids
  ids=$(aws cloudfront list-distributions --query 'DistributionList.Items[].Id' --output text 2>/dev/null || true)
  [[ -z $ids || $ids == None ]] && { info "no CloudFront distribution yet, nothing to update"; return; }
  for id in $ids; do
    aws cloudfront get-distribution-config --id "$id" --output json >"$TMP/cf.json"
    NEW=$new jq -e '[.DistributionConfig.Origins.Items[].DomainName
                     | select(test("^cops-alb-.*\\.elb\\.amazonaws\\.com$") and . != env.NEW)] | length > 0' \
      "$TMP/cf.json" >/dev/null || continue
    etag=$(jq -r .ETag "$TMP/cf.json")
    NEW=$new jq '.DistributionConfig | .Origins.Items |= map(
                   if (.DomainName | test("^cops-alb-.*\\.elb\\.amazonaws\\.com$")) then .DomainName = env.NEW else . end)' \
      "$TMP/cf.json" >"$TMP/cf-config.json"
    aws cloudfront update-distribution --id "$id" --if-match "$etag" \
      --distribution-config "file://$TMP/cf-config.json" >/dev/null
    info "CloudFront $id origin -> $new (deploys in ~5 min)"
  done
  rm -f "$TMP/cf.json" "$TMP/cf-config.json"
}

# ---------- cache ----------
cache_delete() {
  local s; s=$(cache_status)
  case $s in
    missing) info "cache already deleted"; return ;;
    deleting) ;;
    *) aws elasticache delete-replication-group --replication-group-id "$CACHE_ID" >/dev/null
       info "cache deleting (no backup: Postgres holds the real data)" ;;
  esac
  wait_status cache cache_status missing
}

cache_create() { # starts creation, does not wait
  local s; s=$(cache_status)
  case $s in
    available|creating|modifying) info "cache $s"; return ;;
    missing) ;;
    deleting) wait_status cache cache_status missing ;;
    *) die "cache is '$s'. Delete it in the console (ElastiCache -> $CACHE_ID -> Delete) and rerun" ;;
  esac
  local token sg
  token=$(aws secretsmanager get-secret-value --secret-id "$CACHE_SECRET" --query SecretString --output text)
  sg=$(sg_id cops-cache)
  TOKEN=$token SG=$sg ID=$CACHE_ID NODE=$CACHE_NODE_TYPE VER=$CACHE_ENGINE_VERSION PG=$CACHE_PARAM_GROUP AZ=$CACHE_AZ jq -n '{
      ReplicationGroupId: env.ID, ReplicationGroupDescription: "cops cache",
      Engine: "valkey", EngineVersion: env.VER, CacheNodeType: env.NODE, NumCacheClusters: 1,
      CacheParameterGroupName: env.PG, CacheSubnetGroupName: "cops-cache", SecurityGroupIds: [env.SG],
      Port: 6379, NetworkType: "ipv4",
      TransitEncryptionEnabled: true, TransitEncryptionMode: "required", AtRestEncryptionEnabled: true,
      AuthToken: env.TOKEN,
      AutomaticFailoverEnabled: false, MultiAZEnabled: false, SnapshotRetentionLimit: 0,
      AutoMinorVersionUpgrade: true, Tags: [{Key: "Project", Value: "cops"}]}
    + (if env.AZ != "" then {PreferredCacheClusterAZs: [env.AZ]} else {} end)' >"$TMP/cache.json"
  aws elasticache create-replication-group --cli-input-json "file://$TMP/cache.json" >/dev/null
  rm -f "$TMP/cache.json"
  info "cache creating (10-15 min)"
}

# Prints the task definition ARN to deploy: the current one, or a new revision if REDIS_HOST changed.
taskdef_for_cache() {
  local host=$1 cur cur_host
  cur=$(svc_field taskDefinition)
  aws ecs describe-task-definition --task-definition "$cur" --query taskDefinition --output json >"$TMP/td.json"
  cur_host=$(jq -r '[.containerDefinitions[].environment[]? | select(.name == "REDIS_HOST") | .value][0]' "$TMP/td.json")
  if [[ $cur_host == "$host" ]]; then echo "$cur"; return; fi
  HOST=$host jq '
      with_entries(select(.key as $k | ["family","taskRoleArn","executionRoleArn","networkMode","containerDefinitions",
        "volumes","placementConstraints","requiresCompatibilities","cpu","memory","runtimePlatform","pidMode",
        "ipcMode","proxyConfiguration","ephemeralStorage"] | index($k)))
      | .containerDefinitions |= map(if .environment then .environment |= map(
          if .name == "REDIS_HOST" then .value = env.HOST else . end) else . end)' "$TMP/td.json" >"$TMP/td-new.json"
  aws ecs register-task-definition --cli-input-json "file://$TMP/td-new.json" \
    --query taskDefinition.taskDefinitionArn --output text
}

# ---------- commands ----------
cmd_status() {
  local alb_d tg
  log "Status ($REGION)"
  info "RDS $DB_ID:       $(rds_status)"
  info "Cache $CACHE_ID:  $(cache_status)"
  alb_d=$(alb_dns); info "ALB $ALB_NAME:      ${alb_d:-missing}"
  info "ECS $SERVICE:     desired $(svc_field desiredCount), running $(svc_field runningCount) ($(svc_field taskDefinition | sed 's#.*/##'))"
  tg=$(tg_arn)
  info "Targets:          $(aws elbv2 describe-target-health --target-group-arn "$tg" --query 'TargetHealthDescriptions[].TargetHealth.State' --output text | tr '\t' ' ' || true)"
  info "CloudFront:       $(aws cloudfront list-distributions --query 'DistributionList.Items[].DomainName' --output text 2>/dev/null || echo none)"
}

cmd_pause() {
  log "Scaling ECS to 0";  ecs_scale 0
  log "Stopping RDS";      rds_stop
  log "Paused. Still billed: ALB (~\$0.8/day) and cache (~\$0.4/day). Use 'stop' to remove those too."
}

cmd_stop() {
  if [[ ${1:-} != -y ]]; then
    printf 'This scales ECS to 0, stops RDS, and DELETES the ALB %s and the cache %s.\n' "$ALB_NAME" "$CACHE_ID"
    printf '`start` recreates them (about 15-20 min). Continue? [y/N] '
    read -r ans; [[ $ans == [yY]* ]] || { echo aborted; exit 1; }
  fi
  log "Scaling ECS to 0";   ecs_scale 0
  log "Stopping RDS";       rds_stop
  log "Deleting ALB";       alb_delete
  log "Deleting cache";     cache_delete
  log "Stopped. Left: RDS storage, secrets, ECR, S3, logs (a few \$ per month). RDS restarts itself after 7 days: run stop again then."
}

cmd_start() {
  local td dns
  log "Starting RDS";         rds_start
  log "Creating cache";       cache_create
  log "Creating ALB";         alb_create
  dns=$(alb_dns)
  log "CloudFront origin";    cloudfront_repoint "$dns"
  log "Waiting for RDS";      wait_status RDS rds_status available
  log "Waiting for cache";    wait_status cache cache_status available create-failed
  td=$(taskdef_for_cache "$(cache_endpoint)")
  [[ $td == "$(svc_field taskDefinition)" ]] || info "new task definition (cache endpoint changed): ${td##*/}"
  log "Starting 1 API task";  ecs_scale 1 --task-definition "$td"
  cmd_status
  log "Up. Test via CloudFront: https://<CLOUDFRONT_URL>/api/health"
}

aws sts get-caller-identity --query Arn --output text >/dev/null || die "AWS CLI not logged in"
command -v jq >/dev/null || die "jq is required"

case ${1:-} in
  status) cmd_status ;;
  pause)  cmd_pause ;;
  stop)   cmd_stop "${2:-}" ;;
  start)  cmd_start ;;
  *) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
