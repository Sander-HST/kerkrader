data "aws_iam_policy_document" "lambda_assume_role" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name                 = "${local.name_prefix}-lambda"
  assume_role_policy   = data.aws_iam_policy_document.lambda_assume_role.json
  permissions_boundary = aws_iam_policy.lambda_runtime_boundary.arn
}

data "aws_iam_policy_document" "lambda_runtime" {
  statement {
    sid       = "WriteFunctionLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${local.lambda_log_group_arn}:*"]
  }

  statement {
    sid       = "AccessChurchesTable"
    actions   = ["dynamodb:ConditionCheckItem", "dynamodb:DescribeTable", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan"]
    resources = [local.dynamodb_churches_table_arn]
  }

  statement {
    sid       = "AccessResearchIntegrationRecords"
    actions   = ["dynamodb:ConditionCheckItem", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Scan", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.research_integrations.arn]
  }

  statement {
    sid       = "AccessGameSessionsTable"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem"]
    resources = [local.dynamodb_sessions_table_arn]
  }

  statement {
    sid       = "AccessMediaCleanupRecords"
    actions   = ["dynamodb:DeleteItem", "dynamodb:PutItem"]
    resources = [aws_dynamodb_table.media_cleanups.arn]
  }

  statement {
    sid       = "WriteChurchMedia"
    actions   = ["s3:DeleteObject", "s3:PutObject"]
    resources = ["arn:aws:s3:::${local.media_bucket}/media/churches/*"]
  }

  statement {
    sid = "AccessDailyChallengesTable"
    actions = [
      "dynamodb:ConditionCheckItem",
      "dynamodb:DescribeTable",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Scan",
    ]
    resources = [local.dynamodb_challenges_table_arn]
  }

  statement {
    sid       = "AccessAdminSessionSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [data.aws_secretsmanager_secret.admin_session.arn]
  }

  statement {
    sid       = "AccessResearchPepperSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [data.aws_secretsmanager_secret.research_pepper.arn]
  }

}

resource "aws_iam_policy" "lambda_runtime_boundary" {
  name        = "${local.name_prefix}-lambda-runtime-boundary"
  description = "Maximum permissions for the Kerkrader Nitro Lambda execution role."
  policy      = data.aws_iam_policy_document.lambda_runtime.json

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_iam_role_policy" "lambda_runtime" {
  name   = "${local.name_prefix}-lambda-runtime"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.lambda_runtime.json
}

data "aws_iam_policy_document" "github_assume_role" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [var.github_oidc_subject]
    }
  }
}

resource "aws_iam_role" "github_deploy" {
  name               = "${local.name_prefix}-github-deploy"
  assume_role_policy = data.aws_iam_policy_document.github_assume_role.json
}

data "aws_iam_policy_document" "github_deploy" {
  statement {
    sid = "DiscoverAndCreateResources"
    actions = [
      "acm:RequestCertificate",
      "cloudfront:CreateCachePolicy",
      "cloudfront:CreateDistribution",
      "cloudfront:CreateFunction",
      "cloudfront:CreateOriginAccessControl",
      "cloudfront:CreateOriginRequestPolicy",
      "logs:DescribeLogGroups",
      "route53:ListHostedZones",
      "route53:ListHostedZonesByName",
      "sts:GetCallerIdentity",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "CreateApplicationBuckets"
    actions   = ["s3:CreateBucket"]
    resources = ["arn:aws:s3:::${local.site_bucket}", "arn:aws:s3:::${local.media_bucket}", "arn:aws:s3:::${local.maps_bucket}"]
  }

  statement {
    sid = "ManageHttpApi"
    actions = [
      "apigateway:DELETE",
      "apigateway:GET",
      "apigateway:PATCH",
      "apigateway:POST",
      "apigateway:PUT",
    ]
    resources = ["arn:aws:apigateway:${var.aws_region}::/apis*"]
  }

  statement {
    sid = "ManageGameTables"
    actions = [
      "dynamodb:CreateTable",
      "dynamodb:DeleteTable",
      "dynamodb:DescribeTable",
      "dynamodb:DescribeTimeToLive",
      "dynamodb:DescribeContinuousBackups",
      "dynamodb:ListTagsOfResource",
      "dynamodb:TagResource",
      "dynamodb:UntagResource",
      "dynamodb:UpdateTable",
      "dynamodb:UpdateTimeToLive",
    ]
    resources = [
      local.dynamodb_churches_table_arn,
      local.dynamodb_sessions_table_arn,
      local.dynamodb_challenges_table_arn,
      aws_dynamodb_table.research_integrations.arn,
      aws_dynamodb_table.media_cleanups.arn,
    ]
  }

  statement {
    sid = "ReadAdminSessionSecretMetadata"
    actions = [
      "secretsmanager:DescribeSecret",
      "secretsmanager:GetResourcePolicy",
    ]
    resources = [data.aws_secretsmanager_secret.admin_session.arn]
  }

  statement {
    sid       = "ReadResearchPepperSecretMetadata"
    actions   = ["secretsmanager:DescribeSecret", "secretsmanager:GetResourcePolicy"]
    resources = [data.aws_secretsmanager_secret.research_pepper.arn]
  }

  statement {
    sid       = "ManageChallengePointInTimeRecovery"
    actions   = ["dynamodb:UpdateContinuousBackups"]
    resources = [local.dynamodb_challenges_table_arn]
  }

  statement {
    sid       = "ManageResearchPointInTimeRecovery"
    actions   = ["dynamodb:UpdateContinuousBackups"]
    resources = [aws_dynamodb_table.research_integrations.arn]
  }

  statement {
    sid       = "ManageMediaCleanupPointInTimeRecovery"
    actions   = ["dynamodb:UpdateContinuousBackups"]
    resources = [aws_dynamodb_table.media_cleanups.arn]
  }

  statement {
    sid = "ManageCloudFrontResources"
    actions = [
      "cloudfront:DeleteCachePolicy",
      "cloudfront:DeleteDistribution",
      "cloudfront:DeleteFunction",
      "cloudfront:DeleteOriginAccessControl",
      "cloudfront:DeleteOriginRequestPolicy",
      "cloudfront:DescribeFunction",
      "cloudfront:GetCachePolicy",
      "cloudfront:GetDistribution",
      "cloudfront:GetFunction",
      "cloudfront:GetOriginAccessControl",
      "cloudfront:GetOriginRequestPolicy",
      "cloudfront:ListTagsForResource",
      "cloudfront:PublishFunction",
      "cloudfront:TagResource",
      "cloudfront:UntagResource",
      "cloudfront:UpdateCachePolicy",
      "cloudfront:UpdateDistribution",
      "cloudfront:UpdateFunction",
      "cloudfront:UpdateOriginAccessControl",
      "cloudfront:UpdateOriginRequestPolicy",
    ]
    resources = [
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:cache-policy/${aws_cloudfront_cache_policy.static.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:cache-policy/${aws_cloudfront_cache_policy.api_disabled.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:cache-policy/${aws_cloudfront_cache_policy.media.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:cache-policy/${aws_cloudfront_cache_policy.maps_immutable.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:cache-policy/${aws_cloudfront_cache_policy.maps_active.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/${aws_cloudfront_distribution.site.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:function/${local.name_prefix}-pretty-urls",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:origin-access-control/${aws_cloudfront_origin_access_control.site.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:origin-access-control/${aws_cloudfront_origin_access_control.media.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:origin-access-control/${aws_cloudfront_origin_access_control.maps.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:origin-request-policy/${aws_cloudfront_origin_request_policy.api.id}",
      "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:origin-request-policy/${aws_cloudfront_origin_request_policy.maps.id}",
    ]
  }

  statement {
    sid = "ManageLambda"
    actions = [
      "lambda:AddPermission",
      "lambda:CreateFunction",
      "lambda:DeleteFunction",
      "lambda:GetFunction",
      "lambda:GetFunctionCodeSigningConfig",
      "lambda:GetFunctionConcurrency",
      "lambda:GetFunctionConfiguration",
      "lambda:GetPolicy",
      "lambda:ListTags",
      "lambda:ListVersionsByFunction",
      "lambda:PutFunctionConcurrency",
      "lambda:RemovePermission",
      "lambda:TagResource",
      "lambda:UntagResource",
      "lambda:UpdateFunctionCode",
      "lambda:UpdateFunctionConfiguration",
      "lambda:DeleteFunctionConcurrency",
    ]
    resources = [
      "arn:aws:lambda:${var.aws_region}:${data.aws_caller_identity.current.account_id}:function:${local.name_prefix}-nitro",
      "arn:aws:lambda:${var.aws_region}:${data.aws_caller_identity.current.account_id}:function:${local.name_prefix}-media-cleanup",
    ]
  }

  statement {
    sid = "ManageNitroInvocationPolicy"
    actions = [
      "lambda:GetResourcePolicy",
      "lambda:PutResourcePolicy",
    ]
    resources = [aws_lambda_function.nitro.arn]
  }

  statement {
    sid = "ReadLambdaExecutionRole"
    actions = [
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
      "iam:ListRolePolicies",
      "iam:ListRoleTags",
    ]
    resources = [aws_iam_role.lambda.arn, aws_iam_role.media_cleanup_lambda.arn]
  }

  statement {
    sid       = "ReadLambdaExecutionBoundary"
    actions   = ["iam:GetPolicy", "iam:GetPolicyVersion"]
    resources = [aws_iam_policy.lambda_runtime_boundary.arn]
  }

  statement {
    sid       = "ReadMapPublisherRole"
    actions   = ["iam:GetRole", "iam:GetRolePolicy", "iam:ListAttachedRolePolicies", "iam:ListRolePolicies", "iam:ListRoleTags"]
    resources = [aws_iam_role.github_map_publisher.arn]
  }

  statement {
    sid = "ReadDeploymentRole"
    actions = [
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListAttachedRolePolicies",
      "iam:ListRolePolicies",
      "iam:ListRoleTags",
    ]
    resources = [aws_iam_role.github_deploy.arn]
  }

  statement {
    sid       = "ReadGitHubIdentityProvider"
    actions   = ["iam:GetOpenIDConnectProvider"]
    resources = [data.aws_iam_openid_connect_provider.github.arn]
  }

  statement {
    sid = "ManageLogs"
    actions = [
      "logs:CreateLogGroup",
      "logs:DeleteLogGroup",
      "logs:DeleteMetricFilter",
      "logs:DescribeMetricFilters",
      "logs:ListTagsForResource",
      "logs:PutMetricFilter",
      "logs:PutRetentionPolicy",
      "logs:TagResource",
      "logs:UntagResource",
    ]
    resources = [
      aws_cloudwatch_log_group.api.arn,
      "${aws_cloudwatch_log_group.api.arn}:*",
      aws_cloudwatch_log_group.lambda.arn,
      "${aws_cloudwatch_log_group.lambda.arn}:*",
      aws_cloudwatch_log_group.media_cleanup_lambda.arn,
      "${aws_cloudwatch_log_group.media_cleanup_lambda.arn}:*",
    ]
  }

  statement {
    sid = "ManageMediaCleanupSchedule"
    actions = [
      "events:DeleteRule",
      "events:DescribeRule",
      "events:ListTagsForResource",
      "events:ListTargetsByRule",
      "events:PutRule",
      "events:PutTargets",
      "events:RemoveTargets",
      "events:TagResource",
      "events:UntagResource",
    ]
    resources = ["arn:aws:events:${var.aws_region}:${data.aws_caller_identity.current.account_id}:rule/${local.name_prefix}-media-cleanup"]
  }

  statement {
    sid = "ManageDnsRecords"
    actions = [
      "route53:ChangeResourceRecordSets",
      "route53:GetHostedZone",
      "route53:ListResourceRecordSets",
      "route53:ListTagsForResource",
    ]
    resources = ["arn:aws:route53:::hostedzone/${data.aws_route53_zone.site.zone_id}"]
  }

  statement {
    sid       = "ReadDnsChanges"
    actions   = ["route53:GetChange"]
    resources = ["arn:aws:route53:::change/*"]
  }

  statement {
    sid = "ReadApplicationBucketConfiguration"
    actions = [
      "s3:GetAccelerateConfiguration",
      "s3:GetLifecycleConfiguration",
      "s3:GetReplicationConfiguration",
    ]
    resources = [aws_s3_bucket.site.arn, aws_s3_bucket.media.arn, aws_s3_bucket.maps.arn]
  }

  statement {
    sid = "ManageSiteBucket"
    actions = [
      "s3:DeleteBucket",
      "s3:DeleteBucketPolicy",
      "s3:DeleteObject",
      "s3:GetBucket*",
      "s3:GetEncryptionConfiguration",
      "s3:GetObject",
      "s3:ListBucket",
      "s3:PutBucket*",
      "s3:PutEncryptionConfiguration",
      "s3:PutObject",
      "s3:PutObjectTagging",
      "s3:TagResource",
      "s3:UntagResource",
    ]
    resources = [
      aws_s3_bucket.site.arn,
      "${aws_s3_bucket.site.arn}/*",
    ]
  }

  statement {
    sid = "ManageMediaBucketConfiguration"
    actions = [
      "s3:DeleteBucket",
      "s3:DeleteBucketPolicy",
      "s3:GetBucket*",
      "s3:GetEncryptionConfiguration",
      "s3:ListBucket",
      "s3:PutBucket*",
      "s3:PutEncryptionConfiguration",
      "s3:TagResource",
      "s3:UntagResource",
    ]
    resources = [aws_s3_bucket.media.arn]
  }

  statement {
    sid = "ManageMapBucketConfiguration"
    actions = [
      "s3:DeleteBucket",
      "s3:DeleteBucketCors",
      "s3:DeleteBucketEncryption",
      "s3:DeleteBucketOwnershipControls",
      "s3:DeleteBucketPolicy",
      "s3:DeleteBucketPublicAccessBlock",
      "s3:GetBucket*",
      "s3:GetEncryptionConfiguration",
      "s3:GetLifecycleConfiguration",
      "s3:ListBucket",
      "s3:PutBucket*",
      "s3:PutEncryptionConfiguration",
      "s3:PutBucketVersioning",
      "s3:TagResource",
      "s3:UntagResource",
    ]
    resources = [aws_s3_bucket.maps.arn]
  }

  statement {
    sid       = "AccessTerraformState"
    actions   = ["s3:GetBucketLocation", "s3:ListBucket"]
    resources = ["arn:aws:s3:::${var.terraform_state_bucket}"]
  }

  statement {
    sid       = "ReadAndUpdateTerraformState"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["arn:aws:s3:::${var.terraform_state_bucket}/kerkrader/production/terraform.tfstate"]
  }

  statement {
    sid       = "LockTerraformState"
    actions   = ["s3:DeleteObject", "s3:GetObject", "s3:PutObject"]
    resources = ["arn:aws:s3:::${var.terraform_state_bucket}/kerkrader/production/terraform.tfstate.tflock"]
  }

  statement {
    sid       = "TransferPrivateDeploymentBundles"
    actions   = ["s3:DeleteObject", "s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload"]
    resources = ["arn:aws:s3:::${var.terraform_state_bucket}/kerkrader/production/deployments/*"]
  }

  statement {
    sid = "ManageCertificate"
    actions = [
      "acm:AddTagsToCertificate",
      "acm:DeleteCertificate",
      "acm:DescribeCertificate",
      "acm:ListTagsForCertificate",
      "acm:RemoveTagsFromCertificate",
    ]
    resources = ["arn:aws:acm:us-east-1:${data.aws_caller_identity.current.account_id}:certificate/*"]
  }

  statement {
    sid = "ManageBudget"
    actions = [
      "budgets:ListTagsForResource",
      "budgets:ModifyBudget",
      "budgets:TagResource",
      "budgets:UntagResource",
      "budgets:ViewBudget",
    ]
    resources = ["arn:aws:budgets::${data.aws_caller_identity.current.account_id}:budget/${local.name_prefix}-monthly"]
  }

  statement {
    sid = "ManageLambdaAlarm"
    actions = [
      "cloudwatch:DeleteAlarms",
      "cloudwatch:DescribeAlarms",
      "cloudwatch:ListTagsForResource",
      "cloudwatch:PutMetricAlarm",
      "cloudwatch:TagResource",
      "cloudwatch:UntagResource",
    ]
    resources = [
      "arn:aws:cloudwatch:${var.aws_region}:${data.aws_caller_identity.current.account_id}:alarm:${local.name_prefix}-lambda-errors",
      "arn:aws:cloudwatch:${var.aws_region}:${data.aws_caller_identity.current.account_id}:alarm:${local.name_prefix}-media-cleanup-unresolved",
    ]
  }

  statement {
    sid       = "InvalidateSiteDistribution"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = [aws_cloudfront_distribution.site.arn]
  }

  statement {
    sid       = "PassLambdaExecutionRole"
    actions   = ["iam:PassRole"]
    resources = [aws_iam_role.lambda.arn, aws_iam_role.media_cleanup_lambda.arn]
  }
}

locals {
  # Keep the release statements above intact; partition by capability, not by widening scopes.
  github_deploy_policy_groups = {
    control_plane = [
      "DiscoverAndCreateResources",
      "CreateApplicationBuckets",
      "ManageHttpApi",
      "ManageLogs",
      "ManageMediaCleanupSchedule",
      "ManageNitroInvocationPolicy",
      "ManageDnsRecords",
      "ReadDnsChanges",
      "ManageCertificate",
      "ManageBudget",
      "ManageLambdaAlarm",
    ]
    data_control = [
      "ManageGameTables",
      "ReadAdminSessionSecretMetadata",
      "ReadResearchPepperSecretMetadata",
      "ManageChallengePointInTimeRecovery",
      "ManageResearchPointInTimeRecovery",
      "ManageMediaCleanupPointInTimeRecovery",
    ]
    delivery = [
      "ManageCloudFrontResources",
      "ReadApplicationBucketConfiguration",
      "ManageSiteBucket",
      "ManageMediaBucketConfiguration",
      "ManageMapBucketConfiguration",
      "InvalidateSiteDistribution",
    ]
    runtime = [
      "ManageLambda",
      "ReadLambdaExecutionRole",
      "ReadLambdaExecutionBoundary",
      "ReadMapPublisherRole",
      "ReadDeploymentRole",
      "ReadGitHubIdentityProvider",
      "AccessTerraformState",
      "ReadAndUpdateTerraformState",
      "LockTerraformState",
      "TransferPrivateDeploymentBundles",
      "PassLambdaExecutionRole",
    ]
  }
}

data "aws_iam_policy_document" "github_deploy_managed" {
  for_each = local.github_deploy_policy_groups

  source_policy_documents = [jsonencode({
    Version = "2012-10-17"
    Statement = [
      for statement in jsondecode(data.aws_iam_policy_document.github_deploy.json).Statement :
      statement if contains(each.value, statement.Sid)
    ]
  })]
}

resource "aws_iam_policy" "github_deploy" {
  for_each = local.github_deploy_policy_groups

  name   = "${local.name_prefix}-github-deploy-${each.key}"
  policy = data.aws_iam_policy_document.github_deploy_managed[each.key].json

  lifecycle {
    precondition {
      condition     = sort(flatten(values(local.github_deploy_policy_groups))) == sort([for statement in jsondecode(data.aws_iam_policy_document.github_deploy.json).Statement : statement.Sid])
      error_message = "Deployment policy groups must include every release statement exactly once."
    }
    precondition {
      condition     = length(replace(data.aws_iam_policy_document.github_deploy_managed[each.key].json, "/\\s/", "")) < 6144
      error_message = "Each deployment managed policy must remain below the IAM 6,144-character limit."
    }
  }
}

data "aws_iam_policy_document" "github_deploy_policy_read" {
  statement {
    sid     = "ReadDeploymentManagedPolicies"
    actions = ["iam:GetPolicy", "iam:GetPolicyVersion"]
    # Calculated names avoid a self-reference through this policy's own ARN.
    resources = [
      for capability in concat(keys(local.github_deploy_policy_groups), ["policy-read"]) :
      "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/${local.name_prefix}-github-deploy-${capability}"
    ]
  }
}

resource "aws_iam_policy" "github_deploy_policy_read" {
  name   = "${local.name_prefix}-github-deploy-policy-read"
  policy = data.aws_iam_policy_document.github_deploy_policy_read.json

  lifecycle {
    precondition {
      condition     = length(replace(data.aws_iam_policy_document.github_deploy_policy_read.json, "/\\s/", "")) < 6144
      error_message = "The deployment policy-read policy must remain below the IAM 6,144-character limit."
    }
  }
}

resource "aws_iam_role_policy_attachment" "github_deploy" {
  for_each = local.github_deploy_policy_groups

  role       = aws_iam_role.github_deploy.name
  policy_arn = aws_iam_policy.github_deploy[each.key].arn
}

resource "aws_iam_role_policy_attachment" "github_deploy_policy_read" {
  role       = aws_iam_role.github_deploy.name
  policy_arn = aws_iam_policy.github_deploy_policy_read.arn
}

data "aws_iam_policy_document" "github_map_publisher_assume_role" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [var.github_map_publisher_oidc_subject]
    }
  }
}

resource "aws_iam_role" "github_map_publisher" {
  name               = "${local.name_prefix}-github-map-publisher"
  assume_role_policy = data.aws_iam_policy_document.github_map_publisher_assume_role.json
}

data "aws_iam_policy_document" "github_map_publisher" {
  statement {
    sid     = "PublishVersionedMapsAndActivePointer"
    actions = ["s3:GetObject", "s3:PutObject"]
    resources = [
      "${aws_s3_bucket.maps.arn}/maps/tiles/*",
      "${aws_s3_bucket.maps.arn}/maps/manifests/*",
      "${aws_s3_bucket.maps.arn}/maps/active.json",
    ]
  }
}

resource "aws_iam_role_policy" "github_map_publisher" {
  name   = "${local.name_prefix}-github-map-publisher"
  role   = aws_iam_role.github_map_publisher.id
  policy = data.aws_iam_policy_document.github_map_publisher.json
}
