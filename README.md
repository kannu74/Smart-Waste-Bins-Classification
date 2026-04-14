# AI Powered Smart Bins

An end-to-end smart waste management system with:
- A FastAPI backend for waste prediction, auth, analytics, and chatbot endpoints
- A React + Vite frontend for throw simulation, camera capture, analytics dashboards, and chatbot UI
- Supabase for persistent storage of users, waste logs, and bin events
- MobileNetV2 `.h5` inference model for classifying waste images

## Project Components

### 1) Frontend (`frontend/`)
Implemented with React, Vite, Tailwind CSS, and Recharts.

Key pages:
- **Login / Signup**: JWT-based auth flow against backend endpoints
- **Throw Page**:
  - Selects sample waste thumbnails and sends selected items to backend `/predict`
  - Supports **Click Image** camera workflow using browser `getUserMedia`
  - Captured image is posted to `/predict` with auth token
  - Tracks in-bin count and displays latest prediction cards
- **Analytics Page**:
  - Calls `/analytics`
  - Renders KPI cards, pie charts, line charts, bar charts, and frequency heatmap
- **Chatbot Page**:
  - Calls chatbot APIs (`/chatbot/query` and/or `/chatbot/sql` depending on UI flow)

Branding:
- Global app logo loaded from `frontend/public/logo.png`
- Browser tab favicon and title configured in `frontend/index.html`

### 2) Backend (`backend/`)
Implemented with FastAPI.

Main backend file:
- `backend/main.py`

Core API flows:
- **Auth**:
  - `POST /auth/signup`
  - `POST /auth/login`
  - `GET /auth/me`
  - Uses JWT bearer tokens and password hashing (`passlib`)
- **Prediction**:
  - `POST /predict`
  - Accepts image file as multipart form-data
  - Runs MobileNet model inference (`waste_classifier_mobilenetv2_3.h5`)
  - Returns predicted class, confidence, and annotated image base64
  - Logs waste event to Supabase `waste_logs`
- **Bin events**:
  - `POST /bin/empty` logs emptied event in `bin_events`
- **Analytics**:
  - `GET /analytics`
  - Computes KPIs, distribution, trends, fill level, cycle stats, and heatmap data from Supabase logs
- **Chatbot**:
  - `POST /chatbot/query`: rule/context-based analytics QA over logs/events
  - `POST /chatbot/sql`: LLM-assisted read-only SQL planning + visualization payload

### 3) Chatbot SQL Assistant (`backend/chatbot/sql_assistant.py`)
Responsibilities:
- Generate safe SQL plans (with fallback templates)
- Enforce read-only SQL constraints (`SELECT` only, no semicolon, no write keywords)
- Build Chart.js-compatible chart payloads from query rows
- Support Ollama-based local LLM planning when configured

### 4) Database (Supabase)
Schema file:
- `backend/supabase_schema.sql`

Expected tables/views/functions used by backend:
- `app_users`
- `waste_logs`
- `bin_events`
- optional `bin_status`
- RPC function `execute_readonly_sql` for `/chatbot/sql`
- optional helper view such as `v_bin_fill` for dashboard context

## Model Files You Keep In Git
As requested, this repo is configured to keep:
- `mobilenet_training_model.ipynb`
- `.h5` model files
- frontend and backend source code

Large/generated datasets and training outputs are ignored by `.gitignore`.

## Setup Guide

## Prerequisites
- Python 3.10 or 3.11
- Node.js 18+
- npm
- Supabase project
- (Optional) Ollama installed locally for SQL chatbot generation

## 1) Clone and enter project
```bash
cd "waste management aat"
```

## 2) Backend setup
```bash
cd backend
python -m venv .venv
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
pip install --upgrade pip
pip install -r requirements.txt
```

Run backend:
```bash
python main.py
```

If `main.py` is not starting a server directly in your environment, run:
```bash
uvicorn main:app --reload --host 0.0.0.0 --port 8010
```

## 3) Frontend setup
```bash
cd ../frontend
npm install
npm run dev
```

## 4) Supabase setup
1. Open Supabase SQL editor
2. Run the SQL from `backend/supabase_schema.sql`
3. Ensure required tables/RPC are created successfully

## Environment Variables

Create `backend/.env` (or copy from `backend/.env.example`) and fill:

```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SECRET_KEY=your-supabase-service-role-or-secret-key

JWT_SECRET_KEY=replace-with-a-long-random-secret
JWT_EXPIRE_MINUTES=1440

# Optional for SQL chatbot via Ollama
OLLAMA_MODEL=qwen2.5:1.5b
```

Create `frontend/.env` (or copy from `frontend/.env.example`) and fill:

```env
VITE_API_BASE_URL=http://127.0.0.1:8010
```

## Dependency Notes (Backend)
`backend/requirements.txt` is pinned to exact versions for reproducibility, including:
- `torch==2.5.1`
- `torchvision==0.20.1`
- TensorFlow/Keras inference stack
- FastAPI + auth + Supabase + Ollama dependencies

## API Summary
- `POST /auth/signup`
- `POST /auth/login`
- `GET /auth/me`
- `POST /predict`
- `POST /bin/empty`
- `GET /analytics`
- `POST /chatbot/query`
- `POST /chatbot/sql`

## What Is Ignored in Git
Configured in root `.gitignore`:
- virtual environments (`.venv/`, `venv/`, `env/`)
- env files (`.env*` except examples)
- node modules
- most notebooks (except `mobilenet_training_model.ipynb`)
- data folders and generated runs
- YOLO weights / large generated artifacts (`*.pt`, etc.)
- local utility scripts and archives you listed

## Recommended Commit Scope
Commit only the app and required model/notebook artifacts:
- `frontend/`
- `backend/`
- `.h5` model files
- `mobilenet_training_model.ipynb`
- root `README.md`
- root `.gitignore`

## Troubleshooting
- **Camera preview not visible**: allow browser camera permission and use localhost/https origin
- **401 Unauthorized**: login again and ensure bearer token is included in requests
- **Supabase not configured**: verify `SUPABASE_URL` and key values in `backend/.env`
- **SQL chatbot fails**: ensure Ollama is running and model exists locally
