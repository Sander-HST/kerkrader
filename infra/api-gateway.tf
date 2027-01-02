resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/apigateway/${local.name_prefix}"
  retention_in_days = var.log_retention_days
}

resource "aws_apigatewayv2_api" "http" {
  name          = "${local.name_prefix}-http"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.nitro.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 29000

  depends_on = [aws_lambda_resource_policy.api]
}

resource "aws_apigatewayv2_route" "root" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "ANY /"
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_route" "proxy" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "ANY /{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api.arn
    format = jsonencode({
      requestId      = "$context.requestId"
      ip             = "$context.identity.sourceIp"
      requestTime    = "$context.requestTime"
      httpMethod     = "$context.httpMethod"
      routeKey       = "$context.routeKey"
      status         = "$context.status"
      protocol       = "$context.protocol"
      responseLength = "$context.responseLength"
    })
  }

  route_settings {
    route_key              = aws_apigatewayv2_route.root.route_key
    throttling_burst_limit = var.api_throttling_burst_limit
    throttling_rate_limit  = var.api_throttling_rate_limit
  }

  route_settings {
    route_key              = aws_apigatewayv2_route.proxy.route_key
    throttling_burst_limit = var.api_throttling_burst_limit
    throttling_rate_limit  = var.api_throttling_rate_limit
  }
}

data "aws_iam_policy_document" "nitro_invocation" {
  statement {
    sid    = "AllowApprovedHttpApi"
    effect = "Allow"

    principals {
      type        = "Service"
      identifiers = ["apigateway.amazonaws.com"]
    }

    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.nitro.arn]

    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["${aws_apigatewayv2_api.http.execution_arn}/$default/*/api/*"]
    }
  }

  statement {
    sid    = "DenyNonHttpApiInvocationPrincipals"
    effect = "Deny"

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    actions   = ["lambda:InvokeFunction", "lambda:InvokeAsync"]
    resources = [aws_lambda_function.nitro.arn, "${aws_lambda_function.nitro.arn}:*"]

    condition {
      test     = "StringNotEquals"
      variable = "aws:PrincipalServiceName"
      values   = ["apigateway.amazonaws.com"]
    }
  }

  statement {
    sid    = "DenyUnapprovedHttpApiSources"
    effect = "Deny"

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.nitro.arn, "${aws_lambda_function.nitro.arn}:*"]

    condition {
      test     = "ArnNotLike"
      variable = "aws:SourceArn"
      values   = ["${aws_apigatewayv2_api.http.execution_arn}/$default/*/api/*"]
    }
  }
}

resource "aws_lambda_resource_policy" "api" {
  resource_arn = aws_lambda_function.nitro.arn
  policy       = data.aws_iam_policy_document.nitro_invocation.json

  lifecycle {
    prevent_destroy = true
  }
}
