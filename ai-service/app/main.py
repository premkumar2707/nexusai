"""
EXAMNEXUS AI — Specialized Python FastAPI AI & Document Processing Microservice
Handles PDF text extraction, optional OCR fallback, semantic chunking,
evidence-gated knowledge-gap classification, and local Ollama / Gemini question synthesis.
"""

from __future__ import annotations

import io
import os
import re
from typing import Any, Literal

from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

app = FastAPI(
    title="ExamNexus AI Document & Intelligence Service",
    version="2.0.0",
    description="Specialized PDF extraction, chunking, knowledge-gap analysis, and optional local Ollama LLM gateway.",
)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


class TopicStat(BaseModel):
    topic: str = Field(..., min_length=1, max_length=120)
    earned: float = Field(..., ge=0)
    possible: float = Field(..., gt=0)
    question_exposure: int = Field(..., ge=0)
    attempts: int = Field(default=1, ge=1)


class KnowledgeGapRequest(BaseModel):
    topics: list[TopicStat]


class KnowledgeGapDiagnostic(BaseModel):
    topic: str
    accuracy: float
    level: Literal[
        "Strong",
        "Developing",
        "Needs Revision",
        "Critical Gap",
        "Insufficient Evidence",
    ]
    reasoning: str
    recommended_action: str


class Chunk(BaseModel):
    page: str
    excerpt: str


class ExtractionResponse(BaseModel):
    file_name: str
    page_count: int
    character_count: int
    ocr_required: bool
    extracted_text: str
    chunks: list[Chunk]


def build_chunks(text: str, page_count: int) -> list[Chunk]:
    clean = re.sub(r"\s+", " ", text).strip()
    if not clean:
        return []
    chunk_size = max(500, len(clean) // max(1, min(25, page_count)))
    chunks: list[Chunk] = []
    for idx in range(0, len(clean), chunk_size):
        if len(chunks) >= 25:
            break
        chunks.append(
            Chunk(
                page=f"Page / Section {len(chunks) + 1}",
                excerpt=clean[idx : idx + 600],
            )
        )
    return chunks


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "examnexus-ai-python",
        "ollama_url": os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"),
    }


@app.post("/api/v1/extract-pdf", response_model=ExtractionResponse)
async def extract_pdf(file: UploadFile = File(...)) -> ExtractionResponse:
    filename = file.filename or "upload.pdf"
    if not filename.lower().endswith((".pdf", ".txt", ".md")):
        raise HTTPException(
            status_code=400, detail="Only .pdf, .txt, and .md files are supported."
        )

    raw = await file.read()
    if len(raw) == 0 or len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=400, detail="File must be non-empty and under 10 MB."
        )

    if filename.lower().endswith((".txt", ".md")):
        text = raw.decode("utf-8", errors="ignore").strip()[:15000]
        pages = max(1, len(text) // 1800)
        return ExtractionResponse(
            file_name=filename,
            page_count=pages,
            character_count=len(text),
            ocr_required=False,
            extracted_text=text,
            chunks=build_chunks(text, pages),
        )

    if not raw.startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="Invalid PDF file header.")

    extracted_pages: list[str] = []
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(io.BytesIO(raw))
        for page in reader.pages:
            extracted_pages.append((page.extract_text() or "").strip())
    except ImportError:
        # Pure-Python fallback when pypdf is not installed in minimal environments
        latin = raw.decode("latin-1", errors="ignore")
        ascii_runs = re.findall(r"[A-Za-z0-9,.;:()\-/'\" ]{25,}", latin)
        extracted_pages.append(" ".join(ascii_runs[:120]))

    full_text = "\n\n".join(p for p in extracted_pages if p).strip()[:15000]
    page_count = max(1, len(extracted_pages))
    ocr_required = len(full_text) < 30

    return ExtractionResponse(
        file_name=filename,
        page_count=page_count,
        character_count=len(full_text),
        ocr_required=ocr_required,
        extracted_text=full_text,
        chunks=build_chunks(full_text, page_count),
    )


@app.post("/api/v1/knowledge-gaps", response_model=list[KnowledgeGapDiagnostic])
def analyze_knowledge_gaps(payload: KnowledgeGapRequest) -> list[KnowledgeGapDiagnostic]:
    diagnostics: list[KnowledgeGapDiagnostic] = []
    for item in payload.topics:
        accuracy = round((item.earned / item.possible) * 100, 1)
        if item.question_exposure < 2:
            level = "Insufficient Evidence"
            reasoning = (
                f"Only {item.question_exposure} evaluated item on '{item.topic}' "
                f"({accuracy}% accuracy). Minimum exposure threshold is 2 questions."
            )
            action = f"Complete a brief diagnostic practice drill on {item.topic}."
        elif accuracy >= 80:
            level = "Strong"
            reasoning = f"Sustained {accuracy}% accuracy across {item.question_exposure} items."
            action = f"Advance to higher-order evaluation tasks in {item.topic}."
        elif accuracy >= 65:
            level = "Developing"
            reasoning = f"Moderate {accuracy}% accuracy across {item.question_exposure} items."
            action = f"Review missed explanations and practice medium application items in {item.topic}."
        elif accuracy >= 45:
            level = "Needs Revision"
            reasoning = f"Below-target {accuracy}% mastery across {item.question_exposure} items."
            action = f"Revisit core concepts and run a targeted 5-question drill on {item.topic}."
        else:
            level = "Critical Gap"
            reasoning = f"Low {accuracy}% mastery across {item.question_exposure} items signals a foundational gap."
            action = f"Prioritize foundational lecture review and retake diagnostic practice on {item.topic}."

        diagnostics.append(
            KnowledgeGapDiagnostic(
                topic=item.topic,
                accuracy=accuracy,
                level=level,
                reasoning=reasoning,
                recommended_action=action,
            )
        )

    diagnostics.sort(key=lambda d: d.accuracy)
    return diagnostics
