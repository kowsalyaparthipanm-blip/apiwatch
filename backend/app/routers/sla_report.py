"""Monthly SLA report as a PDF, built from the daily roll-up table (maintenance already excluded)."""
import io
from datetime import date, datetime, timedelta, timezone
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models import DailyRollup, Incident, MonitoredAPI, User
from ..ratelimit import allow

router = APIRouter(prefix="/me/sla-report", tags=["reports"])
DEFAULT_SLA = 99.9
MAX_INCIDENTS = 200


def _table(rows, widths):
    t = Table(rows, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                           ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e5e7eb")),
                           ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    return t


@router.get("")
def report(month: str = Query(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$"),
           db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    wait = allow(f"slapdf:{user.id}", 5, 300)
    if wait:
        raise HTTPException(429, detail={"message": f"Please wait {wait}s.", "retry_after": wait},
                            headers={"Retry-After": str(wait)})
    first = date(int(month[:4]), int(month[5:]), 1)
    end = (first + timedelta(days=32)).replace(day=1)
    if first > datetime.now(timezone.utc).date():
        raise HTTPException(400, "That month has not started yet")

    apis = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).order_by(MonitoredAPI.id).all()
    ids = [a.id for a in apis]
    sums = {r.api_id: r for r in db.query(
        DailyRollup.api_id, func.sum(DailyRollup.total).label("total"), func.sum(DailyRollup.ok).label("ok"),
        func.count().label("days")).filter(DailyRollup.api_id.in_(ids), DailyRollup.day >= first,
                                           DailyRollup.day < end).group_by(DailyRollup.api_id)}

    css = getSampleStyleSheet()
    cell = lambda s: Paragraph(escape(str(s)), css["BodyText"])     # names are user input
    rows = [["Service", "Days", "Uptime", "Goal", "Error budget used", "Result"]]
    for a in apis:
        r = sums.get(a.id)
        goal = a.sla_target or DEFAULT_SLA
        if not r or not r.total:
            rows.append([cell(a.name), "0", "no data", f"{goal}%", "-", "-"])
            continue
        up = r.ok / r.total * 100
        used = (r.total - r.ok) / (r.total * (1 - goal / 100)) * 100
        rows.append([cell(a.name), str(r.days), f"{up:.3f}%", f"{goal}%", f"{used:.0f}%",
                     "Met" if up >= goal else "Missed"])

    start = datetime(first.year, first.month, 1, tzinfo=timezone.utc)
    stop = datetime(end.year, end.month, 1, tzinfo=timezone.utc)
    names = {a.id: a.name for a in apis}
    found = (db.query(Incident).filter(Incident.api_id.in_(ids), Incident.started_at >= start,
                                       Incident.started_at < stop)
             .order_by(Incident.started_at).limit(MAX_INCIDENTS + 1).all())
    lines = [["Service", "Started (UTC)", "Resolved (UTC)"]]
    fmt = lambda d: d.astimezone(timezone.utc).strftime("%d %b %H:%M") if d else "open"
    for i in found[:MAX_INCIDENTS]:
        lines.append([cell(names[i.api_id]), fmt(i.started_at), fmt(i.resolved_at)])

    story = [Paragraph(f"SLA report, {first:%B %Y}", css["Title"]),
             Paragraph("Built from daily totals in UTC. Planned maintenance is excluded. "
                       "Days not yet rolled up (such as today) are not counted.", css["BodyText"]),
             Spacer(1, 12), _table(rows, [160, 40, 65, 55, 100, 55]), Spacer(1, 18),
             Paragraph("Incidents", css["Heading2"]),
             _table(lines, [235, 120, 120]) if found else Paragraph("No incidents.", css["BodyText"])]
    if len(found) > MAX_INCIDENTS:
        story.append(Paragraph(f"Only the first {MAX_INCIDENTS} incidents are listed.", css["BodyText"]))
    out = io.BytesIO()
    SimpleDocTemplate(out, pagesize=A4, leftMargin=50, rightMargin=50).build(story)
    return Response(out.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="sla-{month}.pdf"'})
