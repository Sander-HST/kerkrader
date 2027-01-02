#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
api_gateway="$root/infra/api-gateway.tf"
cloudfront="$root/infra/cloudfront.tf"
variables="$root/infra/variables.tf"
iam="$root/infra/iam.tf"

assert_contains() {
  local file="$1"
  local expected="$2"
  if ! grep -Fq "$expected" "$file"; then
    echo "Expected '$expected' in $file" >&2
    exit 1
  fi
}

assert_not_contains() {
  local file="$1"
  local unexpected="$2"
  if grep -Fq "$unexpected" "$file"; then
    echo "Unexpected '$unexpected' in $file" >&2
    exit 1
  fi
}

statement_text() {
  local sid="$1"
  awk -v sid="$sid" '
    /^  statement \{/ {
      in_statement = 1
      depth = 1
      found = 0
      text = $0 ORS
      next
    }
    in_statement {
      text = text $0 ORS
      if (index($0, sid) > 0) found = 1
      opens = gsub(/\{/, "&")
      closes = gsub(/\}/, "&")
      depth += opens - closes
      if (depth == 0) {
        if (found) printf "%s", text
        in_statement = 0
      }
    }
  ' "$iam"
}

deployment_policy_text() {
  awk '
    /^data "aws_iam_policy_document" "github_deploy" \{/ {
      in_policy = 1
      depth = 1
      text = $0 ORS
      next
    }
    in_policy {
      text = text $0 ORS
      opens = gsub(/\{/, "&")
      closes = gsub(/\}/, "&")
      depth += opens - closes
      if (depth == 0) {
        printf "%s", text
        exit
      }
    }
  ' "$iam"
}

assert_statement_contains() {
  local sid="$1"
  local expected="$2"
  local statement
  statement="$(statement_text "$sid")"
  if [[ -z "$statement" ]] || ! grep -Fq "$expected" <<< "$statement"; then
    echo "Expected '$expected' in IAM statement $sid" >&2
    exit 1
  fi
}

assert_deployment_policy_not_contains() {
  local unexpected="$1"
  local policy
  policy="$(deployment_policy_text)"
  if [[ -z "$policy" ]] || grep -Fq "$unexpected" <<< "$policy"; then
    echo "Unexpected '$unexpected' in GitHub deployment policy" >&2
    exit 1
  fi
}

assert_statement_not_contains() {
  local sid="$1"
  local unexpected="$2"
  local statement
  statement="$(statement_text "$sid")"
  if [[ -z "$statement" ]] || grep -Fq "$unexpected" <<< "$statement"; then
    echo "Unexpected '$unexpected' in IAM statement $sid" >&2
    exit 1
  fi
}

assert_contains "$api_gateway" 'route_key              = aws_apigatewayv2_route.root.route_key'
assert_contains "$api_gateway" 'route_key              = aws_apigatewayv2_route.proxy.route_key'
assert_contains "$api_gateway" 'route_key = "ANY /"'
assert_contains "$api_gateway" 'route_key = "ANY /{proxy+}"'
[[ "$(grep -Fc 'throttling_burst_limit = var.api_throttling_burst_limit' "$api_gateway")" -eq 2 ]]
[[ "$(grep -Fc 'throttling_rate_limit  = var.api_throttling_rate_limit' "$api_gateway")" -eq 2 ]]
assert_not_contains "$api_gateway" 'resource "aws_lambda_permission" "api"'
assert_contains "$api_gateway" 'resource "aws_lambda_resource_policy" "api"'
assert_contains "$api_gateway" 'resource_arn = aws_lambda_function.nitro.arn'
assert_contains "$api_gateway" 'prevent_destroy = true'
assert_contains "$api_gateway" 'variable = "aws:PrincipalServiceName"'
assert_contains "$api_gateway" 'variable = "aws:SourceArn"'
assert_contains "$api_gateway" 'values   = ["${aws_apigatewayv2_api.http.execution_arn}/$default/*/api/*"]'

assert_not_contains "$cloudfront" '"X-Forwarded-Proto"'
assert_not_contains "$cloudfront" '"Host"'
assert_contains "$cloudfront" '"Accept"'
assert_contains "$cloudfront" '"Authorization"'
assert_contains "$cloudfront" '"Content-Type"'
assert_contains "$cloudfront" '"Origin"'
assert_contains "$cloudfront" '"Referer"'
assert_contains "$cloudfront" '"User-Agent"'
assert_contains "$cloudfront" '"X-Forwarded-For"'
assert_contains "$cloudfront" '"X-Forwarded-Host"'
assert_contains "$cloudfront" '"X-CSRF-Token"'
assert_contains "$cloudfront" '"X-Photo-Metadata"'
assert_contains "$cloudfront" 'cookie_behavior = "all"'
assert_contains "$cloudfront" 'query_string_behavior = "all"'
assert_contains "$cloudfront" 'default_ttl = 0'
assert_contains "$cloudfront" 'origin_request_policy_id = aws_cloudfront_origin_request_policy.api.id'
assert_contains "$cloudfront" 'cache_policy_id          = aws_cloudfront_cache_policy.api_disabled.id'

assert_contains "$variables" 'variable "lambda_reserved_concurrency"'
assert_contains "$variables" 'default     = -1'
assert_contains "$root/infra/lambda.tf" 'reserved_concurrent_executions = var.lambda_reserved_concurrency'
assert_contains "$variables" 'variable "media_cleanup_reserved_concurrency"'
assert_contains "$root/infra/lambda.tf" 'reserved_concurrent_executions = var.media_cleanup_reserved_concurrency'
assert_contains "$root/infra/terraform.tfvars.example" 'lambda_reserved_concurrency      = -1'
assert_contains "$root/infra/terraform.tfvars.example" 'media_cleanup_reserved_concurrency = -1'
assert_contains "$variables" 'variable "research_trusted_lambda_ingress_enabled"'
assert_contains "$variables" 'default     = false'
assert_contains "$root/infra/lambda.tf" 'NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS       = var.research_trusted_lambda_ingress_enabled ? "aws-api-gateway" : "disabled"'
for variable in lambda_reserved_concurrency media_cleanup_reserved_concurrency; do
  awk -v variable="$variable" '
    $0 == "variable \"" variable "\" {" { in_variable = 1; next }
    in_variable && /^}/ { exit !found }
    in_variable && $0 ~ /default[[:space:]]*=[[:space:]]*-1/ { found = 1 }
    END { if (!found) exit 1 }
  ' "$variables"
done

assert_statement_contains "DiscoverAndCreateResources" '"route53:ListHostedZones"'
assert_statement_contains "DiscoverAndCreateResources" 'resources = ["*"]'
assert_statement_not_contains "DiscoverAndCreateResources" '"cloudfront:List*"'
assert_statement_not_contains "DiscoverAndCreateResources" '"iam:List*"'
assert_statement_not_contains "DiscoverAndCreateResources" '"lambda:List*"'
assert_statement_not_contains "DiscoverAndCreateResources" '"s3:CreateBucket"'

assert_statement_contains "CreateApplicationBuckets" '"s3:CreateBucket"'
assert_statement_contains "CreateApplicationBuckets" '"arn:aws:s3:::${local.site_bucket}", "arn:aws:s3:::${local.media_bucket}", "arn:aws:s3:::${local.maps_bucket}"'
assert_statement_not_contains "CreateApplicationBuckets" 'resources = ["*"]'

assert_statement_contains "ReadApplicationBucketConfiguration" '"s3:GetAccelerateConfiguration"'
assert_statement_contains "ReadApplicationBucketConfiguration" '"s3:GetLifecycleConfiguration"'
assert_statement_contains "ReadApplicationBucketConfiguration" '"s3:GetReplicationConfiguration"'
assert_statement_contains "ReadApplicationBucketConfiguration" 'resources = [aws_s3_bucket.site.arn, aws_s3_bucket.media.arn, aws_s3_bucket.maps.arn]'
assert_statement_not_contains "ReadApplicationBucketConfiguration" '/*'
assert_statement_not_contains "ReadApplicationBucketConfiguration" 'terraform_state_bucket'

assert_statement_contains "ManageCloudFrontResources" '"cloudfront:DescribeFunction"'
assert_statement_contains "ManageCloudFrontResources" '"cloudfront:ListTagsForResource"'
assert_statement_contains "ManageCloudFrontResources" 'function/${local.name_prefix}-pretty-urls'
assert_statement_contains "ManageCloudFrontResources" 'distribution/${aws_cloudfront_distribution.site.id}'
assert_statement_contains "ManageCloudFrontResources" 'cache-policy/${aws_cloudfront_cache_policy.maps_immutable.id}'
assert_statement_contains "ManageCloudFrontResources" 'cache-policy/${aws_cloudfront_cache_policy.maps_active.id}'
assert_statement_contains "ManageCloudFrontResources" 'origin-access-control/${aws_cloudfront_origin_access_control.maps.id}'
assert_statement_contains "ManageCloudFrontResources" 'origin-request-policy/${aws_cloudfront_origin_request_policy.maps.id}'
assert_statement_not_contains "ManageCloudFrontResources" 'distribution/*'
assert_statement_not_contains "ManageCloudFrontResources" 'cloudfront:Get*'
assert_statement_not_contains "ManageCloudFrontResources" 'cloudfront:List*'

assert_statement_contains "ManageBudget" '"budgets:ListTagsForResource"'
assert_statement_contains "ManageBudget" '"budgets:ModifyBudget"'
assert_statement_contains "ManageBudget" '"budgets:ViewBudget"'
assert_statement_contains "ManageBudget" '"budgets:TagResource"'
assert_statement_contains "ManageBudget" '"budgets:UntagResource"'
assert_statement_contains "ManageBudget" 'budget/${local.name_prefix}-monthly'
assert_statement_not_contains "ManageBudget" '"budgets:DeleteBudget"'
assert_statement_not_contains "ManageBudget" '"budgets:DescribeBudget"'

assert_statement_contains "ManageLambdaAlarm" '"cloudwatch:ListTagsForResource"'
assert_statement_contains "ManageLambdaAlarm" 'alarm:${local.name_prefix}-lambda-errors'

assert_statement_contains "ManageLambda" '"lambda:DeleteFunctionConcurrency"'
assert_statement_contains "ManageLambda" '"lambda:GetFunctionCodeSigningConfig"'
assert_statement_contains "ManageLambda" '"lambda:ListTags"'
assert_statement_contains "ManageLambda" '"lambda:ListVersionsByFunction"'
assert_statement_contains "ManageLambda" 'function:${local.name_prefix}-nitro'
assert_statement_contains "ManageLambda" 'function:${local.name_prefix}-media-cleanup'
assert_statement_not_contains "ManageLambda" '"lambda:List*"'
assert_statement_not_contains "ManageLambda" '"lambda:Get*"'
assert_statement_contains "ManageNitroInvocationPolicy" '"lambda:GetResourcePolicy"'
assert_statement_contains "ManageNitroInvocationPolicy" '"lambda:PutResourcePolicy"'
assert_statement_contains "ManageNitroInvocationPolicy" 'resources = [aws_lambda_function.nitro.arn]'
assert_statement_not_contains "ManageNitroInvocationPolicy" '"lambda:DeleteResourcePolicy"'
assert_statement_not_contains "ManageNitroInvocationPolicy" '"lambda:InvokeFunction"'
assert_statement_not_contains "ManageNitroInvocationPolicy" 'resources = ["*"]'
assert_deployment_policy_not_contains '"lambda:InvokeFunction"'
assert_deployment_policy_not_contains '"lambda:DeleteResourcePolicy"'

assert_statement_contains "ReadLambdaExecutionRole" '"iam:ListRolePolicies"'
assert_statement_contains "ReadLambdaExecutionRole" '"iam:ListAttachedRolePolicies"'
assert_statement_contains "ReadLambdaExecutionRole" '"iam:ListRoleTags"'
assert_statement_contains "ReadLambdaExecutionRole" '"iam:ListInstanceProfilesForRole"'
assert_statement_contains "ReadLambdaExecutionRole" 'resources = [aws_iam_role.lambda.arn, aws_iam_role.media_cleanup_lambda.arn]'
assert_statement_not_contains "ReadLambdaExecutionRole" '"iam:PutRolePolicy"'
assert_statement_not_contains "ReadLambdaExecutionRole" '"iam:UpdateAssumeRolePolicy"'
assert_statement_contains "ReadMapPublisherRole" 'resources = [aws_iam_role.github_map_publisher.arn]'
assert_statement_not_contains "ReadMapPublisherRole" '"iam:PutRolePolicy"'
assert_statement_contains "PassLambdaExecutionRole" 'resources = [aws_iam_role.lambda.arn, aws_iam_role.media_cleanup_lambda.arn]'
assert_statement_contains "ManageMediaCleanupSchedule" 'rule/${local.name_prefix}-media-cleanup'
assert_statement_contains "ManageLogs" 'aws_cloudwatch_log_group.media_cleanup_lambda.arn'
assert_statement_contains "ManageLogs" '"logs:PutMetricFilter"'
assert_statement_contains "ManageLambdaAlarm" 'alarm:${local.name_prefix}-media-cleanup-unresolved'

assert_statement_contains "ReadDeploymentRole" 'resources = [aws_iam_role.github_deploy.arn]'
assert_statement_contains "ReadDeploymentRole" '"iam:GetRole"'
assert_statement_contains "ReadDeploymentRole" '"iam:GetRolePolicy"'
assert_statement_not_contains "ReadDeploymentRole" '"iam:PutRolePolicy"'
assert_statement_not_contains "ReadDeploymentRole" '"iam:DeleteRolePolicy"'
assert_statement_not_contains "ReadDeploymentRole" '"iam:UpdateAssumeRolePolicy"'

assert_statement_not_contains "ManageGameTables" '"dynamodb:GetItem"'
assert_statement_not_contains "ManageGameTables" '"dynamodb:PutItem"'
assert_statement_not_contains "ManageGameTables" '"dynamodb:DeleteItem"'
assert_statement_not_contains "ManageGameTables" '"dynamodb:Scan"'
assert_statement_contains "ManageMediaBucketConfiguration" 'resources = [aws_s3_bucket.media.arn]'
assert_statement_not_contains "ManageMediaBucketConfiguration" '"s3:PutObject"'
assert_statement_not_contains "ManageMediaBucketConfiguration" '"s3:DeleteObject"'
assert_statement_contains "ManageSiteBucket" '"s3:PutObject"'
assert_statement_contains "ManageSiteBucket" '"${aws_s3_bucket.site.arn}/*"'
assert_statement_not_contains "ManageSiteBucket" 'aws_s3_bucket.media.arn'
assert_deployment_policy_not_contains '"dynamodb:GetItem"'
assert_deployment_policy_not_contains '"dynamodb:PutItem"'
assert_deployment_policy_not_contains '"dynamodb:DeleteItem"'
assert_deployment_policy_not_contains 'aws_s3_bucket.media.arn}/*'

echo "Infrastructure config regression tests passed."
