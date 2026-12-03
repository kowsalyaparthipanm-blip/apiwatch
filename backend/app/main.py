from fastapi import FastAPI
from sqlalchemy import text
from .database import engine, Base
from . import models
from .routers import apis

app = FastAPI(title="APIWatch")
app.include_router(apis.router)


@app.on_event("startup")
def init_db():
    Base.metadata.create_all(bind=engine)
    with engine.begin() as conn:
        conn.execute(text(
            "SELECT create_hypertable('check_results', 'time', if_not_exists => TRUE);"
        ))


@app.get("/")
def hello():
    return {"message": "APIWatch is running"}