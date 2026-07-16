# =============================================================================
# SRE Copilot — SigNoz Hackathon
# =============================================================================

.DEFAULT_GOAL := help

.PHONY: help up down logs build restart test-traffic clean signoz-url

help: ## Show this help message
	@echo ""
	@echo "  SRE Copilot — Agents of SigNoz"
	@echo ""
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'
	@echo ""

up: ## Boot the full stack (SigNoz + SRE Copilot backend)
	@echo "🚀 Starting SRE Copilot + SigNoz stack..."
	docker compose up --build -d
	@echo ""
	@echo "✅ Stack is live!"
	@echo "   SigNoz UI  → http://localhost:3301"
	@echo "   SRE Copilot API → http://localhost:3005"
	@echo ""
	@echo "⏳ SigNoz takes ~60s to fully initialize. Run 'make logs' to watch."

down: ## Tear down all containers
	@echo "🛑 Stopping all containers..."
	docker compose down

build: ## Rebuild the backend image only
	docker compose build sre-copilot

logs: ## Tail logs from all services
	docker compose logs -f --tail=50

logs-app: ## Tail logs from the SRE Copilot backend only
	docker compose logs -f --tail=100 sre-copilot

restart: ## Restart only the SRE Copilot backend
	docker compose restart sre-copilot

test-traffic: ## Generate 200 mixed test requests to populate SigNoz dashboards
	@echo "🔥 Generating test traffic..."
	node scripts/load-test.js

health: ## Check health of the SRE Copilot backend
	@curl -s http://localhost:3005/health | node -e "process.stdin.resume(); let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>console.log(JSON.stringify(JSON.parse(d),null,2)))"

clean: ## Remove all containers, volumes, and images
	@echo "🧹 Cleaning up everything..."
	docker compose down -v --rmi local
	@echo "Done."

signoz-url: ## Print SigNoz dashboard URL
	@echo "SigNoz UI → http://localhost:3301"
