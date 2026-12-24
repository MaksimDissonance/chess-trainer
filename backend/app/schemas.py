from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class HealthOut(ApiModel):
    status: str


class MotifOut(ApiModel):
    id: str
    title: str
    description: str


class AnyMotifOut(ApiModel):
    id: str
    title: str


class DifficultyOut(ApiModel):
    id: str
    title: str
    min: int
    max: int


class MetaOut(ApiModel):
    motifs: list[MotifOut]
    difficulties: list[DifficultyOut]
    any_motif: AnyMotifOut
