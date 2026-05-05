# JobPilot — AI Job Automation Platform

> Apply to 1000+ jobs while you sleep. No API key required.

## Stack

| Layer | Tech |
|---|---|
| Frontend | Next.js 14, TypeScript, Tailwind CSS, Framer Motion |
| Backend | Node.js, Express 5, TypeScript, Prisma ORM |
| Database | PostgreSQL + Redis |
| Queue | BullMQ |
| AI | Ollama + Mistral 7B (self-hosted, CPU-compatible) |
| Automation | Playwright |
| Auth | NextAuth.js v5 + Google OAuth |

## Quick Start

### Prerequisites

- Node.js 20+
- Docker & Docker Compose
- Python 3.11+ (for AI service)
- [Ollama](https://ollama.ai) installed locally

### 1. Clone & Setup

```bash
git clone <repo-url>
cd jobpilot
chmod +x scripts/setup.sh
./scripts/setup.sh
```

### 2. Start Development

**Terminal 1 — Infrastructure**
```bash
docker-compose up -d postgres redis ollama
```

**Terminal 2 — Frontend + Backend**
```bash
npm run dev
```

**Terminal 3 — AI Service**
```bash
cd ai-service
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 3. Pull Ollama Model

```bash
ollama pull mistral          # Main model (~4GB)
ollama pull phi3:mini        # Fast model for simple tasks (~2GB)
```

## URLs

| Service | URL |
|---|---|
| Frontend | http://localhost:3000 |
| Backend API | http://localhost:3001/api |
| AI Service | http://localhost:8000 |
| Ollama | http://localhost:11434 |
| API Docs | http://localhost:8000/docs |

## Demo Account

- Email: `demo@jobpilot.io`
- Password: `password123`

## Project Structure

```
jobpilot/
├── frontend/          # Next.js 14 app
│   ├── src/
│   │   ├── app/       # App Router pages
│   │   ├── components/
│   │   ├── hooks/     # SWR data hooks
│   │   ├── lib/       # auth, api-client, utils
│   │   └── types/     # TypeScript interfaces
├── backend/           # Express.js API
│   ├── src/
│   │   ├── routes/    # REST endpoints
│   │   ├── middleware/ # auth, upload, errors
│   │   ├── services/  # SSE broadcaster
│   │   ├── queues/    # BullMQ workers
│   │   └── utils/     # prisma, redis, logger, jwt
│   └── prisma/        # Schema + seed
├── ai-service/        # FastAPI + Ollama
│   └── main.py
├── nginx/             # Reverse proxy config
├── scripts/           # Setup scripts
└── docker-compose.yml
```

## Environment Variables

Copy `.env.example` files and fill in your values:

```bash
cp frontend/.env.example frontend/.env
cp backend/.env.example  backend/.env
cp ai-service/.env.example ai-service/.env
```

## Production Deployment (Ubuntu 22.04)

```bash
# 1. Install Docker
curl -fsSL https://get.docker.com | sh

# 2. Clone repo
git clone <repo-url> /opt/jobpilot && cd /opt/jobpilot

# 3. Configure env files with production values

# 4. Start all services
docker-compose -f docker-compose.yml -f docker-compose.prod.yml up -d

# 5. Run migrations
docker-compose exec backend npx prisma migrate deploy
docker-compose exec backend npm run db:seed
```

## Ollama Performance Tips

- **CPU only**: Mistral 7B works on CPU but is slower (~30-60s per request). Use `phi3:mini` for speed.
- **GPU**: If you have an Nvidia GPU, install the Nvidia container toolkit for 5-10x speedup.
- **RAM**: Mistral 7B needs ~6GB RAM. phi3:mini needs ~3GB.

## 22-Prompt Build Guide

This project was built following the 22-prompt guide in `requirement.md`. Each prompt section maps to a part of the codebase:

- Prompts 1-3: Project scaffold, DB schema, Auth system
- Prompts 4-8: Frontend pages (landing, onboarding, dashboard, etc.)
- Prompts 9-14: Backend (Express, scraper, AI service, queues, bot, SSE)
- Prompts 15-18: Integration, settings, resumes, deployment
- Prompts 19-22: Model training (run after data collection)
