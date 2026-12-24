# Hosted FRAMEWORK server: Python 3.12 runtime, committed frontend bundle, one process.
# The app serves on 8000 behind Caddy (TLS + reverse proxy). Run one worker only: SQLite
# stores, the download queue and the news worker live in this process.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    FRAMEWORK_DATA_DIR=/data

WORKDIR /app

COPY reader/requirements.txt /app/requirements.txt
RUN pip install --require-hashes -r /app/requirements.txt

COPY reader/ /app/

RUN useradd --system --uid 10001 --create-home framework \
    && mkdir -p /data \
    && chown -R framework:framework /app /data

USER framework
VOLUME ["/data"]
EXPOSE 8000

CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
