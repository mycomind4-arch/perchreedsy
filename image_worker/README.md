# PerchReedsy Perchance image worker

This small local service adapts the unofficial `perchance-python` browser-driven text and image clients to the local endpoints used by PerchReedsy.

## Install and run

Python 3.11+ is recommended.

```bash
cd image_worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
playwright install chromium
uvicorn app:app --host 127.0.0.1 --port 8000
```

Keep this process running while using PerchReedsy. Check it at http://127.0.0.1:8000/health.

The worker accepts `POST /v1/text/generations` for text prompts and `POST /v1/images/generations` for images. It serializes both kinds of jobs so repeated chapter requests do not flood the unofficial service.

## Important

Perchance does not provide a stable, documented public API for its classic free image generator. This worker uses an unofficial browser automation library that may break when Perchance changes its site or verification flow. Use it modestly and respect Perchance's terms and rate limits. It is not affiliated with Perchance.

Images are returned to the local PerchReedsy browser session and are not uploaded to a cloud account by this worker.
