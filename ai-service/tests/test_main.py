from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


def test_knowledge_gap_insufficient_evidence_gate():
    resp = client.post(
        "/api/v1/knowledge-gaps",
        json={
            "topics": [
                {
                    "topic": "Consensus Algorithms",
                    "earned": 0,
                    "possible": 10,
                    "question_exposure": 1,
                    "attempts": 1,
                },
                {
                    "topic": "Graph Theory",
                    "earned": 5,
                    "possible": 20,
                    "question_exposure": 3,
                    "attempts": 1,
                },
            ]
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    by_topic = {item["topic"]: item for item in data}
    assert by_topic["Consensus Algorithms"]["level"] == "Insufficient Evidence"
    assert by_topic["Graph Theory"]["level"] == "Critical Gap"
