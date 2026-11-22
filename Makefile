.DEFAULT_GOAL := help

.PHONY: help up up-obs stop down nuke build logs ps dev test migrate

help: ## Show available commands
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

up: ## Start local DB, Redis, and companion services (no Datadog)
	docker compose up -d

up-obs: ## Start all services including datadog-agent (reads observability.env)
	docker compose --env-file observability.env --profile observability up -d

stop: ## Stop containers without removing them
	docker compose --profile observability stop

down: ## Remove containers (keeps Postgres data)
	docker compose --profile observability down

nuke: ## Remove containers AND wipe Postgres volume (fresh DB)
	docker compose --profile observability down -v

build: ## Rebuild companion service images and start containers
	docker compose up -d --build

logs: ## Follow container logs
	docker compose logs -f

ps: ## Show running container status
	docker compose ps

dev: ## Start the main Express API in watch mode
	npm run dev

test: ## Run the Vitest test suite
	npm run test

migrate: ## Run Prisma migrations and regenerate Prisma Client
	npm run migrate && npm run gen
