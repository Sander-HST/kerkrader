resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.name_prefix}-nitro"
  retention_in_days = var.log_retention_days
}

data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = var.lambda_package_path
  output_path = "${path.module}/lambda.zip"
}

resource "aws_lambda_function" "nitro" {
  function_name                  = "${local.name_prefix}-nitro"
  role                           = aws_iam_role.lambda.arn
  handler                        = "index.handler"
  runtime                        = "nodejs22.x"
  filename                       = data.archive_file.lambda.output_path
  source_code_hash               = data.archive_file.lambda.output_base64sha256
  memory_size                    = var.lambda_memory_size
  timeout                        = var.lambda_timeout_seconds
  reserved_concurrent_executions = var.lambda_reserved_concurrency

  environment {
    variables = {
      NUXT_AWS_REGION                           = var.aws_region
      NUXT_DYNAMODB_CHURCHES_TABLE              = aws_dynamodb_table.churches.name
      NUXT_DYNAMODB_SESSIONS_TABLE              = aws_dynamodb_table.sessions.name
      NUXT_DYNAMODB_CHALLENGES_TABLE            = aws_dynamodb_table.challenges.name
      NUXT_DYNAMODB_RESEARCH_INTEGRATIONS_TABLE = aws_dynamodb_table.research_integrations.name
      NUXT_DYNAMODB_USE_LOCAL                   = "false"
      NUXT_DYNAMODB_ENDPOINT                    = ""
      NUXT_MEDIA_BUCKET                         = aws_s3_bucket.media.bucket
      NUXT_MEDIA_USE_LOCAL                      = "false"
      NUXT_MEDIA_ENDPOINT                       = ""
      NUXT_PUBLIC_MEDIA_BASE_URL                = "/"
      NUXT_PUBLIC_DEV_GAME_RESET_ENABLED        = "false"
      NUXT_APP_URL                              = "https://${var.domain_name}"
      NUXT_ADMIN_SECRET_ID                      = data.aws_secretsmanager_secret.admin_session.arn
    }
  }

  depends_on = [
    aws_iam_role_policy.lambda_runtime,
    aws_cloudwatch_log_group.lambda,
  ]
}
