"""Transactional email for hosted accounts (verification, password reset).

Uses the standard library's `smtplib` (SMTP with STARTTLS, or implicit TLS via `SMTP_SSL=1`)
so hosting needs no extra dependency. When `SMTP_HOST` is unset, `send()` returns False and
the caller tells the user that email delivery is not configured; the link is never written to
the log, because reset and verification tokens are credentials.
"""
from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from . import config

logger = logging.getLogger("framework.mail")


class MailNotConfigured(Exception):
    """SMTP_HOST is not set."""


def deliver(to: str, subject: str, body: str) -> None:
    cfg = config.smtp_settings()
    if not cfg["host"]:
        raise MailNotConfigured("Email delivery is not configured (SMTP_HOST).")
    msg = EmailMessage()
    msg["From"] = cfg["from"]
    msg["To"] = to
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=False)
    msg["Message-ID"] = make_msgid()
    msg.set_content(body)
    context = ssl.create_default_context()
    if cfg["ssl"]:
        server: smtplib.SMTP = smtplib.SMTP_SSL(cfg["host"], int(cfg["port"]), timeout=15, context=context)
    else:
        server = smtplib.SMTP(cfg["host"], int(cfg["port"]), timeout=15)
    try:
        if not cfg["ssl"] and cfg["starttls"]:
            server.starttls(context=context)
        if cfg["user"]:
            server.login(cfg["user"], cfg["password"])
        server.send_message(msg)
    finally:
        try:
            server.quit()
        except (smtplib.SMTPException, OSError):
            pass


def send(to: str, subject: str, body: str) -> bool:
    """Deliver one message. False (not an exception) when mail is unconfigured or fails;
    the reason goes to the log without the recipient's address or the message body."""
    try:
        deliver(to, subject, body)
        return True
    except MailNotConfigured:
        logger.info("mail not configured; skipped %s", subject)
        return False
    except (smtplib.SMTPException, OSError) as exc:
        logger.warning("could not send %s email: %s", subject, type(exc).__name__)
        return False


def verification_message(base_url: str, token: str) -> tuple[str, str]:
    link = f"{base_url}/#/verify?token={token}"
    return ("Verify your FRAMEWORK email",
            "Confirm your email address to finish setting up your FRAMEWORK account.\n\n"
            f"Open this link in your browser:\n\n{link}\n\n"
            "If you did not create this account you can ignore this email.")


def reset_message(base_url: str, token: str) -> tuple[str, str]:
    link = f"{base_url}/#/reset?token={token}"
    return ("Reset your FRAMEWORK password",
            "Someone asked to reset the password for your FRAMEWORK account.\n\n"
            f"Open this link in your browser (it expires in one hour):\n\n{link}\n\n"
            "If this was not you, you can ignore this email and your password will stay as it is.")
