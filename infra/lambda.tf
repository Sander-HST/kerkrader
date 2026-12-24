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
  timeout                        = var.lambda_timeout_seconds
  reserved_concurrent_executions = var.lambda_reserved_concurrency

  environment {
    variables = {
      NUXT_AWS_REGION              = var.aws_region
      NUXT_DYNAMODB_CHURCHES_TABLE = aws_dynamodb_table.churches.name
    }
  }

  depends_on = [
    aws_iam_role_policy.lambda_runtime,
    aws_cloudwatch_log_group.lambda,
  ]
}
