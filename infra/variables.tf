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
  description = "Reserved Lambda executions; -1 disables the function-specific concurrency ceiling until explicitly re-enabled."
  type        = number
  default     = -1
}

variable "media_cleanup_reserved_concurrency" {
  description = "Reserved media cleanup Lambda executions; -1 uses unreserved account concurrency."
  type        = number
  default     = -1
}

variable "lambda_timeout_seconds" {
  description = "Maximum Lambda execution duration."
  type        = number
  default     = 29

  validation {
    condition     = var.lambda_timeout_seconds >= 1 && var.lambda_timeout_seconds <= 29
    error_message = "The Lambda timeout must be between 1 and 29 seconds to stay within the HTTP API integration timeout."
  }
}

variable "lambda_memory_size" {
  description = "Memory allocated to the Nitro Lambda, including bounded image processing."
  type        = number
  default     = 512

  validation {
    condition     = var.lambda_memory_size >= 128 && var.lambda_memory_size <= 10240
    error_message = "Lambda memory must be between 128 MB and 10240 MB."
  }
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

variable "dynamodb_challenges_table_name" {
  description = "Name of the private daily challenge table."
  type        = string
  default     = "daily-challenges"
}

variable "dynamodb_challenges_point_in_time_recovery_enabled" {
  description = "Enable DynamoDB point-in-time recovery for persisted daily challenge history."
  type        = bool
  default     = false
}

variable "admin_secret_name" {
  description = "Name of the pre-created Secrets Manager secret holding the admin session password."
  type        = string
  default     = "kerkrader/production/admin-session"
}

variable "research_pepper_secret_name" {
  description = "Name of the separately pre-created Secrets Manager research token pepper secret."
  type        = string
  default     = "kerkrader/production/research-token-pepper"
}

variable "research_trusted_lambda_ingress_enabled" {
  description = "Enable research traffic through the Lambda/API Gateway boundary only after the deployed invocation policy has been independently verified."
  type        = bool
  default     = false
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
