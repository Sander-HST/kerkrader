output "site_bucket_name" {
  description = "Private S3 bucket containing the prerendered frontend."
  value       = aws_s3_bucket.site.bucket
}

output "media_bucket_name" {
  description = "Private S3 bucket containing church media objects."
  value       = aws_s3_bucket.media.bucket
}

output "maps_bucket_name" {
  description = "Private S3 bucket containing versioned public-geography map archives."
  value       = aws_s3_bucket.maps.bucket
}

output "public_media_base_url" {
  description = "Public CloudFront base URL; append a media object key to resolve an image."
  value       = "https://${var.domain_name}"
}

output "cloudfront_distribution_id" {
  description = "Distribution identifier used for frontend cache invalidations."
  value       = aws_cloudfront_distribution.site.id
}

output "site_url" {
  description = "HTTPS URL for the production site."
  value       = "https://${var.domain_name}"
}

output "api_gateway_endpoint" {
  description = "Regional HTTP API endpoint used as the CloudFront API origin."
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "github_deployment_role_arn" {
  description = "Role ARN to configure as the GitHub Actions AWS role."
  value       = aws_iam_role.github_deploy.arn
}

output "github_map_publisher_role_arn" {
  description = "Scoped OIDC role ARN for the separately approved map publishing workflow."
  value       = aws_iam_role.github_map_publisher.arn
}

output "churches_table_name" {
  description = "Church catalog table for separately authorized content import."
  value       = aws_dynamodb_table.churches.name
}

output "sessions_table_name" {
  description = "Authoritative game session table with DynamoDB TTL."
  value       = aws_dynamodb_table.sessions.name
}

output "challenges_table_name" {
  description = "Private daily challenge table containing draft and published history."
  value       = aws_dynamodb_table.challenges.name
}

output "research_integrations_table_name" {
  description = "Private research service token, rate-limit, idempotency, and audit table."
  value       = aws_dynamodb_table.research_integrations.name
}
