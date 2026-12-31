import os, smtplib, threading, logging
from datetime import datetime, timezone
from email.message import EmailMessage

log = logging.getLogger("emailer")

# in-memory counters (reset when the backend restarts); shown on the admin System health page
stats = {"sent": 0, "failed": 0, "last_error": None, "last_sent_at": None}


def configured() -> bool:
    return bool(os.getenv("SMTP_HOST"))


def _send(to: str, subject: str, body: str, pdf=None):
    host = os.getenv("SMTP_HOST")
    if not host:
        log.warning("SMTP not configured, skipping email to %s", to)
        return
    msg = EmailMessage()
    msg["From"] = os.getenv("SMTP_FROM", os.getenv("SMTP_USER"))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    if pdf:        # (file name, bytes)
        msg.add_attachment(pdf[1], maintype="application", subtype="pdf", filename=pdf[0])
    try:
        with smtplib.SMTP(host, int(os.getenv("SMTP_PORT", 587)), timeout=15) as s:
            s.starttls()
            s.login(os.getenv("SMTP_USER"), os.getenv("SMTP_PASSWORD"))
            s.send_message(msg)
        stats["sent"] += 1
        stats["last_sent_at"] = datetime.now(timezone.utc).isoformat()
    except Exception as e:
        stats["failed"] += 1
        stats["last_error"] = str(e)[:200]
        log.error("Email failed: %s", e)


def send_email(to: str, subject: str, body: str):
    # background thread, so the checker loop never blocks
    threading.Thread(target=_send, args=(to, subject, body), daemon=True).start()
