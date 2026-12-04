from fastapi import FastAPI
from sqlalchemy import text
from .database import engine, Base
from . import models
from .routers import apis, metrics
from .checker import start_scheduler, stop_scheduler
from fastapi.middleware.cors import CORSMiddleware


app = FastAPI(title="APIWatch")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(apis.router)
app.include_router(metrics.router)


@app.on_event("startup")
def startup():
    Base.metadata.create_all(bind=engine)
    with engine.begin() as conn:
        conn.execute(text(
            "SELECT create_hypertable('check_results', 'time', if_not_exists => TRUE);"
        ))
    start_scheduler()


@app.on_event("shutdown")
def shutdown():
    stop_scheduler()


@app.get("/")
def hello():
    return {"message": "APIWatch is running"}