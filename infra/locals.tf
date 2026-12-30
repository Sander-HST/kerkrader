data "aws_caller_identity" "current" {}

data "aws_route53_zone" "site" {
  name         = "${var.domain_name}."
  private_zone = false
}

data "aws_iam_openid_connect_provider" "github" {
  arn = var.github_oidc_provider_arn
}

data "aws_secretsmanager_secret" "admin_session" {
  name = var.admin_secret_name
}

data "aws_secretsmanager_secret" "research_pepper" {
  name = var.research_pepper_secret_name
}

locals {
  name_prefix  = "${var.project_name}-${var.environment}"
  site_bucket  = "${var.project_name}-${var.environment}-${data.aws_caller_identity.current.account_id}-site"
  media_bucket = "${var.project_name}-${var.environment}-${data.aws_caller_identity.current.account_id}-media"
  maps_bucket  = "${var.project_name}-${var.environment}-${data.aws_caller_identity.current.account_id}-maps"

  dynamodb_churches_table_arn   = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/${var.dynamodb_churches_table_name}"
  dynamodb_sessions_table_arn   = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/${var.dynamodb_sessions_table_name}"
  dynamodb_challenges_table_arn = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/${var.dynamodb_challenges_table_name}"
  lambda_log_group_arn          = "arn:aws:logs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:log-group:/aws/lambda/${local.name_prefix}-nitro"

  common_tags = {
    Application = var.project_name
    Environment = var.environment
    ManagedBy   = "Terraform"
  }
}
