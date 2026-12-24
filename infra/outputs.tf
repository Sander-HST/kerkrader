output "site_bucket_name" {
  description = "Private S3 bucket containing the prerendered frontend."
  value       = aws_s3_bucket.site.bucket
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
