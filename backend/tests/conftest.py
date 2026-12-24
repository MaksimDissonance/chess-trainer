import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from helpers import OPENING_SAMPLE, SAMPLE, build_db


@pytest.fixture(scope="session")
def sample_db(tmp_path_factory):
    return build_db(tmp_path_factory.mktemp("sample_db"), SAMPLE)


@pytest.fixture(scope="session")
def client(sample_db):
    return TestClient(create_app(sample_db))


@pytest.fixture(scope="session")
def opening_db(tmp_path_factory):
    return build_db(tmp_path_factory.mktemp("opening_db"), OPENING_SAMPLE)


@pytest.fixture(scope="session")
def opening_client(opening_db):
    return TestClient(create_app(opening_db))
