from fastapi import FastAPI

app = FastAPI(title="APIWatch")

@app.get("/")
def hello():
    return {"message": "APIWatch is running"}