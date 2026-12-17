@echo off
cd /d "%~dp0"
if not exist "frontend\dist\index.html" (
  echo Building the web app (first run only)...
  pushd frontend
  call npm install
  call npm run build
  popd
)
start "" http://127.0.0.1:8000
python -m uvicorn server.main:app --host 127.0.0.1 --port 8000
