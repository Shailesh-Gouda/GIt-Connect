# Git-Connect (Flask)

See [FEATURES.md](FEATURES.md) for the developer guide to projects, collaboration access, GitHub commits, VS Code live sync, and AI providers.

## Run locally

```powershell
py -m pip install -r requirements.txt
py app.py
```

Open `http://127.0.0.1:5000`.

## Deploy on Render

This repo includes `render.yaml`, so you can deploy as a Render Blueprint.

### Start command

Render runs:

```bash
gunicorn wsgi:app --bind 0.0.0.0:$PORT --workers 2 --threads 4 --timeout 120
```

### Required environment variables

- `FLASK_SECRET_KEY` (Render generates this if you use the Blueprint)
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_REDIRECT_URI` must be your Render URL + `/callback` (example: `https://YOUR-SERVICE.onrender.com/callback`)
- Optional: `PUBLIC_BASE_URL` set to your canonical site URL (example: `https://YOUR-SERVICE.onrender.com` or your custom domain) to avoid OAuth state failures caused by mixing domains (`onrender.com` vs custom domain, `www` vs non-`www`, `http` vs `https`).
- Optional: `OPENAI_API_KEY` enables the AI chat assistant. You can set `OPENAI_CHAT_MODEL` (defaults to `gpt-4o-mini`) or `OPENAI_BASE_URL` for an OpenAI-compatible endpoint.
- Optional: `ANTHROPIC_API_KEY` enables Claude in the AI chat. You can set `ANTHROPIC_CHAT_MODEL` to choose its model.

Signed-in users can also add their own ChatGPT API or Claude API key in AI settings. Keys are held in that browser tab's memory and sent through this server for provider requests; they are not stored in the application database. Provider API billing is separate from a ChatGPT or Claude subscription.

### Note about SQLite

This app uses `portpolio.db` (SQLite). On Render, the filesystem is ephemeral unless you attach a persistent disk.
Use the included `render.yaml` Blueprint or set:

- `DATA_DIR=/var/data`
- `DATABASE_PATH=/var/data/portpolio.db`
- `UPLOAD_FOLDER=/var/data/uploads`
- `UPLOAD_URL_PATH=/uploads`

If the database is reset, public category projects can be restored from the GitHub repo folders under `projects/` when you open that category page again.
