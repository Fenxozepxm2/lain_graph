from pydantic import computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict


class DatabaseSettings(BaseSettings):
    # Значения по умолчанию 
    user: str = "postgres"
    password: str = "postgres"
    host: str = "localhost"
    port: int = 5432
    db: str = "lain_graph"

    # Настройка: искать переменные с префиксом POSTGRES_ (например, POSTGRES_USER -> user)
    model_config = SettingsConfigDict(
        env_prefix="POSTGRES_",
        env_file=".env",
        extra="ignore",  # игнорировать лишние переменные в .env, чтобы не падать
    )

    @computed_field
    @property
    def url(self) -> str:
        return f"postgresql+asyncpg://{self.user}:{self.password}@{self.host}:{self.port}/{self.db}"


class Config(BaseSettings):
    database: DatabaseSettings = DatabaseSettings()


config = Config()
