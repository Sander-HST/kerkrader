#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
api_gateway="$root/infra/api-gateway.tf"
cloudfront="$root/infra/cloudfront.tf"
variables="$root/infra/variables.tf"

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

assert_contains "$api_gateway" 'route_key              = aws_apigatewayv2_route.root.route_key'
assert_contains "$api_gateway" 'route_key              = aws_apigatewayv2_route.proxy.route_key'
assert_contains "$api_gateway" 'route_key = "ANY /"'
assert_contains "$api_gateway" 'route_key = "ANY /{proxy+}"'
[[ "$(grep -Fc 'throttling_burst_limit = var.api_throttling_burst_limit' "$api_gateway")" -eq 2 ]]
[[ "$(grep -Fc 'throttling_rate_limit  = var.api_throttling_rate_limit' "$api_gateway")" -eq 2 ]]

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
assert_contains "$cloudfront" 'cookie_behavior = "all"'
assert_contains "$cloudfront" 'query_string_behavior = "all"'
assert_contains "$cloudfront" 'default_ttl = 0'
assert_contains "$cloudfront" 'origin_request_policy_id = aws_cloudfront_origin_request_policy.api.id'
assert_contains "$cloudfront" 'cache_policy_id          = aws_cloudfront_cache_policy.api_disabled.id'

assert_contains "$variables" 'variable "lambda_reserved_concurrency"'
assert_contains "$variables" 'default     = -1'
assert_contains "$root/infra/lambda.tf" 'reserved_concurrent_executions = var.lambda_reserved_concurrency'

echo "Infrastructure config regression tests passed."
