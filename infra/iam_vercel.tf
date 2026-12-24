# Least-privilege IAM user for the Vercel backend (which runs outside AWS).
resource "aws_iam_user" "vercel_backend" {
  name = "${var.project_name}-vercel-backend"

  tags = {
    Project = var.project_name
    Managed = "terraform"
  }
}

resource "aws_iam_user_policy" "vercel_backend" {
  name = "${var.project_name}-vercel-backend-policy"
  user = aws_iam_user.vercel_backend.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "S3BucketList"
        Effect = "Allow"
        Action = [
          "s3:ListBucket",
        ]
        Resource = aws_s3_bucket.media.arn
      },
      {
        Sid    = "S3ObjectsAccess"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
        ]
        Resource = "${aws_s3_bucket.media.arn}/*"
      },
      {
        Sid    = "SQSSendTranscodeJobs"
        Effect = "Allow"
        Action = [
          "sqs:SendMessage",
        ]
        Resource = aws_sqs_queue.transcode.arn
      }
    ]
  })
}

resource "aws_iam_access_key" "vercel_backend" {
  user = aws_iam_user.vercel_backend.name
}
