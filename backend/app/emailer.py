import os, smtplib, threading, logging
from email.message import EmailMessage

log = logging.getLogger("emailer")

def _send(to: str, subject: str, body: str):
    host = os.getenv("SMTP_HOST")
    if not host:
        log.warning("SMTP not configured, skipping email to %s", to)
        return
    msg = EmailMessage()
    msg["From"] = os.getenv("SMTP_FROM", os.getenv("SMTP_USER"))
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(host, int(os.getenv("SMTP_PORT", 587)), timeout=15) as s:
            s.starttls()
            s.login(os.getenv("SMTP_USER"), os.getenv("SMTP_PASSWORD"))
            s.send_message(msg)
    except Exception as e:
        log.error("Email failed: %s", e)

def send_email(to: str, subject: str, body: str):
    # background thread, so checker loop block aagaadhu
    threading.Thread(target=_send, args=(to, subject, body), daemon=True).start()