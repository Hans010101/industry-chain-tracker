"""运行配置，全部来自环境变量（可写在项目根目录的 .env 文件里）。"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()

OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
if OPENROUTER_API_KEY.endswith("..."):  # .env.example 里的占位符
    OPENROUTER_API_KEY = ""
OPENROUTER_MODEL = os.getenv("OPENROUTER_MODEL", "anthropic/claude-sonnet-5.5")
OPENROUTER_BASE_URL = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
DB_PATH = Path(os.getenv("ICT_DB_PATH", str(ROOT / "data" / "tracker.db")))
NEWS_REFRESH_MINUTES = int(os.getenv("NEWS_REFRESH_MINUTES", "60"))
NEWS_PER_QUERY = int(os.getenv("NEWS_PER_QUERY", "15"))
# 额外的 RSS 源，用英文逗号分隔
EXTRA_FEEDS = [u.strip() for u in os.getenv("EXTRA_FEEDS", "").split(",") if u.strip()]
SCHEDULER_ENABLED = os.getenv("SCHEDULER_ENABLED", "1") == "1"


def llm_enabled() -> bool:
    return bool(OPENROUTER_API_KEY)
