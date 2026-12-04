import base64
import io
import asyncio
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from perchance import ImageGenerator, TextGenerator

app = FastAPI(title="PerchReedsy Perchance Image Worker")
generation_lock = asyncio.Lock()
text_generation_lock = asyncio.Lock()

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

@app.post("/v1/text/generations")
async def generate_text(request: TextRequest):
    if text_generation_lock.locked():
        raise HTTPException(status_code=409, detail="A text generation is already running.")
    async with text_generation_lock:
        try:
            async with TextGenerator() as generator:
                generated = await generator.text(request.prompt, timeout=150.0)
            if not generated or not generated.strip():
                raise HTTPException(status_code=502, detail="Perchance returned an empty text response.")
            return {"text": generated.strip(), "provider": "Perchance", "unofficial": True}
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Perchance text generation failed: {exc}") from exc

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
        try:
            async with ImageGenerator() as generator:
                result = await generator.image(
                    request.prompt,
                    style=style,
                    ratio=ratio,
                    guidance_scale=7.0,
                )
                binary = await result.download()
                if hasattr(binary, "getvalue"):
                    raw = binary.getvalue()
                else:
                    raw = binary.read()
            encoded = base64.b64encode(raw).decode("ascii")
            return {
                "created": 0,
                "data": [{
                    "b64_json": encoded,
                    "revised_prompt": request.prompt,
                }],
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Perchance image generation failed: {exc}") from exc
