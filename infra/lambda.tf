resource "aws_ecr_repository" "transcoder" {
  name                 = "${var.project_name}-transcoder"
  image_tag_mutability = "MUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = false
  }

  tags = {
    Project = var.project_name
    Managed = "terraform"
  }
}

# Keep only the most recent image so ECR storage stays near zero.
resource "aws_ecr_lifecycle_policy" "transcoder" {
  repository = aws_ecr_repository.transcoder.name

  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Keep only the latest image"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = 1
        }
        action = {
          type = "expire"
        }
      }
    ]
  })
}

resource "aws_iam_role" "transcoder_exec" {
  name = "${var.project_name}-transcoder-lambda-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })

  tags = {
    Project = var.project_name
    Managed = "terraform"
  }
}

resource "aws_iam_role_policy" "transcoder_exec" {
  name = "${var.project_name}-transcoder-lambda-policy"
  role = aws_iam_role.transcoder_exec.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "CloudWatchLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
        ]
        Resource = "arn:aws:logs:${var.aws_region}:*:*"
      },
      {
        Sid    = "SQSConsumer"
        Effect = "Allow"
        Action = [
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:GetQueueAttributes",
        ]
        Resource = aws_sqs_queue.transcode.arn
      },
      {
        Sid    = "S3MediaReadWrite"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
        ]
        Resource = "${aws_s3_bucket.media.arn}/*"
      }
    ]
  })
}

resource "aws_lambda_function" "transcoder" {
  function_name = "${var.project_name}-transcoder"
  role          = aws_iam_role.transcoder_exec.arn
  package_type  = "Image"
  image_uri     = "${aws_ecr_repository.transcoder.repository_url}:${var.image_tag}"

  timeout     = 900  # 15 min max
  memory_size = 1769 # ~1 full vCPU for FFmpeg

  ephemeral_storage {
    size = 2048 # 2 GB /tmp for raw audio + HLS segments
  }

  # Note: AWS_REGION is automatically injected by Lambda (reserved variable).
  environment {
    variables = {
      S3_BUCKET_NAME = aws_s3_bucket.media.bucket
      WEBHOOK_URL    = var.webhook_url
      WEBHOOK_SECRET = var.webhook_secret
    }
  }

  depends_on = [aws_iam_role_policy.transcoder_exec]

  tags = {
    Project = var.project_name
    Managed = "terraform"
  }
}

resource "aws_lambda_event_source_mapping" "sqs_to_transcoder" {
  event_source_arn = aws_sqs_queue.transcode.arn
  function_name    = aws_lambda_function.transcoder.arn
  batch_size       = 1
  enabled          = true
}
