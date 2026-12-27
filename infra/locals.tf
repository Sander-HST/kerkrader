data "aws_caller_identity" "current" {}

data "aws_route53_zone" "site" {
  name         = "${var.domain_name}."
  private_zone = false
}

data "aws_iam_openid_connect_provider" "github" {
  arn = var.github_oidc_provider_arn
}

locals {
  name_prefix  = "${var.project_name}-${var.environment}"
  site_bucket  = "${var.project_name}-${var.environment}-${data.aws_caller_identity.current.account_id}-site"
  media_bucket = "${var.project_name}-${var.environment}-${data.aws_caller_identity.current.account_id}-media"
  maps_bucket  = "${var.project_name}-${var.environment}-${data.aws_caller_identity.current.account_id}-maps"

  common_tags = {
    Application = var.project_name
    Environment = var.environment
    ManagedBy   = "Terraform"
  }
}
