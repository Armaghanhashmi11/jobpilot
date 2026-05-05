"""
JobPilot AI Service — FastAPI + Ollama (Mistral 7B)
No external API key required. Runs fully locally.
"""

from __future__ import annotations

import asyncio
import io
import json
import re
import time
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pdfplumber
import structlog
from docx import Document
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings


# ─── Settings ─────────────────────────────────────────────────────────────────


class Settings(BaseSettings):
    ollama_url: str = "http://localhost:11434"
    default_model: str = "tinyllama"  # override with MODEL env var
    fast_model: str = "tinyllama"     # override with FAST_MODEL env var
    max_retries: int = 3
    request_timeout: int = 300    # Mistral on CPU can be slow; CV parsing needs headroom

    class Config:
        env_file = ".env"


settings = Settings()
log = structlog.get_logger()

# ─── Ollama URL resolution ────────────────────────────────────────────────────
# When the AI service runs inside Docker, "localhost" resolves to the container
# itself — not the host machine where Ollama is listening. We probe a list of
# candidate addresses at startup and pin whichever one responds.

_OLLAMA_CANDIDATES = [
    settings.ollama_url,               # respects OLLAMA_URL env var first
    "http://localhost:11434",           # works when running outside Docker
    "http://host.docker.internal:11434",# Docker Desktop (Mac / Windows)
    "http://172.17.0.1:11434",          # Docker default bridge gateway (Linux)
]

# Resolved at startup; falls back to the configured value if probing fails
_active_ollama_url: str = settings.ollama_url


def get_ollama_url() -> str:
    return _active_ollama_url


async def _probe_ollama(url: str, timeout: float = 3.0) -> list[str] | None:
    """Return list of available model names if `url` responds, else None."""
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            r = await client.get(f"{url}/api/tags")
            if r.status_code == 200:
                return [m["name"] for m in r.json().get("models", [])]
    except Exception:
        pass
    return None


async def _resolve_ollama_url() -> None:
    """
    Try each candidate URL in order. Set _active_ollama_url to the first
    that responds to /api/tags. Log success or failure.
    """
    global _active_ollama_url

    seen: list[str] = []
    for url in dict.fromkeys(_OLLAMA_CANDIDATES):   # deduplicate, preserve order
        seen.append(url)
        models = await _probe_ollama(url)
        if models is not None:
            _active_ollama_url = url
            log.info(
                "ollama_connected",
                url=url,
                models=models if models else ["<none pulled yet>"],
            )
            return

    log.error(
        "ollama_unreachable",
        tried=seen,
        hint=(
            "Ollama is not responding on any candidate address. "
            "Make sure `ollama serve` is running. "
            "If this service is inside Docker, set OLLAMA_URL=http://host.docker.internal:11434"
        ),
    )


# ─── App lifecycle ────────────────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await _resolve_ollama_url()
    yield


app = FastAPI(title="JobPilot AI Service", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3001"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── Ollama helpers ───────────────────────────────────────────────────────────


async def ollama_generate(
    prompt: str,
    model: str | None = None,
    temperature: float = 0.1,
    num_ctx: int = 8192,
) -> str:
    """Call Ollama /api/generate with exponential-backoff retries."""
    model = model or settings.default_model
    base_url = get_ollama_url()
    url = f"{base_url}/api/generate"

    for attempt in range(1, settings.max_retries + 1):
        try:
            async with httpx.AsyncClient(timeout=settings.request_timeout) as client:
                r = await client.post(url, json={
                    "model": model,
                    "prompt": prompt,
                    "stream": False,
                    "options": {
                        "temperature": temperature,
                        "num_ctx": num_ctx,
                        "num_predict": 2048,
                    },
                })
                r.raise_for_status()
                return r.json().get("response", "")

        except httpx.ConnectError as exc:
            log.warning(
                "ollama_connect_error",
                attempt=attempt,
                url=url,
                error=str(exc),
                hint="Is Ollama running? Try: ollama serve",
            )
        except httpx.TimeoutException:
            log.warning(
                "ollama_timeout",
                attempt=attempt,
                url=url,
                timeout_s=settings.request_timeout,
                hint="Model may still be loading. Consider increasing REQUEST_TIMEOUT.",
            )
        except httpx.HTTPStatusError as exc:
            body = exc.response.text[:400]
            log.warning(
                "ollama_http_error",
                attempt=attempt,
                url=url,
                status_code=exc.response.status_code,
                response_body=body,
            )
        except Exception as exc:
            log.warning(
                "ollama_call_failed",
                attempt=attempt,
                url=url,
                error_type=type(exc).__name__,
                error=str(exc),
            )

        if attempt < settings.max_retries:
            wait = 2 ** attempt
            log.info("ollama_retry", attempt=attempt, next_attempt=attempt + 1, wait_s=wait)
            await asyncio.sleep(wait)

    raise HTTPException(
        status_code=503,
        detail=f"Ollama at {base_url!r} did not respond after {settings.max_retries} attempts.",
    )


# ─── Text utilities ───────────────────────────────────────────────────────────


def clean_text(text: str) -> str:
    """Collapse blank lines, strip trailing spaces, remove null bytes."""
    text = text.replace("\x00", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_text_from_file(content: bytes, filename: str) -> str:
    """Extract plain text from PDF or DOCX."""
    name = (filename or "").lower()
    if name.endswith(".pdf"):
        with pdfplumber.open(io.BytesIO(content)) as pdf:
            pages = [p.extract_text() or "" for p in pdf.pages]
        return clean_text("\n".join(pages))
    if name.endswith(".docx"):
        doc = Document(io.BytesIO(content))
        return clean_text("\n".join(p.text for p in doc.paragraphs))
    raise ValueError(f"Unsupported file type: {filename!r}. Use PDF or DOCX.")


def extract_json(text: str) -> Any:
    """
    Parse JSON from model output.
    Handles markdown code fences, leading/trailing garbage, and
    attempts a repair pass for truncated objects.
    """
    # Strip code fences
    text = re.sub(r"```(?:json)?\s*", "", text)
    text = re.sub(r"```", "", text).strip()

    # Try direct parse first
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    # Extract the outermost {...} block
    m = re.search(r"\{[\s\S]*\}", text)
    if m:
        candidate = m.group()
        try:
            return json.loads(candidate)
        except json.JSONDecodeError:
            # Attempt to close unclosed braces (truncated output)
            open_b  = candidate.count("{") - candidate.count("}")
            open_br = candidate.count("[") - candidate.count("]")
            if open_b > 0 or open_br > 0:
                repaired = candidate.rstrip(",").rstrip()
                repaired += "]" * max(open_br, 0)
                repaired += "}" * max(open_b, 0)
                try:
                    return json.loads(repaired)
                except json.JSONDecodeError:
                    pass

    raise ValueError(f"No valid JSON found in model output: {text[:200]!r}")


def detect_language(text: str) -> str:
    """
    Lightweight heuristic: if the text has enough German function words, call
    it German; otherwise English. Only used for cover-letter language choice.
    """
    german_markers = [
        "und", "der", "die", "das", "ist", "in", "für", "mit", "auf",
        "wir", "sie", "ihr", "haben", "werden", "stelle", "aufgaben",
        "kenntnisse", "erfahrung", "bewerbung", "gesucht", "standort",
    ]
    lower = text.lower()
    hits = sum(1 for w in german_markers if re.search(rf"\b{w}\b", lower))
    return "de" if hits >= 4 else "en"


# ─── Pydantic models ──────────────────────────────────────────────────────────


class ScoreRequest(BaseModel):
    cv_text: str
    job_description: str


class TailorRequest(BaseModel):
    cv_text: str
    job_description: str
    candidate_name: str = ""


class CoverLetterRequest(BaseModel):
    candidate_name: str
    target_role: str
    company: str
    job_description: str
    top_skills: list[str] = Field(default_factory=list)
    experience_years: int = 3


class FormAnswerRequest(BaseModel):
    question: str
    candidate_profile: dict = Field(default_factory=dict)
    job_description: str = ""
    tone: str = "professional"


class BatchScoreRequest(BaseModel):
    cv_text: str
    jobs: list[dict]


# ─── Endpoints ────────────────────────────────────────────────────────────────


@app.get("/health")
async def health():
    active_url = get_ollama_url()

    # ── 1. Connectivity check (/api/tags) ─────────────────────────────────
    models = await _probe_ollama(active_url, timeout=5.0)
    if models is None:
        reachable = [
            url for url in dict.fromkeys(_OLLAMA_CANDIDATES)
            if await _probe_ollama(url, timeout=2.0) is not None
        ]
        return {
            "status": "degraded",
            "ollama": "unavailable",
            "ollama_url": active_url,
            "reachable_alternatives": reachable,
            "hint": (
                "Set OLLAMA_URL to one of the reachable alternatives, "
                "or ensure Ollama is running with: ollama serve"
            ),
        }

    # ── 2. Speed check — send a trivial prompt and time it ────────────────
    speed_ms: int | None = None
    speed_error: str | None = None
    try:
        t0 = time.time()
        async with httpx.AsyncClient(timeout=30) as client:
            r = await client.post(
                f"{active_url}/api/generate",
                json={
                    "model": settings.default_model,
                    "prompt": "Reply with the single word OK and nothing else.",
                    "stream": False,
                    "options": {"num_predict": 5, "temperature": 0},
                },
            )
            r.raise_for_status()
        speed_ms = round((time.time() - t0) * 1000)
    except Exception as exc:
        speed_error = f"{type(exc).__name__}: {exc}"

    return {
        "status": "ok",
        "ollama": "connected",
        "ollama_url": active_url,
        "models": models,
        "response_time_ms": speed_ms,
        "speed_error": speed_error,
    }


@app.get("/models")
async def list_models():
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.get(f"{settings.ollama_url}/api/tags")
        return r.json()


# ── 1. Parse Resume ───────────────────────────────────────────────────────────

@app.post("/parse-resume")
async def parse_resume(file: UploadFile = File(...)):
    """
    Hybrid CV parser:
    - Regex / heuristics for structured fields (name, email, phone, location,
      education, experience, certifications, languages).
    - TinyLlama only for skills extraction (needs semantic understanding).
    """
    t0 = time.time()
    content = await file.read()

    try:
        text = extract_text_from_file(content, file.filename or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if not text.strip():
        raise HTTPException(
            status_code=422,
            detail="Could not extract text from the file. Is it a scanned image?",
        )

    # ── Regex-based extraction (fast, deterministic) ──────────────────────
    result = _parse_resume_regex(text)

    # ── Skills: regex scan (guaranteed) + TinyLlama supplement ───────────
    # Step A: extract just the skills section text for a focused prompt
    skills_section = _extract_skills_section(text) or text[:2000]

    # Step B: regex scan against a known-skills dictionary — always runs
    regex_skills = _regex_extract_skills(text)

    # Step C: TinyLlama with a minimal prompt that tiny models handle well
    skills_prompt = (
        "List every technical skill in this text as a JSON array of strings.\n"
        "Include tools, languages, frameworks, databases, platforms.\n"
        "Output ONLY the JSON array. Example: [\"Python\",\"Docker\",\"AWS\"]\n\n"
        f"Text:\n{skills_section[:1500]}\n\nJSON array:"
    )

    llm_skills: list[str] = []
    try:
        raw = await ollama_generate(skills_prompt, num_ctx=2048, temperature=0.0)
        wrapped = raw.strip()
        if wrapped.startswith("["):
            llm_skills = json.loads(wrapped)
        else:
            m = re.search(r"\[[\s\S]*?\]", wrapped)
            llm_skills = json.loads(m.group()) if m else []
        llm_skills = [s.strip() for s in llm_skills if isinstance(s, str) and s.strip()]
    except Exception as exc:
        log.warning("skills_llm_failed", error=str(exc))

    # Merge: regex results first (most reliable), then LLM additions
    seen: set[str] = {s.lower() for s in regex_skills}
    merged = list(regex_skills)
    for s in llm_skills:
        if s.lower() not in seen:
            merged.append(s)
            seen.add(s.lower())
    result["skills"] = merged

    log.info(
        "resume_parsed",
        method="hybrid",
        skills_count=len(result["skills"]),
        experience_count=len(result["experience"]),
        elapsed=round(time.time() - t0, 2),
    )
    return result


# ─── Skills helpers ───────────────────────────────────────────────────────────

# Comprehensive list of tech terms to scan for in CV text
_KNOWN_SKILLS = [
    # Languages
    "Python", "Java", "Go", "Golang", "Rust", "C++", "C#", "JavaScript",
    "TypeScript", "PHP", "Ruby", "Swift", "Kotlin", "Scala", "R", "Bash",
    "PowerShell", "Perl", "Groovy",
    # Web frameworks
    "React", "Angular", "Vue", "Next.js", "Django", "Flask", "FastAPI",
    "Spring", "Spring Boot", "Express", "Node.js", "Rails", "Laravel",
    # DevOps / cloud
    "Docker", "Kubernetes", "Terraform", "Ansible", "Puppet", "Chef",
    "Vagrant", "Helm", "Istio", "ArgoCD", "Flux",
    "AWS", "Azure", "GCP", "Google Cloud",
    "EC2", "S3", "EKS", "ECS", "Lambda", "CloudFormation",
    # CI/CD
    "Jenkins", "GitLab CI", "GitHub Actions", "CircleCI", "Travis CI",
    "Bamboo", "TeamCity", "Azure DevOps",
    # Monitoring / observability
    "Prometheus", "Grafana", "Datadog", "New Relic", "Splunk",
    "ELK", "Elasticsearch", "Logstash", "Kibana", "Jaeger", "Zipkin",
    # Databases
    "PostgreSQL", "MySQL", "MariaDB", "SQLite", "Oracle",
    "MongoDB", "Redis", "Cassandra", "DynamoDB", "Elasticsearch",
    "Neo4j", "InfluxDB", "TimescaleDB",
    # Messaging
    "Kafka", "RabbitMQ", "ActiveMQ", "NATS", "Celery",
    # OS / infra
    "Linux", "Ubuntu", "CentOS", "Debian", "RHEL", "Windows Server",
    "Nginx", "Apache", "HAProxy", "Traefik",
    # Networking / security
    "TCP/IP", "DNS", "SSL/TLS", "VPN", "Firewall", "OAuth", "JWT",
    # Version control / tools
    "Git", "GitHub", "GitLab", "Bitbucket", "Jira", "Confluence",
    # Methodologies
    "Agile", "Scrum", "Kanban", "DevOps", "CI/CD", "TDD", "BDD",
    # Data / ML
    "Pandas", "NumPy", "Spark", "Hadoop", "Airflow", "dbt",
    "TensorFlow", "PyTorch", "scikit-learn",
]

# Build a case-insensitive lookup: lowered → canonical form
_SKILL_LOOKUP: dict[str, str] = {s.lower(): s for s in _KNOWN_SKILLS}
# Also handle common abbreviations / aliases
_SKILL_ALIASES: dict[str, str] = {
    "k8s": "Kubernetes", "kube": "Kubernetes",
    "tf": "Terraform", "gke": "Kubernetes",
    "pg": "PostgreSQL", "postgres": "PostgreSQL",
    "mongo": "MongoDB", "node": "Node.js",
    "js": "JavaScript", "ts": "TypeScript",
    "gh actions": "GitHub Actions", "gitlab-ci": "GitLab CI",
}


def _regex_extract_skills(text: str) -> list[str]:
    """Scan CV text for known skill keywords. Case-insensitive, whole-word."""
    found: list[str] = []
    seen: set[str] = set()
    lower_text = text.lower()

    for lower_skill, canonical in {**_SKILL_LOOKUP, **_SKILL_ALIASES}.items():
        pattern = rf"\b{re.escape(lower_skill)}\b"
        if re.search(pattern, lower_text) and canonical not in seen:
            found.append(canonical)
            seen.add(canonical)

    return found


def _extract_skills_section(text: str) -> str | None:
    """
    Return only the text under a 'Skills' / 'Technical Skills' section header.
    This keeps the TinyLlama prompt small and focused.
    """
    m = re.search(
        r"(?:^|\n)[ \t]*(?:technical\s+)?skills?[ \t]*\n([\s\S]{20,800}?)(?=\n[ \t]*[A-Z][^\n]{0,40}\n|\Z)",
        text, re.I | re.MULTILINE,
    )
    return m.group(1).strip() if m else None


# ─── Regex CV parser ──────────────────────────────────────────────────────────

def _parse_resume_regex(text: str) -> dict:
    """
    Extract every structured field from raw CV text without any LLM call.
    Fields extracted: name, email, phone, location, summary, experience_years,
    languages, experience, education, certifications.
    skills is left empty — filled by the TinyLlama call in parse_resume().
    """
    lines = [l.rstrip() for l in text.splitlines()]
    non_empty = [l for l in lines if l.strip()]

    return {
        "name":             _extract_name(non_empty),
        "email":            _extract_email(text),
        "phone":            _extract_phone(text),
        "location":         _extract_location(text, non_empty),
        "summary":          _extract_summary(text, lines),
        "experience_years": _extract_experience_years(text),
        "skills":           [],   # populated by TinyLlama
        "languages":        _extract_languages(text),
        "experience":       _extract_experience(text, lines),
        "education":        _extract_education(text, lines),
        "certifications":   _extract_certifications(text),
        "projects":         _extract_projects(lines),
    }


# ── Field extractors ──────────────────────────────────────────────────────────

def _extract_email(text: str) -> str | None:
    m = re.search(r"[\w.+-]+@[\w-]+\.[a-zA-Z]{2,}", text)
    return m.group().lower() if m else None


def _extract_phone(text: str) -> str | None:
    # Matches international and local formats: +49 123 456, (030) 1234-5678, etc.
    m = re.search(
        r"(\+?\d{1,3}[\s\-.]?)?(\(?\d{2,4}\)?[\s\-.]?)(\d{3,4}[\s\-.]?\d{3,6})",
        text,
    )
    if m:
        raw = m.group().strip()
        # Reject matches that are clearly a year range (e.g. "2019-2022")
        if not re.fullmatch(r"\d{4}[\s\-–]\d{4}", raw):
            return raw
    return None


def _extract_name(non_empty_lines: list[str]) -> str | None:
    """
    The candidate's name is almost always in the first 1-3 non-empty lines,
    is typically 2-4 words, title-cased, and contains no digits or symbols.
    """
    name_re = re.compile(r"^[A-ZÄÖÜ][a-zA-ZäöüÄÖÜß]+(?:\s+[A-ZÄÖÜ][a-zA-ZäöüÄÖÜß]+){1,3}$")
    for line in non_empty_lines[:6]:
        candidate = line.strip()
        if name_re.match(candidate):
            return candidate
    return None


_KNOWN_CITIES = {
    # Germany
    "berlin", "hamburg", "munich", "münchen", "frankfurt", "köln", "cologne",
    "stuttgart", "düsseldorf", "leipzig", "dortmund", "bremen", "dresden",
    "hannover", "nuremberg", "nürnberg", "bonn", "mannheim", "karlsruhe",
    "augsburg", "wiesbaden", "münster", "freiburg", "kiel", "erfurt",
    "rostock", "mainz", "magdeburg", "kassel", "halle", "potsdam",
    "saarbrücken", "lübeck", "heidelberg", "darmstadt", "ulm", "jena",
    "bochum", "bielefeld", "aachen", "oberhausen", "ingolstadt", "ilmenau",
    "chemnitz", "würzburg", "regensburg", "göttingen", "wolfsburg",
    # Austria
    "vienna", "wien", "graz", "linz", "salzburg", "innsbruck",
    # Switzerland
    "zurich", "zürich", "geneva", "genf", "basel", "bern",
    # Other Europe
    "london", "amsterdam", "paris", "madrid", "barcelona",
    "warsaw", "prague", "remote",
    # Countries
    "germany", "deutschland", "austria", "österreich", "switzerland",
    "united kingdom", "uk", "usa", "netherlands",
}

# Regex that matches known tech words — these must never be treated as city names
_TECH_WORD = re.compile(
    r"\b(docker|kubernetes|python|java|golang|linux|windows|ansible|terraform|"
    r"jenkins|gitlab|github|nginx|apache|aws|azure|gcp|sql|nosql|redis|kafka|"
    r"spark|scala|typescript|javascript|react|angular|vue|nodejs|spring|django|"
    r"flask|prometheus|grafana|helm|istio|argocd|puppet|chef|vagrant|git|bash|"
    r"powershell|ruby|php|swift|kotlin|rust|c\+\+|mongodb|postgres|mysql)\b",
    re.I,
)


def _extract_location(text: str, non_empty_lines: list[str]) -> str | None:
    """
    Scan only the CV header (first 15 non-empty lines) for a known city.
    Skip any line that contains tech keywords or commas (skills lists).
    Fall back to a 'City, Country' regex only when the city is in _KNOWN_CITIES.
    Always strips label prefixes like 'Location:', 'Ort:' before returning.
    """
    def _strip_label(s: str) -> str:
        """Remove leading field labels like 'Location: ' or 'Ort: '."""
        return re.sub(r"^(?:location|ort|standort|address|adresse)\s*[:\-]\s*", "", s, flags=re.I).strip()

    # Priority 1: header lines — look for a known city
    for line in non_empty_lines[:15]:
        stripped = _strip_label(line.strip())
        # Skip long lines (job descriptions, section text)
        if len(stripped) > 60:
            continue
        # Skip lines that look like skills lists
        if stripped.count(",") >= 2:
            continue
        if _TECH_WORD.search(stripped):
            continue
        lower = stripped.lower()
        for city in _KNOWN_CITIES:
            if re.search(rf"\b{re.escape(city)}\b", lower):
                return stripped

    # Priority 2: "City, Country" pattern anchored to known cities
    for m in re.finditer(
        r"\b([A-ZÄÖÜ][a-zA-ZäöüÄÖÜß\-]{2,25}),[ \t]*([A-ZÄÖÜ][a-zA-ZäöüÄÖÜß]{2,25})\b",
        text,
    ):
        first_word = m.group(1)
        if (
            first_word.lower() in _KNOWN_CITIES
            and not _TECH_WORD.search(first_word)
            and not re.search(r"\d", m.group())
        ):
            return m.group()

    # Priority 3: bare country name anywhere in the header
    for line in non_empty_lines[:20]:
        stripped = _strip_label(line.strip())
        if _TECH_WORD.search(stripped):
            continue
        lower = stripped.lower()
        for country in ("germany", "deutschland", "austria", "switzerland", "uk", "usa"):
            if re.search(rf"\b{country}\b", lower):
                return stripped

    return None


def _extract_summary(text: str, lines: list[str]) -> str | None:
    """
    Look for a 'Summary', 'Profile', or 'About' section; return up to 3 sentences.
    Falls back to the first paragraph-like block (4+ words, 2+ sentences).
    """
    section_re = re.compile(
        r"(?:summary|profile|about me|professional summary|berufsprofil|über mich)",
        re.I,
    )
    for i, line in enumerate(lines):
        if section_re.search(line):
            # Grab the next non-empty lines until a blank line or new section
            body_lines: list[str] = []
            for subsequent in lines[i + 1:i + 10]:
                if not subsequent.strip():
                    break
                body_lines.append(subsequent.strip())
            if body_lines:
                body = " ".join(body_lines)
                # Truncate to 3 sentences
                sentences = re.split(r"(?<=[.!?])\s+", body)
                return " ".join(sentences[:3])
    return None


def _extract_experience_years(text: str) -> int:
    """
    Heuristic: find explicit 'X years of experience' patterns first;
    fall back to counting the span of all found year numbers.
    """
    # Explicit statement: "5+ years", "over 7 years experience"
    m = re.search(
        r"(\d{1,2})\+?\s*(?:years?|Jahre)\s+(?:of\s+)?(?:experience|Erfahrung)",
        text, re.I,
    )
    if m:
        return int(m.group(1))

    # Derive from all four-digit years in the text
    years = [int(y) for y in re.findall(r"\b(19[89]\d|20[0-3]\d)\b", text)]
    if len(years) >= 2:
        span = max(years) - min(years)
        return min(span, 40)   # cap at 40 to avoid garbage spans
    return 0


_LANG_NAMES = [
    "English", "German", "Deutsch", "French", "Français", "Spanish",
    "Español", "Italian", "Portuguese", "Dutch", "Polish", "Russian",
    "Arabic", "Chinese", "Mandarin", "Japanese", "Turkish",
]
_LANG_LEVEL_VALUE = r"native|mother\s+tongue|fluent|proficient|advanced|intermediate|basic|C[12]|B[12]|A[12]"
# Separator: dash / colon / space / opening paren — e.g. "English (Native)", "German - C1", "French: B2"
_LANG_LEVELS = rf"(?:\s*[-–:(]\s*)({_LANG_LEVEL_VALUE})\)?"

def _extract_languages(text: str) -> list[str]:
    found: list[str] = []
    for lang in _LANG_NAMES:
        pattern = rf"\b{re.escape(lang)}\b(?:{_LANG_LEVELS})?"
        m = re.search(pattern, text, re.I)
        if m:
            level = m.group(1)   # None when no level was found
            entry = f"{lang} ({level.capitalize()})" if level else lang
            if entry not in found:
                found.append(entry)
    return found


# Date patterns found in CV experience sections
_DATE_PATTERN = re.compile(
    r"""
    (?:
        (?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|
           Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)
        [\s.,]*\d{4}          # "March 2021"
    |
        \d{1,2}[./]\d{4}      # "03/2021" or "3.2021"
    |
        \d{4}                 # bare year "2021"
    )
    (?:
        \s*(?:[-–—]|to|bis)\s*
        (?:
            (?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|
               Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)
            [\s.,]*\d{4}
        |
            \d{1,2}[./]\d{4}
        |
            \d{4}
        |
            present|current|heute|today
        )
    )?
    """,
    re.I | re.VERBOSE,
)

_SECTION_HEADERS = re.compile(
    r"^\s*(?:work\s+)?experience|berufserfahrung|employment|career\s*$",
    re.I,
)
_STOP_HEADERS = re.compile(
    r"^\s*(?:education|ausbildung|skills|kenntnisse|certif|languages|sprachen|"
    r"projects|references|hobbies|interests|publications)\s*$",
    re.I,
)

def _extract_experience(text: str, lines: list[str]) -> list[dict]:
    """
    Supports two CV formats:

    Format A (inline):
        DevOps Engineer — Esspfa | Karachi, Japan-On site | Jun 2023 – Jun 2025

    Format B (multi-line, date first):
        10/2021 - Present
        DevOps Engineer
        Thüringer IT GmbH

    Both share the same date parsing; the role/company extraction differs.
    """
    # Find the experience section boundaries
    exp_start = 0
    exp_end = len(lines)
    for i, line in enumerate(lines):
        if _SECTION_HEADERS.match(line):
            exp_start = i + 1
        elif exp_start and _STOP_HEADERS.match(line):
            exp_end = i
            break

    section_lines = lines[exp_start:exp_end]
    section_text  = "\n".join(section_lines)

    entries: list[dict] = []

    # ── Try Format A first: inline "Role — Company | loc | dates" ────────
    inline_entries = _parse_inline_experience(section_lines)
    if inline_entries:
        return inline_entries[:10]

    # ── Format B: date-anchored blocks ────────────────────────────────────
    positions = [m.start() for m in _DATE_PATTERN.finditer(section_text)]
    if not positions:
        return []

    for idx, pos in enumerate(positions):
        chunk_end   = positions[idx + 1] if idx + 1 < len(positions) else len(section_text)
        chunk       = section_text[pos:chunk_end].strip()
        chunk_lines = [l.strip() for l in chunk.splitlines() if l.strip()]

        date_match = _DATE_PATTERN.match(chunk)
        date_str   = date_match.group() if date_match else ""
        start, end = _parse_date_range(date_str)

        candidate_lines = [
            l for l in chunk_lines[1:5]
            if l and not _DATE_PATTERN.search(l) and not l.startswith(("•", "-", "–", "*", "·"))
        ]

        role, company = _assign_role_company(candidate_lines)

        desc_start = 3 if company else 2
        desc_lines = [
            l for l in chunk_lines[desc_start:]
            if l and not _DATE_PATTERN.search(l)
        ]
        description = " ".join(desc_lines[:5]) if desc_lines else None

        if role or company:
            entries.append({
                "company":     company,
                "role":        role,
                "start":       start,
                "end":         end,
                "description": description,
            })

    return entries[:10]


# Matches: "Role — Company | DATE_RANGE"
#   • em-dash (—), en-dash (–), or spaced hyphen ( - ) separates role from company
#   • company may contain '/', spaces, and other punctuation
#   • a single '|' separates company from the date range
#   • the date range follows the '|' to end of line
_INLINE_EXP_RE = re.compile(
    r"^(.+?)\s+(?:—|–| - )\s+(.+?)\s+\|\s+(.+)$"
)


_BULLET_RE = re.compile(r"^[•\-*·]\s*")
_SECTION_START_RE = re.compile(
    r"^(experience|education|skills|certif|language|project|reference|award|"
    r"publication|interest|hobbi|volunteer)",
    re.I,
)


def _parse_inline_experience(section_lines: list[str]) -> list[dict]:
    """
    Parse the format used by Armaghan's CV:

        DevOps Engineer — Hulhub / SBT Japan | 06/2023 – 06/2025
        Karachi, Japan-On site
        • Managed Kubernetes clusters on AWS EKS
        • Automated deployments with Terraform

    Rules:
    1. Role     = everything before ' — ' (or ' – ' / ' - ')
    2. Company  = everything between the separator and ' | '
    3. Dates    = everything after ' | '
    4. Location = the first non-bullet, non-empty line after the header line
    5. Description = all subsequent lines starting with '•' or '-',
                     joined into a single string, until the next entry or
                     a section-header line.

    Returns [] when no lines match (caller falls back to date-anchor format).
    """
    # First pass: record index of every matching header line
    header_indices: list[int] = []
    for i, line in enumerate(section_lines):
        stripped = line.strip()
        if not stripped or _BULLET_RE.match(stripped):
            continue
        m = _INLINE_EXP_RE.match(stripped)
        if not m:
            continue
        role_part = m.group(1).strip()
        if _SECTION_START_RE.match(role_part):
            continue
        if not _DATE_PATTERN.search(m.group(3)):
            continue
        header_indices.append(i)

    if not header_indices:
        return []

    entries: list[dict] = []
    for nth, hi in enumerate(header_indices):
        line     = section_lines[hi].strip()
        m        = _INLINE_EXP_RE.match(line)
        role     = m.group(1).strip()
        company  = m.group(2).strip()
        date_str = m.group(3).strip()
        start, end = _parse_date_range(date_str)

        # Lines available until the next header entry (or end of section)
        next_hi   = header_indices[nth + 1] if nth + 1 < len(header_indices) else len(section_lines)
        following = section_lines[hi + 1: next_hi]

        # Location: first non-empty, non-bullet line after the header
        location_line = None
        for fl in following:
            fs = fl.strip()
            if fs and not _BULLET_RE.match(fs) and not _SECTION_START_RE.match(fs):
                location_line = fs
                break

        # Description: all bullet lines, stripped of their bullet character
        desc_parts = [
            _BULLET_RE.sub("", fl.strip()).strip()
            for fl in following
            if _BULLET_RE.match(fl.strip())
        ]
        description = " ".join(desc_parts) if desc_parts else None

        entries.append({
            "company":     company or None,
            "role":        role or None,
            "start":       start,
            "end":         end,
            "location":    location_line,
            "description": description,
        })

    return entries


def _extract_projects(lines: list[str]) -> list[dict]:
    """
    Find a 'Projects' section and extract individual project entries.

    Expected format:
        Projects

        Project Name
        • Description bullet one
        • Description bullet two
        Technologies: Python, Docker, Kubernetes

    Returns a list of dicts: {name, description, technologies}.
    """
    # Locate the Projects section
    proj_start: int | None = None
    proj_end   = len(lines)

    for i, line in enumerate(lines):
        stripped = line.strip()
        if re.match(r"^\s*projects?\s*$", stripped, re.I):
            proj_start = i + 1
        elif proj_start is not None and re.match(
            r"^\s*(experience|education|skills|certif|language|reference|"
            r"award|publication|interest|hobbi|volunteer)\s*$",
            stripped, re.I,
        ):
            proj_end = i
            break

    if proj_start is None:
        return []

    section = lines[proj_start:proj_end]
    projects: list[dict] = []
    current_name: str | None  = None
    current_bullets: list[str] = []
    current_tech: str | None  = None

    def _flush():
        if current_name:
            projects.append({
                "name":         current_name,
                "description":  " ".join(current_bullets) or None,
                "technologies": current_tech,
            })

    for line in section:
        stripped = line.strip()
        if not stripped:
            continue

        # Bullet line → part of current project description
        if _BULLET_RE.match(stripped):
            current_bullets.append(_BULLET_RE.sub("", stripped).strip())
            continue

        # Technologies / Tech stack line
        tech_m = re.match(r"^(?:technologies?|tech(?:\s+stack)?|tools?)\s*[:\-]\s*(.+)$", stripped, re.I)
        if tech_m:
            current_tech = tech_m.group(1).strip()
            continue

        # Any non-bullet, non-tech line that is short enough to be a project name
        # → save the previous project and start a new one
        if len(stripped.split()) <= 8 and not _DATE_PATTERN.search(stripped):
            _flush()
            current_name    = stripped
            current_bullets = []
            current_tech    = None

    _flush()
    return projects[:10]


_ROLE_KEYWORDS = re.compile(
    r"\b(engineer|developer|architect|manager|lead|analyst|consultant|"
    r"designer|scientist|specialist|administrator|director|officer|intern|"
    r"ingenieur|entwickler|leiter|berater|wissenschaftler|praktikant)\b",
    re.I,
)

# Legal suffixes that only appear in company names
_COMPANY_SUFFIX = re.compile(
    r"\b(GmbH|AG|KG|OHG|GbR|e\.V\.|Ltd|Inc|Corp|LLC|S\.A\.|B\.V\.|"
    r"Holding|Group|Solutions|Systems|Technologies|Services|Consulting)\b",
    re.I,
)


def _assign_role_company(lines: list[str]) -> tuple[str | None, str | None]:
    """
    Identify which candidate line is the job title and which is the company.

    Decision order:
    1. A line with a company-suffix (GmbH, AG, Ltd …) is definitely the company.
    2. A line with a role keyword (Engineer, Developer …) is the role.
    3. If still ambiguous, treat line[0] as role and line[1] as company.
    """
    if not lines:
        return None, None
    if len(lines) == 1:
        # Single line: assign to whichever it looks most like
        if _COMPANY_SUFFIX.search(lines[0]):
            return None, lines[0]
        return lines[0], None

    candidates = lines[:3]

    # Find lines by type
    company_idx = next(
        (i for i, l in enumerate(candidates) if _COMPANY_SUFFIX.search(l)), None
    )
    role_idx = next(
        (i for i, l in enumerate(candidates) if _ROLE_KEYWORDS.search(l)), None
    )

    if company_idx is not None and role_idx is not None and company_idx != role_idx:
        return candidates[role_idx], candidates[company_idx]

    if role_idx is not None:
        # Role found; company is the first other line
        company = next((l for i, l in enumerate(candidates) if i != role_idx), None)
        return candidates[role_idx], company

    if company_idx is not None:
        # Company found; role is the first other line
        role = next((l for i, l in enumerate(candidates) if i != company_idx), None)
        return role, candidates[company_idx]

    # Fallback: first line = role, second = company
    return candidates[0], candidates[1] if len(candidates) > 1 else None


def _parse_date_range(date_str: str) -> tuple[str | None, str | None]:
    """Return (start, end) month strings like '2020-03' from a raw date range."""
    parts = re.split(r"\s*(?:[-–—]|to|bis)\s*", date_str, maxsplit=1, flags=re.I)

    def normalise(s: str) -> str | None:
        s = s.strip()
        if not s:
            return None
        if re.fullmatch(r"\d{4}", s):
            return s                # bare year
        # "03/2021" or "3.2021"
        m = re.match(r"(\d{1,2})[./](\d{4})", s)
        if m:
            return f"{m.group(2)}-{int(m.group(1)):02d}"
        # "March 2021"
        m = re.match(
            r"(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
            r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
            r"[\s.,]*(\d{4})", s, re.I,
        )
        if m:
            month_map = {
                "jan": "01", "feb": "02", "mar": "03", "apr": "04",
                "may": "05", "jun": "06", "jul": "07", "aug": "08",
                "sep": "09", "oct": "10", "nov": "11", "dec": "12",
            }
            month = month_map.get(m.group(1)[:3].lower(), "01")
            return f"{m.group(2)}-{month}"
        return s[:10] if s else None

    start = normalise(parts[0]) if parts else None
    end_raw = parts[1].strip() if len(parts) > 1 else None
    end = None
    if end_raw:
        if re.match(r"present|current|heute|today", end_raw, re.I):
            end = "present"
        else:
            end = normalise(end_raw)
    return start, end


_EDU_DEGREES = re.compile(
    r"\b(Bachelor(?:\s+of\s+\w+)?|Master(?:\s+of\s+\w+)?|"
    r"M\.?Sc\.?|B\.?Sc\.?|M\.?Eng\.?|B\.?Eng\.?|"
    r"Ph\.?D\.?|MBA|Diplom|Magister|Licenci|B\.?A\.?|M\.?A\.?)\b",
    re.I,
)
# Matches the *start* of an institution name on a line
_EDU_INST_START = re.compile(
    r"\b(University|Universität|Hochschule|College|Institute(?:s)?|Institut|"
    r"Academy|Fachhochschule|TU\b|TH\b|FH\b|HAW\b|HTW\b)",
    re.I,
)
# Short acronym institutions: "TU Ilmenau", "MAJU", "ETH Zurich", etc.
_EDU_ABBREV = re.compile(
    r"\b(TU|TH|FH|HAW|HTW|ETH|MIT|LMU|KIT|RWTH|HPI)\s+[A-ZÄÖÜ][a-zA-ZäöüÄÖÜß]+",
)


def _extract_institution_from_line(line: str) -> str | None:
    """
    Return the full institution name from a single line.
    We return the WHOLE line (trimmed) because institution lines are short and
    the name typically precedes the keyword, e.g. 'MAJU University'.
    """
    line = line.strip()
    # Acronym form: "TU Ilmenau", "ETH Zurich"
    if _EDU_ABBREV.search(line):
        return line[:80]
    # Full-name form: anything that contains an institution keyword
    if _EDU_INST_START.search(line):
        return line[:80]
    return None


# Words that are institution identifiers — must not be returned as field of study
_INST_WORDS = re.compile(
    r"\b(university|universität|hochschule|college|institute|academy|"
    r"fachhochschule|school|tu|th|fh|haw|htw|eth|mit|lmu|kit|rwth|hpi)\b",
    re.I,
)
_SKIP_AS_FIELD = re.compile(
    r"^(university|universität|hochschule|college|institute|academy|"
    r"bachelor|master|diploma|school|of|in|der|im|at|from|and)$",
    re.I,
)


def _extract_field_from_context(ctx_lines: list[str], degree_line_idx: int) -> str | None:
    """
    Field of study: appears after the degree keyword on the same line,
    e.g. 'M.Sc. Computer Science', or on the very next line when the degree
    is alone, e.g. 'Bachelor\\nSystems Engineering'.
    Never returns an institution name.
    """
    for offset, line in enumerate(ctx_lines[degree_line_idx: degree_line_idx + 2]):
        dm = _EDU_DEGREES.search(line)
        if dm:
            after_degree = line[dm.end():]
        elif offset == 0:
            continue   # first slot must have a degree match
        else:
            # Second line: only use it if it doesn't look like an institution
            if _INST_WORDS.search(line):
                continue
            after_degree = line

        # Strip leading punctuation / noise
        after_degree = re.sub(r"^[\s.,;:–\-]+", "", after_degree).strip()
        after_degree = re.sub(r"^(of|in|der|im)\s+", "", after_degree, flags=re.I).strip()

        if not after_degree:
            continue

        # Must start uppercase, no digits, reasonable length
        m = re.match(r"([A-ZÄÖÜ][a-zA-ZäöüÄÖÜß\s\-&]{2,50})", after_degree)
        if not m or re.search(r"\d", m.group(1)):
            continue

        candidate = m.group(1).strip()
        words = candidate.split()
        # Reject if it's just institution/degree words
        if all(_SKIP_AS_FIELD.match(w) for w in words):
            continue
        # Reject if it contains an institution keyword
        if _INST_WORDS.search(candidate):
            continue

        return candidate

    return None


def _extract_education(text: str, lines: list[str]) -> list[dict]:
    """
    Scan every line for a degree or institution keyword, then extract
    institution name, degree, field, and year from the surrounding context.
    """
    entries: list[dict] = []

    for i, line in enumerate(lines):
        if not (_EDU_DEGREES.search(line) or _EDU_INST_START.search(line) or _EDU_ABBREV.search(line)):
            continue

        # Context window: 1 line before + 3 lines after
        ctx_lines = [l.strip() for l in lines[max(0, i - 1): i + 4] if l.strip()]
        ctx_text  = " ".join(ctx_lines)

        # ── Degree ──────────────────────────────────────────────────────────
        degree_m = _EDU_DEGREES.search(ctx_text)
        degree   = degree_m.group() if degree_m else None

        # ── Institution ─────────────────────────────────────────────────────
        institution = None
        for cl in ctx_lines:
            institution = _extract_institution_from_line(cl)
            if institution:
                break
        if not institution:
            institution = _guess_institution(ctx_text)

        # ── Field of study ───────────────────────────────────────────────────
        # Find which index in ctx_lines contains the degree keyword
        deg_line_idx = next(
            (j for j, cl in enumerate(ctx_lines) if _EDU_DEGREES.search(cl)),
            0,
        )
        field = _extract_field_from_context(ctx_lines, deg_line_idx)

        # ── Year ─────────────────────────────────────────────────────────────
        year_m = re.search(r"\b(19[89]\d|20[0-3]\d)\b", ctx_text)
        year   = year_m.group() if year_m else None

        entry = {
            "institution": institution,
            "degree":      degree,
            "field":       field,
            "year":        year,
        }

        # Deduplicate: same institution + degree = same entry
        def _norm(s: str | None) -> str:
            return (s or "").lower().strip()

        if not any(
            _norm(e["institution"]) == _norm(entry["institution"])
            and _norm(e["degree"]) == _norm(entry["degree"])
            for e in entries
        ):
            entries.append(entry)

    return entries[:5]


def _guess_institution(ctx: str) -> str | None:
    """Last-resort: find a title-cased phrase ending in an institution word."""
    m = re.search(
        r"([A-ZÄÖÜ][a-zA-ZäöüÄÖÜß\s\-]{2,50}"
        r"(?:University|College|Institute|School|Hochschule|Universität|Academy))",
        ctx,
    )
    return m.group(1).strip() if m else None


# Lines that contain these patterns are very likely actual cert entries
_CERT_LINE_RE = re.compile(
    r"""
    \b(?:
        # Explicit cert/completion words
        certif(?:ied|icate|ication) |
        completed |
        zertifikat |
        abschluss |

        # Well-known standalone acronyms that are ONLY certs (not generic tech)
        CKA | CKAD | CKS | CCNA | CCNP | CCIE |
        CISSP | CEH | OSCP | CISM | CISA |
        PMP | ITIL | Prince2 | SAFe |
        AWS\s+(?:Certified|Solutions|Developer|SysOps|DevOps|Cloud) |
        AZ-\d{3} |                           # Azure role-based: AZ-104, AZ-900 …
        Google\s+(?:Certified|Professional) |
        Kubernetes\s+(?:Administrator|Developer|Security)
    )\b
    """,
    re.I | re.VERBOSE,
)

# Section-label lines to skip — headings that contain cert keywords but are
# not themselves certification names
_CERT_SECTION_LABEL = re.compile(
    r"^(certifications?|certification\s*&\s*training|certifications?\s*and\s*training|"
    r"licenses?\s*&\s*certifications?|awards?\s*&\s*certifications?|"
    r"zertifizierungen?|weiterbildung)\s*[:\-]?\s*$",
    re.I,
)


def _extract_certifications(text: str) -> list[str]:
    """
    Return only lines that are actual certification titles.
    Guards:
    - Strip leading bullet characters (•, *, -, ·) before processing.
    - Skip section-label lines like 'Certification & Training'.
    - Skip single-word lines (bare section headers).
    - Skip lines < 10 or > 120 chars.
    - Skip lines with ≥ 3 commas (skills lists).
    """
    found: list[str] = []
    for line in text.splitlines():
        # Strip leading whitespace and bullet characters
        stripped = re.sub(r"^[\s•\-*·]+", "", line).strip()
        if not stripped:
            continue
        # Skip section-label headings
        if _CERT_SECTION_LABEL.match(stripped):
            continue
        # Skip single-word lines (e.g. bare 'Certifications')
        if len(stripped.split()) == 1:
            continue
        if len(stripped) < 10 or len(stripped) > 120:
            continue
        # Skip comma-separated skill lists
        if stripped.count(",") >= 3:
            continue
        if _CERT_LINE_RE.search(stripped) and stripped not in found:
            found.append(stripped)
    return found[:10]


# ── 2. Score Relevance ────────────────────────────────────────────────────────

def _score_verdict(score: int) -> str:
    if score >= 80: return "Excellent"
    if score >= 60: return "Good"
    if score >= 40: return "Fair"
    return "Poor"


def _keyword_score(cv_text: str, job_description: str) -> dict:
    """
    Pure keyword-matching relevance scorer — no Ollama required.

    Algorithm:
    1. Extract tech skills from the job description (these are the requirements).
    2. Extract tech skills from the CV.
    3. base_score  = (|matched| / |job_skills|) * 100   (capped at 100)
    4. exp_bonus   = up to +5 pts when CV years-of-experience >= JD years-of-experience.
    5. final_score = min(100, base_score + exp_bonus)
    """
    job_skills = _regex_extract_skills(job_description)
    cv_skills  = _regex_extract_skills(cv_text)

    job_set = {s.lower() for s in job_skills}
    cv_set  = {s.lower() for s in cv_skills}

    matched_lower  = job_set & cv_set
    missing_lower  = job_set - cv_set

    # Restore canonical casing from the job-skills list
    skill_canon = {s.lower(): s for s in job_skills}
    matched_skills = sorted(skill_canon[s] for s in matched_lower)
    missing_skills = sorted(skill_canon[s] for s in missing_lower)

    # Base score
    base_score = round(len(matched_lower) / len(job_set) * 100) if job_set else 0

    # Experience bonus: +5 if the CV mentions >= years required in the JD
    exp_bonus = 0
    jd_exp_m  = re.search(r"(\d+)\+?\s*(?:years?|Jahre)\s+(?:of\s+)?(?:experience|Erfahrung)", job_description, re.I)
    cv_exp_m  = re.search(r"(\d+)\+?\s*(?:years?|Jahre)\s+(?:of\s+)?(?:experience|Erfahrung)", cv_text, re.I)
    if jd_exp_m and cv_exp_m:
        if int(cv_exp_m.group(1)) >= int(jd_exp_m.group(1)):
            exp_bonus = 5

    score   = min(100, base_score + exp_bonus)
    verdict = _score_verdict(score)

    # Build a human-readable reason
    n_job     = len(job_set)
    n_matched = len(matched_lower)
    n_missing = len(missing_lower)

    if n_job == 0:
        reason = "No recognisable technical skills found in the job description."
    else:
        pct = round(n_matched / n_job * 100)
        reason = (
            f"CV matches {n_matched} of {n_job} required skills ({pct}%). "
        )
        if matched_skills:
            reason += f"Matched: {', '.join(matched_skills[:6])}"
            if len(matched_skills) > 6:
                reason += f" and {len(matched_skills) - 6} more"
            reason += ". "
        if missing_skills:
            reason += f"Missing: {', '.join(missing_skills[:6])}"
            if len(missing_skills) > 6:
                reason += f" and {len(missing_skills) - 6} more"
            reason += "."
        if exp_bonus:
            reason += " Experience requirement met (+5 pts)."

    return {
        "score":          score,
        "verdict":        verdict,
        "matched_skills": matched_skills,
        "missing_skills": missing_skills,
        "reason":         reason,
    }


@app.post("/score-relevance")
async def score_relevance(req: ScoreRequest):
    """
    Keyword-matching relevance scorer — no Ollama call, instant response.
    """
    t0     = time.time()
    result = _keyword_score(req.cv_text, req.job_description)
    log.info("job_scored", score=result["score"], elapsed=round(time.time() - t0, 4))
    return result


# ── 3. Tailor CV ──────────────────────────────────────────────────────────────

@app.post("/tailor-cv")
async def tailor_cv(req: TailorRequest):
    """
    Rewrite the candidate's summary and skills section to better match the job.
    Does NOT invent new experience — only reorganises and emphasises what exists.
    Returns the tailored sections separately so the frontend can show a diff.
    """
    t0 = time.time()

    prompt = f"""You are a professional CV writer helping a candidate tailor their application.
Your task: rewrite ONLY the summary and skills sections of the CV to better match the job description.
Rules:
- Never invent experience, companies, or qualifications that are not in the original CV.
- Mirror the keywords and phrasing from the job description where truthful.
- Keep the summary to 3-4 sentences.
- List skills in order of relevance to this specific job.

Original CV:
\"\"\"
{req.cv_text[:3000]}
\"\"\"

Target Job Description:
\"\"\"
{req.job_description[:2000]}
\"\"\"

Return ONLY valid JSON (no commentary):
{{
  "tailored_summary": "3-4 sentence professional summary rewritten for this role...",
  "tailored_skills": ["Most relevant skill", "Second skill", "..."],
  "tailored_cv": "The complete CV text with only summary and skills sections replaced (rest unchanged)",
  "changes_made": [
    "Moved Kubernetes to top of skills list",
    "Added 'cloud-native infrastructure' phrasing from JD",
    "Reframed summary to highlight CI/CD pipeline experience"
  ]
}}"""

    raw = await ollama_generate(prompt, num_ctx=8192)

    try:
        result = extract_json(raw)
        # Ensure required keys exist
        if "tailored_cv" not in result:
            result["tailored_cv"] = req.cv_text
        if "changes_made" not in result:
            result["changes_made"] = []
        log.info("cv_tailored", elapsed=round(time.time() - t0, 2))
        return result
    except Exception:
        log.warning("tailor_json_failed", raw_snippet=raw[:300])
        return {
            "tailored_summary": None,
            "tailored_skills": [],
            "tailored_cv": req.cv_text,
            "changes_made": ["Tailoring failed — original CV returned unchanged."],
        }


# ── 4. Generate Cover Letter ──────────────────────────────────────────────────

def _extract_achievement_sentences(cv_text: str, skills: list[str]) -> list[str]:
    """
    Pull sentences from the CV that mention one of the matched skills.
    Returns up to 4 concrete sentences to embed in the cover letter body.
    """
    sentences: list[str] = []
    # Split on newlines and common sentence endings
    for raw in re.split(r"[\n•\-*·]|(?<=[.!?])\s+", cv_text):
        s = raw.strip()
        if len(s.split()) < 5:          # too short to be meaningful
            continue
        if len(s) > 200:                # too long — probably a paragraph blob
            s = s[:200].rsplit(" ", 1)[0] + "…"
        lower = s.lower()
        if any(sk.lower() in lower for sk in skills):
            sentences.append(s)
            if len(sentences) == 4:
                break
    return sentences


def _build_cover_letter(req: CoverLetterRequest) -> dict:
    """
    Template-based cover letter builder — no Ollama, instant, ~220 words.

    Structure:
      [Salutation]
      P1 — Introduction: candidate, role, company, years of experience.
      P2 — Skills & achievements: top 3–4 matched skills with concrete CV evidence.
      P3 — Closing: enthusiasm, call to action.
      [Sign-off]
    """
    lang   = detect_language(req.job_description)
    name   = req.candidate_name.strip() if req.candidate_name else None
    role   = req.target_role.strip()
    company = req.company.strip()
    years  = req.experience_years

    # --- Matched skills: prefer explicitly requested ones, otherwise compute ---
    if req.top_skills:
        matched = req.top_skills[:6]
    else:
        scored  = _keyword_score(req.job_description, req.job_description)  # self-ref to get JD skills
        cv_sk   = _regex_extract_skills(req.job_description)
        matched = scored["matched_skills"][:6] or cv_sk[:6]

    # Pull CV skills that overlap with JD for the body paragraph
    cv_skills_in_jd = _keyword_score(req.job_description, req.job_description).get("matched_skills", [])
    if req.top_skills:
        highlight = req.top_skills[:4]
    else:
        full_score = _keyword_score(req.job_description, req.job_description)
        highlight  = full_score["matched_skills"][:4] or matched[:4]

    # Try to find real sentences from the CV that mention these skills
    achievements = _extract_achievement_sentences(req.job_description, highlight)

    skills_en = ", ".join(highlight) if highlight else "relevant technical skills"

    # ── English template ──────────────────────────────────────────────────────
    if lang == "en":
        salutation = "Dear Hiring Manager,"
        signoff    = f"Yours sincerely,\n{name or 'Applicant'}"

        # P1 — Introduction
        exp_phrase = f"With over {years} years of professional experience" if years else "As an experienced professional"
        p1 = (
            f"I am writing to express my strong interest in the {role} position at {company}. "
            f"{exp_phrase} in {highlight[0] if highlight else 'the field'}, "
            f"I am confident that my background aligns well with the requirements outlined in your job posting."
        )

        # P2 — Skills and achievements
        if achievements:
            ach_sentence = " ".join(achievements[:2])
            p2 = (
                f"Throughout my career I have developed deep expertise in {skills_en}. "
                f"{ach_sentence} "
                f"I am particularly experienced with {highlight[-1] if len(highlight) > 1 else highlight[0]}, "
                f"which I understand is central to this role."
            )
        else:
            p2 = (
                f"My technical expertise covers {skills_en}. "
                f"I have consistently applied these skills to deliver reliable, scalable solutions "
                f"and I am eager to bring this experience to the {role} role at {company}."
            )

        # P3 — Closing
        p3 = (
            f"I am genuinely excited about the opportunity to contribute to {company} "
            f"and would welcome the chance to discuss how my experience can support your team's goals. "
            f"I am available for an interview at your convenience and look forward to hearing from you."
        )

        body = f"{salutation}\n\n{p1}\n\n{p2}\n\n{p3}\n\n{signoff}"

    # ── German template ───────────────────────────────────────────────────────
    else:
        salutation = "Sehr geehrte Damen und Herren,"
        signoff    = f"Mit freundlichen Grüßen,\n{name or 'Bewerber/in'}"

        exp_phrase = f"Mit über {years} Jahren Berufserfahrung" if years else "Als erfahrene Fachkraft"

        p1 = (
            f"hiermit bewerbe ich mich mit großem Interesse auf die Stelle als {role} bei {company}. "
            f"{exp_phrase} im Bereich {highlight[0] if highlight else 'IT'} "
            f"bin ich überzeugt, dass mein Profil sehr gut zu Ihren Anforderungen passt."
        )

        if achievements:
            ach_sentence = " ".join(achievements[:2])
            p2 = (
                f"Im Laufe meiner Karriere habe ich fundierte Kenntnisse in {skills_en} aufgebaut. "
                f"{ach_sentence} "
                f"Besonders versiert bin ich im Bereich {highlight[-1] if len(highlight) > 1 else highlight[0]}, "
                f"der für diese Position von zentraler Bedeutung ist."
            )
        else:
            p2 = (
                f"Meine technischen Kenntnisse umfassen {skills_en}. "
                f"Diese Fähigkeiten habe ich erfolgreich eingesetzt, um zuverlässige und skalierbare Lösungen "
                f"zu entwickeln, und ich freue mich darauf, diese Erfahrung bei {company} einzubringen."
            )

        p3 = (
            f"Ich freue mich sehr auf die Möglichkeit, zum Erfolg von {company} beizutragen, "
            f"und stehe für ein Vorstellungsgespräch jederzeit zur Verfügung. "
            f"Über eine Einladung würde ich mich sehr freuen."
        )

        body = f"{salutation}\n\n{p1}\n\n{p2}\n\n{p3}\n\n{signoff}"

    return {
        "cover_letter": body,
        "language":     lang,
        "word_count":   len(body.split()),
    }


@app.post("/generate-cover-letter")
async def generate_cover_letter(req: CoverLetterRequest):
    """
    Template-based cover letter — no Ollama, instant response, 200-250 words.
    Language auto-detected from job description (German or English).
    """
    t0     = time.time()
    result = _build_cover_letter(req)
    log.info(
        "cover_letter_generated",
        lang=result["language"],
        words=result["word_count"],
        elapsed=round(time.time() - t0, 4),
    )
    return result


# ── 5. Fill Form Answer ───────────────────────────────────────────────────────

@app.post("/fill-form-answer")
async def fill_form_answer(req: FormAnswerRequest):
    tone_map = {
        "professional": "formal and professional",
        "confident":    "confident and direct",
        "concise":      "very brief (1-2 sentences maximum)",
    }
    tone_desc = tone_map.get(req.tone, "formal and professional")

    profile_str = ""
    if req.candidate_profile:
        parts = []
        if req.candidate_profile.get("name"):
            parts.append(f"Name: {req.candidate_profile['name']}")
        if req.candidate_profile.get("skills"):
            parts.append(f"Skills: {', '.join(req.candidate_profile['skills'][:10])}")
        if req.candidate_profile.get("experience_years"):
            parts.append(f"Experience: {req.candidate_profile['experience_years']} years")
        profile_str = "\n".join(parts)

    prompt = f"""Answer the following job application question. Tone: {tone_desc}.

Question: {req.question}
{f"Candidate profile:{chr(10)}{profile_str}" if profile_str else ""}
{f"Job context: {req.job_description[:400]}" if req.job_description else ""}

Return ONLY valid JSON:
{{"answer": "Your answer here."}}"""

    raw = await ollama_generate(prompt, model=settings.fast_model, num_ctx=4096)
    try:
        return extract_json(raw)
    except Exception:
        return {"answer": "I would be happy to discuss this further during an interview."}


# ── 6. Batch Score ────────────────────────────────────────────────────────────

@app.post("/batch-score")
async def batch_score(req: BatchScoreRequest):
    """Score up to 20 jobs against one CV. Runs concurrently."""
    async def score_one(job: dict) -> dict:
        try:
            result = await score_relevance(
                ScoreRequest(cv_text=req.cv_text, job_description=job.get("description", ""))
            )
            return {"id": job["id"], "score": result["score"], "verdict": result.get("verdict", "")}
        except Exception as exc:
            log.warning("batch_score_job_failed", job_id=job.get("id"), error=str(exc))
            return {"id": job.get("id"), "score": 0, "verdict": "error"}

    results = await asyncio.gather(*[score_one(j) for j in req.jobs[:20]])
    return {"results": list(results)}
