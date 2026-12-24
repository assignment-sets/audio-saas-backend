resource "aws_sqs_queue" "transcode_dlq" {
  name                      = "${var.project_name}-transcode-dlq"
  message_retention_seconds = 1209600 # 14 days

  tags = {
    Project = var.project_name
    Managed = "terraform"
  }
}

resource "aws_sqs_queue" "transcode" {
  name = "${var.project_name}-transcode-queue"

  # Must be >= Lambda timeout (900s) so in-flight jobs aren't re-delivered prematurely.
  visibility_timeout_seconds = 960
  message_retention_seconds  = 345600 # 4 days

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.transcode_dlq.arn
    maxReceiveCount     = 3
  })

  tags = {
    Project = var.project_name
    Managed = "terraform"
  }
}
