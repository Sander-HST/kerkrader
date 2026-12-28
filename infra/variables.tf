variable "project_name" {
  description = "Short project identifier used in resource names."
  type        = string
  default     = "kerkrader"
}

variable "environment" {
  description = "Deployment environment name."
  type        = string
  default     = "production"
}

variable "aws_region" {
  description = "AWS region for application resources."
  type        = string
  default     = "eu-west-1"
}

variable "domain_name" {
  description = "Public domain served by CloudFront."
  type        = string
  default     = "kerkrader.nl"
}

variable "lambda_reserved_concurrency" {
  description = "Maximum concurrent Lambda executions reserved for this application."
  type        = number
  default     = 5
}

variable "lambda_timeout_seconds" {
  description = "Maximum Lambda execution duration."
  type        = number
  default     = 15
}

variable "api_throttling_burst_limit" {
  description = "API Gateway per-route burst limit."
  type        = number
  default     = 10
}

variable "api_throttling_rate_limit" {
  description = "API Gateway per-route steady-state request rate."
  type        = number
  default     = 5
}

variable "dynamodb_max_read_request_units" {
  description = "Maximum on-demand read request units per second per table."
  type        = number
  default     = 1000
}

variable "dynamodb_max_write_request_units" {
  description = "Maximum on-demand write request units per second per table."
  type        = number
  default     = 1000
}

variable "dynamodb_churches_table_name" {
  description = "Name of the church catalog table."
  type        = string
  default     = "churches"
}

variable "dynamodb_sessions_table_name" {
  description = "Name of the authoritative game session table."
  type        = string
  default     = "game-sessions"
}

variable "dynamodb_research_integrations_table_name" {
  description = "Name of the private service-token, rate-limit, idempotency, and audit table."
  type        = string
  default     = "research-integrations"
}

variable "dynamodb_media_cleanups_table_name" {
  description = "Name of the durable church media cleanup work table."
  type        = string
  default     = "media-cleanups"
}

variable "log_retention_days" {
  description = "CloudWatch log retention period."
  type        = number
  default     = 14
}

variable "monthly_budget_amount" {
  description = "Monthly AWS cost alert threshold in USD. This is not a spending cap."
  type        = number
  default     = 10
}

variable "budget_alert_email" {
  description = "Email address subscribed to AWS Budget alerts; confirm the subscription."
  type        = string
  sensitive   = true
}

variable "budget_alert_thresholds" {
  description = "Percentages of the monthly budget that trigger actual-cost email notifications."
  type        = list(number)
  default     = [50, 80, 100]
}

variable "github_oidc_provider_arn" {
  description = "ARN of the account's pre-created token.actions.githubusercontent.com OIDC provider."
  type        = string
}

variable "github_oidc_subject" {
  description = "Complete immutable repository/environment OIDC subject issued by GitHub."
  type        = string
  default     = "repo:Sander-HST@244898903/kerkrader@1486887807:environment:production"
}

variable "github_map_publisher_oidc_subject" {
  description = "Complete immutable repository/environment OIDC subject for map publishing."
  type        = string
  default     = "repo:Sander-HST@244898903/kerkrader@1486887807:environment:map-publishing"
}

variable "terraform_state_bucket" {
  description = "Name of the separately bootstrapped S3 bucket that stores Terraform state."
  type        = string
}

variable "lambda_package_path" {
  description = "Path to the built Nitro Lambda server directory."
  type        = string
  default     = "../.output/lambda/server"
}
