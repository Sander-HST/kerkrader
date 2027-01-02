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
      NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE        = aws_dynamodb_table.media_cleanups.name
      NUXT_DYNAMODB_USE_LOCAL                   = "false"
      NUXT_DYNAMODB_ENDPOINT                    = ""
      NUXT_MEDIA_BUCKET                         = aws_s3_bucket.media.bucket
      NUXT_MEDIA_USE_LOCAL                      = "false"
      NUXT_MEDIA_ENDPOINT                       = ""
      NUXT_PUBLIC_MEDIA_BASE_URL                = "/"
      NUXT_PUBLIC_DEV_GAME_RESET_ENABLED        = "false"
      NUXT_APP_URL                              = "https://${var.domain_name}"
      NUXT_ADMIN_SECRET_ID                      = data.aws_secretsmanager_secret.admin_session.arn
      NUXT_RESEARCH_SECRET_ID                   = data.aws_secretsmanager_secret.research_pepper.arn
      NUXT_RESEARCH_TRUSTED_HTTPS_INGRESS       = var.research_trusted_lambda_ingress_enabled ? "aws-api-gateway" : "disabled"
    }
  }

  lifecycle {
    precondition {
      condition     = data.aws_secretsmanager_secret.research_pepper.arn != data.aws_secretsmanager_secret.admin_session.arn
      error_message = "The research pepper and admin session must use separate secrets."
    }
  }

  depends_on = [
    aws_iam_role_policy.lambda_runtime,
    aws_cloudwatch_log_group.lambda,
  ]
}

resource "aws_cloudwatch_log_group" "media_cleanup_lambda" {
  name              = "/aws/lambda/${local.name_prefix}-media-cleanup"
  retention_in_days = var.log_retention_days
}

resource "aws_iam_role" "media_cleanup_lambda" {
  name               = "${local.name_prefix}-media-cleanup-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume_role.json
  tags               = local.common_tags
}

data "aws_iam_policy_document" "media_cleanup_lambda_runtime" {
  statement {
    sid       = "WriteCleanupWorkerLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.media_cleanup_lambda.arn}:*"]
  }

  statement {
    sid       = "ManagePendingMediaCleanupRecords"
    actions   = ["dynamodb:DeleteItem", "dynamodb:Scan", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.media_cleanups.arn]
  }

  statement {
    sid       = "ReadChurchMediaReferences"
    actions   = ["dynamodb:Scan"]
    resources = [aws_dynamodb_table.churches.arn]
  }

  statement {
    sid       = "DeleteUnreferencedChurchMedia"
    actions   = ["s3:DeleteObject"]
    resources = ["${aws_s3_bucket.media.arn}/media/churches/*"]
  }
}

resource "aws_iam_role_policy" "media_cleanup_lambda_runtime" {
  name   = "${local.name_prefix}-media-cleanup-runtime"
  role   = aws_iam_role.media_cleanup_lambda.id
  policy = data.aws_iam_policy_document.media_cleanup_lambda_runtime.json
}

resource "aws_lambda_function" "media_cleanup" {
  function_name                  = "${local.name_prefix}-media-cleanup"
  role                           = aws_iam_role.media_cleanup_lambda.arn
  handler                        = "media-cleanup.handler"
  runtime                        = aws_lambda_function.nitro.runtime
  filename                       = data.archive_file.lambda.output_path
  source_code_hash               = data.archive_file.lambda.output_base64sha256
  timeout                        = 60
  reserved_concurrent_executions = var.media_cleanup_reserved_concurrency
  tags                           = local.common_tags

  environment {
    variables = {
      NUXT_AWS_REGION                    = var.aws_region
      NUXT_DYNAMODB_CHURCHES_TABLE       = aws_dynamodb_table.churches.name
      NUXT_DYNAMODB_MEDIA_CLEANUPS_TABLE = aws_dynamodb_table.media_cleanups.name
      NUXT_MEDIA_BUCKET                  = aws_s3_bucket.media.bucket
    }
  }

  depends_on = [
    aws_iam_role_policy.media_cleanup_lambda_runtime,
    aws_cloudwatch_log_group.media_cleanup_lambda,
  ]
}

resource "aws_cloudwatch_event_rule" "media_cleanup" {
  name                = "${local.name_prefix}-media-cleanup"
  description         = "Retry expired and pending church media cleanup operations."
  schedule_expression = "rate(5 minutes)"
  state               = "ENABLED"
  tags                = local.common_tags
}

resource "aws_cloudwatch_event_target" "media_cleanup" {
  rule      = aws_cloudwatch_event_rule.media_cleanup.name
  target_id = "media-cleanup-lambda"
  arn       = aws_lambda_function.media_cleanup.arn
}

resource "aws_lambda_permission" "allow_media_cleanup_schedule" {
  statement_id  = "AllowScheduledMediaCleanup"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.media_cleanup.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.media_cleanup.arn
}

resource "aws_cloudwatch_log_metric_filter" "media_cleanup_unresolved" {
  name           = "${local.name_prefix}-media-cleanup-unresolved"
  log_group_name = aws_cloudwatch_log_group.media_cleanup_lambda.name
  pattern        = "{ $.event = \"media_cleanup_deferred\" || $.event = \"media_cleanup_blocked\" }"

  metric_transformation {
    name      = "UnresolvedMediaCleanup"
    namespace = "Kerkrader/MediaCleanup"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "media_cleanup_unresolved" {
  alarm_name          = "${local.name_prefix}-media-cleanup-unresolved"
  alarm_description   = "Church media cleanup operations are failing or retain referenced media."
  namespace           = aws_cloudwatch_log_metric_filter.media_cleanup_unresolved.metric_transformation[0].namespace
  metric_name         = aws_cloudwatch_log_metric_filter.media_cleanup_unresolved.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  tags                = local.common_tags
}
