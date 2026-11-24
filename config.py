import tomllib
from dataclasses import dataclass
from pathlib import Path

# BASE_DIR = Path(__file__).resolve().parent
# CONFIG_PATH = BASE_DIR / "settings.toml"
BASE_DIR = Path(__file__).resolve().parent

@dataclass
class BotDatabaseConf:
    url: str


@dataclass
class Config:
    database: BotDatabaseConf


def load_config() -> Config:
    config_path = BASE_DIR / "settings.toml"
    with open(config_path, "rb") as f:
        data = tomllib.load(f)
    return Config(
        database=BotDatabaseConf(url=data["database"]["url"]),
    )