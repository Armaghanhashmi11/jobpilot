#!/bin/bash
set -e

echo "🚀 Setting up JobPilot..."

# Copy env files
[ -f frontend/.env ] || cp frontend/.env.example frontend/.env
[ -f backend/.env  ] || cp backend/.env.example  backend/.env
[ -f ai-service/.env ] || cp ai-service/.env.example ai-service/.env

# Start infrastructure
echo "⬆️  Starting PostgreSQL & Redis..."
docker-compose up -d postgres redis

# Wait for postgres
echo "⏳ Waiting for PostgreSQL..."
until docker-compose exec postgres pg_isready -U jobpilot > /dev/null 2>&1; do
  sleep 1
done
echo "✅ PostgreSQL ready"

# Install dependencies
echo "📦 Installing dependencies..."
npm install

# Setup backend DB
echo "🗄️  Running Prisma migrations..."
cd backend
npx prisma generate
npx prisma migrate dev --name init
npx tsx prisma/seed.ts
cd ..

# Pull Ollama model
echo "🤖 Pulling Mistral model (this may take a few minutes)..."
docker-compose up -d ollama
sleep 5
docker-compose exec ollama ollama pull mistral || echo "⚠️  Could not pull Mistral — start Ollama manually"

echo ""
echo "✅ Setup complete!"
echo ""
echo "Start the full stack with:"
echo "  npm run dev         # Frontend + Backend"
echo "  cd ai-service && uvicorn main:app --reload  # AI Service"
echo ""
echo "Demo credentials:"
echo "  Email: demo@jobpilot.io"
echo "  Password: password123"
