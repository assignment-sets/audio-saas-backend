variable "aws_region" {
  description = "AWS region for all AudioSaaS production resources"
  type        = string
  default     = "ap-south-1"
}

variable "project_name" {
  description = "Prefix used for resource names"
  type        = string
  default     = "audiosass"
}

variable "bucket_name" {
  description = "Globally unique name for the new production S3 media bucket"
  type        = string
  default     = "audiosass-media-prod-788125169240"
}

variable "frontend_origins" {
  description = "Allowed CORS origins for direct browser uploads (presigned PUT) and HLS playback"
  type        = list(string)
  default = [
    "http://localhost:5173",
    "http://localhost:5000",
  ]
}

variable "webhook_url" {
  description = "Main API webhook URL that the transcoder Lambda calls on completion/failure"
  type        = string
  default     = "https://REPLACE_WITH_VERCEL_BACKEND_URL/api/v1/track/webhook/transcode"
}

variable "webhook_secret" {
  description = "Shared secret sent in the x-webhook-secret header (matches AUD_WEBHOOK_SECRET in backend)"
  type        = string
  sensitive   = true
  default     = "REPLACE_ME_IN_TFVARS"
}

variable "image_tag" {
  description = "ECR image tag for the transcoder Lambda container"
  type        = string
  default     = "latest"
}
