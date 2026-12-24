import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from helpers import SAMPLE, build_db


@pytest.fixture(scope="session")
def sample_db(tmp_path_factory):
    return build_db(tmp_path_factory.mktemp("sample_db"), SAMPLE)


@pytest.fixture(scope="session")
def client(sample_db):
    return TestClient(create_app(sample_db))
