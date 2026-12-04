import asyncio
import base64
import json
import os
import platform
import sys
from pathlib import Path
from typing import Literal

import certifi


# Set the trust bundle before importing perchance/aiohttp, which may initialize
# its SSL context while modules are loading.
SYSTEM_CA_BUNDLE = Path("/etc/ssl/cert.pem")
if SYSTEM_CA_BUNDLE.exists():
    os.environ["SSL_CERT_FILE"] = str(SYSTEM_CA_BUNDLE)
else:
    os.environ.setdefault("SSL_CERT_FILE", certifi.where())


from fastapi import FastAPI, HTTPException
from playwright.async_api import BrowserType
from pydantic import BaseModel, Field
from perchance import ImageGenerator, TextGenerator


# The image client's downloader uses Playwright. On macOS 13 the bundled
# Playwright Chromium may be unavailable, so route that launch to system Chrome.
_original_browser_launch = BrowserType.launch


async def _launch_with_system_chrome_on_macos(self, *args, **kwargs):
    if platform.system() == "Darwin" and Path("/Applications/Google Chrome.app").exists() and self.name == "chromium":
        kwargs.setdefault("channel", "chrome")
    return await _original_browser_launch(self, *args, **kwargs)


BrowserType.launch = _launch_with_system_chrome_on_macos


SERVICE_DOMAINS = {
    "text": "text-generation.perchance.org",
    "image": "image-generation.perchance.org",
}


def _saved_perchance_credentials(generator, embed_domain: str, thread: int = 0):
    """Load a human-verified Perchance session from Playwright storage state.

    Generation requests do not launch or close browser windows. The user starts
    a persistent, visible verification browser separately via /v1/verification/start.
    """
    state_path = generator.user_data_dir / "storage_state.json"
    if not state_path.exists():
        raise RuntimeError(
            "Perchance is not connected yet. Use the Connect Perchance control to open "
            "the verification browser, complete any human check, then check the connection."
        )

    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError("The saved Perchance browser session could not be read. Reconnect Perchance.") from exc

    origin_url = f"https://{embed_domain}"
    values = {}
    for origin in state.get("origins", []):
        if origin.get("origin") == origin_url:
            values = {
                item.get("name", ""): item.get("value", "")
                for item in origin.get("localStorage", [])
            }
            break

    browser_id = values.get("generation-v2-browser")
    key_suffix = f":userKey-{thread}"
    user_key = next(
        (value for name, value in values.items() if name.endswith(key_suffix) and value),
        values.get(f"userKey-{thread}"),
    )
    if not browser_id or not user_key:
        raise RuntimeError(
            f"Perchance verification for {embed_domain} is incomplete. Use Connect Perchance "
            "and finish the browser verification before generating."
        )

    generator._browser_id = browser_id
    generator._user_keys[embed_domain] = user_key
    return browser_id, user_key


class InteractiveTextGenerator(TextGenerator):
    """Generate through a saved session without opening transient browser windows."""

    async def ensure_verified(self, embed_domain: str, thread: int = 0, timeout: float = 120.0):
        return _saved_perchance_credentials(self, embed_domain, thread)


class InteractiveImageGenerator(ImageGenerator):
    """Generate through a saved session without opening transient browser windows."""

    async def ensure_verified(self, embed_domain: str, thread: int = 0, timeout: float = 120.0):
        return _saved_perchance_credentials(self, embed_domain, thread)


app = FastAPI(title="PerchReedsy Perchance Worker")
generation_lock = asyncio.Lock()
text_generation_lock = asyncio.Lock()
verification_processes: dict[str, asyncio.subprocess.Process] = {}


class VerificationRequest(BaseModel):
    service: Literal["text", "image"]


def _service_has_saved_session(service: str) -> bool:
    domain = SERVICE_DOMAINS[service]
    state_path = Path.home() / ".perchance_profile" / "storage_state.json"
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    for origin in state.get("origins", []):
        if origin.get("origin") != f"https://{domain}":
            continue
        for item in origin.get("localStorage", []):
            name = item.get("name", "")
            if name.endswith(":userKey-0") and item.get("value"):
                return True
            if name == "userKey-0" and item.get("value"):
                return True
    return False


class TextRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=14000)


class ImageRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=7000)
    model: str | None = None
    size: str = "1024x1024"
    response_format: Literal["b64_json", "url"] = "b64_json"
    extra_body: dict = Field(default_factory=dict)


@app.get("/health")
async def health():
    return {"ok": True, "provider": "Perchance", "worker": "local"}


@app.post("/v1/verification/start")
async def start_verification(request: VerificationRequest):
    service = request.service
    domain = SERVICE_DOMAINS[service]
    if _service_has_saved_session(service):
        return {"status": "verified", "service": service}

    current = verification_processes.get(service)
    if current is not None and current.returncode is None:
        return {"status": "already_running", "service": service}

    script = Path(__file__).with_name("manual_verify.py")
    if not script.exists():
        raise HTTPException(status_code=500, detail="The Perchance verification helper is missing.")
    try:
        process = await asyncio.create_subprocess_exec(
            sys.executable,
            str(script),
            domain,
            cwd=str(script.parent),
        )
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not open the Perchance verification browser: {exc}") from exc

    verification_processes[service] = process
    return {"status": "started", "service": service, "message": "A visible Chrome verification window has been opened."}


@app.get("/v1/verification/status")
async def verification_status(service: Literal["text", "image"] = "text"):
    process = verification_processes.get(service)
    running = process is not None and process.returncode is None
    return {
        "service": service,
        "verified": _service_has_saved_session(service),
        "process_running": running,
    }


@app.post("/v1/text/generations")
async def generate_text(request: TextRequest):
    if text_generation_lock.locked():
        raise HTTPException(status_code=409, detail="A text generation is already running.")

    async with text_generation_lock:
        generator = InteractiveTextGenerator(headless=True)
        try:
            generated = await generator.text(request.prompt, timeout=150.0)

            if not generated or not generated.strip():
                raise HTTPException(status_code=502, detail="Perchance returned an empty text response.")
            return {"text": generated.strip(), "provider": "Perchance", "unofficial": True}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Perchance text generation failed: {exc}") from exc
        finally:
            await generator.close()


@app.post("/v1/images/generations")
async def generate_image(request: ImageRequest):
    if generation_lock.locked():
        raise HTTPException(status_code=409, detail="An image generation is already running.")

    async with generation_lock:
        style = request.extra_body.get("style", "digital_painting")
        ratio = request.extra_body.get("ratio")
        if not ratio:
            if request.size in ("1024x1536", "512x768"):
                ratio = "9:16"
            elif request.size in ("1536x1024", "768x512"):
                ratio = "16:9"
            else:
                ratio = "1:1"

        generator = InteractiveImageGenerator(headless=True)
        try:
            result = await generator.image(
                request.prompt,
                style=style,
                ratio=ratio,
                guidance_scale=7.0,
            )
            binary = await result.download()
            raw = binary.getvalue() if hasattr(binary, "getvalue") else binary.read()

            if raw.startswith(b"\xff\xd8\xff"):
                mime_type = "image/jpeg"
            elif raw.startswith(b"\x89PNG\r\n\x1a\n"):
                mime_type = "image/png"
            elif raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
                mime_type = "image/webp"
            else:
                mime_type = "application/octet-stream"

            encoded = base64.b64encode(raw).decode("ascii")
            return {
                "created": 0,
                "data": [{
                    "b64_json": encoded,
                    "mime_type": mime_type,
                    "revised_prompt": request.prompt,
                }],
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Perchance image generation failed: {exc}") from exc
        finally:
            await generator.close()
