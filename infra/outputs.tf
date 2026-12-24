output "s3_bucket_name" {
  description = "S3 bucket name (set as APP_S3_BUCKET_NAME in Vercel)"
  value       = aws_s3_bucket.media.bucket
}

output "transcode_queue_url" {
  description = "SQS queue URL (set as APP_SQS_TRANSCODE_QUEUE_URL in Vercel)"
  value       = aws_sqs_queue.transcode.url
}

output "transcode_dlq_url" {
  description = "SQS Dead Letter Queue URL for inspecting permanently failed transcode jobs"
  value       = aws_sqs_queue.transcode_dlq.url
}

output "ecr_repository_url" {
  description = "ECR repository URL for pushing the transcoder FFmpeg Lambda image"
  value       = aws_ecr_repository.transcoder.repository_url
}

output "transcoder_lambda_name" {
  description = "Name of the FFmpeg transcoder Lambda function"
  value       = aws_lambda_function.transcoder.function_name
}

output "vercel_aws_access_key_id" {
  description = "IAM access key ID for Vercel backend (set as APP_AWS_ACCESS_KEY_ID in Vercel)"
  value       = aws_iam_access_key.vercel_backend.id
}

output "vercel_aws_secret_access_key" {
  description = "IAM secret access key for Vercel backend (set as APP_AWS_SECRET_ACCESS_KEY in Vercel)"
  value       = aws_iam_access_key.vercel_backend.secret
  sensitive   = true
}
