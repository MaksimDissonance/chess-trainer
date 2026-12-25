from fastapi.testclient import TestClient

from app.main import create_app

EXPECTED_MOTIFS = [
    "fork",
    "pin",
    "discoveredAttack",
    "deflection",
    "attraction",
    "hangingPiece",
    "backRankMate",
    "skewer",
    "discoveredCheck",
    "trappedPiece",
]

EXPECTED_DIFFICULTIES = [
    {"id": "easy", "title": "Лёгкая", "min": 600, "max": 1299},
    {"id": "medium", "title": "Средняя", "min": 1300, "max": 1899},
    {"id": "hard", "title": "Сложная", "min": 1900, "max": 3299},
]


def test_health_returns_ok():
    client = TestClient(create_app())
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_meta_lists_motifs_in_order_with_titles_and_descriptions():
    client = TestClient(create_app())
    response = client.get("/api/meta")
    assert response.status_code == 200
    motifs = response.json()["motifs"]
    assert [m["id"] for m in motifs] == EXPECTED_MOTIFS
    for motif in motifs:
        assert motif["title"].strip()
        if motif["id"] == "discoveredAttack":
            # Подпись «Уходящая фигура открывает линию…» убрана по просьбе пользователя.
            assert motif["description"] == ""
        else:
            assert motif["description"].strip()


def test_meta_lists_difficulties_and_any_motif():
    client = TestClient(create_app())
    payload = client.get("/api/meta").json()
    assert payload["difficulties"] == EXPECTED_DIFFICULTIES
    assert payload["anyMotif"] == {"id": "any", "title": "Все приёмы"}
