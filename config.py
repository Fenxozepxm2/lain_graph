import tomllib
from dataclasses import dataclass




@dataclass
class BotDatabaseConf:
    url: str


@dataclass
class Config:
    database: BotDatabaseConf


def load_config() -> Config:
    with open("settings.toml", "rb") as f:
        data = tomllib.load(f)
    return Config(
        database=BotDatabaseConf(url=data["database"]["url"]),
    )