import importlib
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("ICT_DB_PATH", str(tmp_path / "t.db"))
    monkeypatch.setenv("SCHEDULER_ENABLED", "0")
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    from app import config
    importlib.reload(config)
    from fastapi.testclient import TestClient
    from app import main
    with TestClient(main.app) as c:
        yield c
