#!/usr/bin/env python3
"""Builds the Bandeja user guide as an illustrated PDF.

Screenshots come from the live client: run `node manual/shots.js` first, which
writes manual/shots/*.png from the app against the fake API (invented names).
This is the English text; build_pt.py has the Portuguese one, chapter by chapter.
"""

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph,
                                Spacer, Image, PageBreak, KeepTogether, Table, TableStyle,
                                NextPageTemplate)
from PIL import Image as PILImage
import os

SHOTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shots")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Bandeja-Guide.pdf")

INK      = colors.HexColor("#12222B")
INK2     = colors.HexColor("#53646E")
LINE     = colors.HexColor("#D7DDD4")
HONEY    = colors.HexColor("#E09A2B")
HONEYBG  = colors.HexColor("#FBF1E6")
TURF     = colors.HexColor("#4F8A5B")
SUNKEN   = colors.HexColor("#F4F6F2")
HEAD     = colors.HexColor("#12222B")
PAPER    = colors.HexColor("#EBEEE9")
MUTED    = colors.HexColor("#94A6B0")

PAGE_W, PAGE_H = A4
MARGIN = 20 * mm
CONTENT_W = PAGE_W - 2 * MARGIN

S = {
    "title":   ParagraphStyle("title", fontName="Helvetica-Bold", fontSize=30, leading=34,
                              textColor=INK, spaceAfter=6),
    "sub":     ParagraphStyle("sub", fontName="Helvetica", fontSize=13, leading=18,
                              textColor=INK2, spaceAfter=18),
    "h1":      ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=19, leading=23,
                              textColor=INK, spaceBefore=4, spaceAfter=8, keepWithNext=1),
    "h2":      ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=13, leading=17,
                              textColor=INK, spaceBefore=12, spaceAfter=5, keepWithNext=1),
    "body":    ParagraphStyle("body", fontName="Helvetica", fontSize=10.5, leading=15.5,
                              textColor=INK, spaceAfter=8, alignment=TA_LEFT),
    "caption": ParagraphStyle("caption", fontName="Helvetica-Oblique", fontSize=9, leading=12.5,
                              textColor=INK2, spaceBefore=5, spaceAfter=14),
    "step":    ParagraphStyle("step", fontName="Helvetica", fontSize=10.5, leading=15.5,
                              textColor=INK, leftIndent=16, spaceAfter=6,
                              bulletIndent=2, bulletFontName="Helvetica-Bold"),
    "notehead": ParagraphStyle("notehead", fontName="Helvetica-Bold", fontSize=10.5, leading=15,
                               textColor=colors.HexColor("#7A5210"), spaceAfter=3),
    "notebody": ParagraphStyle("notebody", fontName="Helvetica", fontSize=10, leading=14.5,
                               textColor=colors.HexColor("#7A5210")),
}


def shot(name, width_frac=1.0, max_h=None):
    """Place a screenshot scaled to the content width, preserving aspect."""
    path = os.path.join(SHOTS, name + ".png")
    iw, ih = PILImage.open(path).size
    w = CONTENT_W * width_frac
    h = w * ih / iw
    if max_h and h > max_h:
        h = max_h
        w = h * iw / ih
    img = Image(path, width=w, height=h)
    img.hAlign = "CENTER"
    return img


def figure(name, caption, width_frac=1.0, max_h=430):
    return KeepTogether([shot(name, width_frac, max_h), Paragraph(caption, S["caption"])])


def section(title, first_para):
    """A heading never sits alone at the foot of a page."""
    return KeepTogether([Paragraph(title, S["h1"]), Paragraph(first_para, S["body"])])


def note(head, body):
    inner = [[Paragraph(head, S["notehead"])], [Paragraph(body, S["notebody"])]]
    t = Table(inner, colWidths=[CONTENT_W - 18])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), HONEYBG),
        ("LEFTPADDING", (0, 0), (-1, -1), 11),
        ("RIGHTPADDING", (0, 0), (-1, -1), 11),
        ("TOPPADDING", (0, 0), (0, 0), 9),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 10),
        ("TOPPADDING", (0, 1), (-1, -1), 0),
        ("LINEBEFORE", (0, 0), (0, -1), 3, HONEY),
    ]))
    return KeepTogether([Spacer(1, 4), t, Spacer(1, 12)])


def steps(items):
    out = []
    for i, text in enumerate(items, 1):
        out.append(Paragraph(text, S["step"], bulletText=f"{i}."))
    return out


def mark(canvas, x, y, w, color):
    """The Bandeja mark — ball over a bandeja stroke — on its 120x100 grid,
    drawn as vectors. (x, y) is the bottom-left of the grid box."""
    k = w / 120.0
    X = lambda u: x + u * k
    Y = lambda v: y + (100 - v) * k
    canvas.setFillColor(color)
    canvas.setStrokeColor(color)
    canvas.circle(X(60), Y(38), 21 * k, stroke=0, fill=1)
    canvas.setLineWidth(12 * k)
    canvas.setLineCap(1)
    path = canvas.beginPath()
    path.moveTo(X(14), Y(44))
    # the quadratic Q60,90 106,44 as its exact cubic equivalent
    path.curveTo(X(44.667), Y(74.667), X(75.333), Y(74.667), X(106), Y(44))
    canvas.drawPath(path, stroke=1, fill=0)


def cover(canvas, doc):
    canvas.saveState()
    band = 118 * mm
    canvas.setFillColor(HEAD)
    canvas.rect(0, PAGE_H - band, PAGE_W, band, stroke=0, fill=1)
    w = 36 * mm
    mark(canvas, PAGE_W / 2 - w / 2, PAGE_H - 62 * mm, w, HONEY)
    canvas.setFillColor(PAPER)
    canvas.setFont("Helvetica-Bold", 34)
    word = "B A N D E J A"
    canvas.drawCentredString(PAGE_W / 2, PAGE_H - 80 * mm, word)
    canvas.setFillColor(MUTED)
    canvas.setFont("Helvetica", 11)
    canvas.drawCentredString(PAGE_W / 2, PAGE_H - 89 * mm, "by YLP Solutions")
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(INK2)
    canvas.drawCentredString(PAGE_W / 2, MARGIN - 9 * mm, "Bandeja · by YLP Solutions")
    canvas.restoreState()


def header_footer(canvas, doc):
    canvas.saveState()
    if doc.page > 1:
        canvas.setStrokeColor(LINE)
        canvas.setLineWidth(0.5)
        canvas.line(MARGIN, PAGE_H - MARGIN + 6 * mm, PAGE_W - MARGIN, PAGE_H - MARGIN + 6 * mm)
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(INK2)
        mark(canvas, MARGIN, PAGE_H - MARGIN + 7.2 * mm, 4.6 * mm, HONEY)
        canvas.drawString(MARGIN + 6.5 * mm, PAGE_H - MARGIN + 8 * mm, "Bandeja")
        canvas.drawRightString(PAGE_W - MARGIN, PAGE_H - MARGIN + 8 * mm, "Getting started")
        canvas.setFont("Helvetica", 9)
        canvas.drawCentredString(PAGE_W / 2, MARGIN - 9 * mm, str(doc.page))
    canvas.restoreState()


def P(text, style="body"):
    return Paragraph(text, S[style])


def pair(a, b, caption, frac=0.42, max_h=380):
    """Two screens side by side under one caption."""
    t = Table([[shot(a, frac, max_h), shot(b, frac, max_h)]], colWidths=[CONTENT_W / 2] * 2)
    t.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER"), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    return KeepTogether([t, P(caption, "caption")])


# The text follows build_pt.py chapter by chapter: change both together.
def build():
    doc = BaseDocTemplate(OUT, pagesize=A4,
                          leftMargin=MARGIN, rightMargin=MARGIN,
                          topMargin=MARGIN, bottomMargin=MARGIN,
                          title="Bandeja - Getting started",
                          author="YLP Solutions")
    frame = Frame(MARGIN, MARGIN, CONTENT_W, PAGE_H - 2 * MARGIN, id="body")
    cover_frame = Frame(MARGIN, MARGIN, CONTENT_W, PAGE_H - MARGIN - 128 * mm, id="cover")
    doc.addPageTemplates([PageTemplate(id="cover", frames=[cover_frame], onPage=cover),
                          PageTemplate(id="main", frames=[frame], onPage=header_footer)])
    f = []

    # ---------- cover ----------
    f.append(NextPageTemplate("main"))
    f.append(P("Getting started", "title"))
    f.append(P("A short guide to planning your academy's classes", "sub"))
    f.append(P("Bandeja exists to answer one question quickly: <b>where does this player fit?</b> It keeps your "
               "clubs, coaches, players and weekly classes in one place and, when somebody asks for lessons, tells "
               "you which classes suit them and why."))
    f.append(P("Every picture here is a real screen from Bandeja, with invented names. It takes about fifteen "
               "minutes to read, and you can set your academy up in about the same."))
    f.append(PageBreak())

    # ---------- 1. getting in ----------
    f.append(P("1. Getting in", "h1"))
    f.append(P("You receive an invitation by email. It has a link for choosing your own password; from then on you "
               "sign in with your email and that password."))
    f.extend(steps(["Open the invitation email and follow its link.",
                    "Choose a password. Nobody else sees it, including us.",
                    "Sign in. Your academy opens straight away."]))
    f.append(figure("signin", "The sign-in page. Until you sign in, this is all there is to see: no part of the "
                              "planner shows before Bandeja knows who you are.", 0.86, 320))
    f.append(note("One sign-in, and it decides which academy opens",
                  "Everyone uses the same address and the same sign-in page. What opens depends on who you are, so "
                  "you cannot land in another academy's schedule by accident, and nobody can land in yours. If you "
                  "work at two academies, the name at the top becomes a list for switching between them."))
    f.append(P("Your language", "h2"))
    f.append(P("Bandeja speaks Portuguese, Spanish, French and English. Your academy's language is set when we create "
               "it, and everyone in the academy sees the planner in it. Before you sign in, the page follows your "
               "browser, and the links at the bottom switch it. To change your academy's language, just ask us."))
    f.append(P("If the connection drops", "h2"))
    f.append(P("Phones lose their connection for a moment now and then. Bandeja tries again by itself; if there really "
               "is none, it says <b>No internet connection</b> and opens on its own when it is back."))

    # ---------- 2. home ----------
    f.append(PageBreak())
    f.append(P("2. Home", "h1"))
    f.append(P("The first screen: how the academy is doing today, and what needs you."))
    f.append(figure("home", "Home. The week's figures on top; below them today's classes, what needs attention and "
                            "the seats filled each day.", 1.0, 420))
    f.extend(steps([
        "<b>The figures</b> — seats filled, classes this week, players with a class and who is on the waiting list. "
        "Tap a figure to open its screen.",
        "<b>Today</b> — the day's classes, with the next one highlighted. The seat count turns green when a class is "
        "full and red when it is nearly empty.",
        "<b>Needs attention</b> — classes that could open from the waiting list, classes with one player or none, "
        "players without a class, minors with no consent on record. Each line has a <b>See</b> button that takes "
        "you to where it is fixed.",
        "<b>Seats filled by day</b> — one bar per weekday, to see at a glance where there is room.",
    ]))

    # ---------- 3. guided setup ----------
    f.append(P("3. Setting your academy up, with help", "h1"))
    f.append(P("A new academy opens on a card that offers to get it ready. The guided setup is five real "
               "steps, done on the real screens: a club, a coach, the players, the first class, and placing a player."))
    f.append(pair("home-empty", "onb-step",
                  "Left, Home in a new academy. Right, the first step: Bandeja opens the right screen and makes the "
                  "button to press blink.", 0.47, 260))
    f.append(P("Each step moves on by itself once it is done; there is no Next button. While you fill in a form, the "
               "guide steps aside. You can skip a step, or press <b>Finish later</b> and pick it up from Home "
               "whenever you like. Rather do it alone? The list below the card has the same steps."))
    f.append(note("Levels are the one thing worth getting right",
                  "Every recommendation rests on them. Before you enter your players, it is worth agreeing as a team "
                  "what each level means, so two coaches grade the same player the same way. Half levels are allowed."))
    f.append(P("Rather explore first? <b>Look around with a sample week</b> loads invented clubs, coaches, players and "
               "classes. It works only in an empty academy, so they never mix with your own."))

    # ---------- 4. calendar ----------
    f.append(PageBreak())
    f.append(P("4. Reading the calendar", "h1"))
    f.append(P("One week, the hours down the side, one column per day."))
    f.append(figure("calendar", "Your week at a glance. Colour is the level, height is the length, and the dots are the seats.", 1.0, 380))
    f.append(P("<b>Colour is the level</b>: greens for beginners, blues in the middle, purples and reds for the "
               "strongest. <b>Height is the length</b>: a 90-minute class is taller than a 60-minute one. <b>The dots "
               "are the seats</b>: filled ones are players, hollow ones are free. Two cards side by side are two "
               "classes at the same time on different courts."))
    f.append(pair("class-detail", "move",
                  "Tapping a class shows who is in it. <b>Move to…</b> offers only times that already work: a free "
                  "court and the coach available.", 0.42, 360))
    f.append(P("On a computer you can also drag a class on the calendar; if the new time does not work, it goes back and "
               "says why. After a move, <b>Undo</b> shows for a few seconds. The same happens when you delete a club, a "
               "coach, a player, a class, a request, a charge or a note."))
    f.append(figure("filters", "<b>Filters</b> show only what you are looking for: a range of levels, one coach, one "
                               "length, or only classes with seats.", 1.0, 300))

    # ---------- 5. creating a class ----------
    f.append(P("5. Creating a class", "h1"))
    f.append(P("A class is a weekly slot: club, coach, day and time, length, and the level it is aimed at. Seats follow "
               "the academy's rule, and you can change them for one class."))
    f.append(figure("new-class", "If something does not fit (courts taken, the coach in another class, a level above "
                                 "their certification), Bandeja says all of it at once before saving. You can save "
                                 "anyway, because sometimes you know something it does not.", 0.6, 400))

    # ---------- 6. placing a player ----------
    f.append(PageBreak())
    f.append(P("6. Placing a player", "h1"))
    f.append(P("This is what Bandeja is for. Somebody calls asking for lessons; instead of reading the whole timetable, "
               "you describe them once and Bandeja does the reading."))
    f.append(figure("place-form", "Name, level, club, how many classes a week, which days and between what hours.", 1.0, 280))
    f.append(figure("place-results", "The classes that fit, best first, each with a percentage and the reasons. Green "
                                     "counts in favour, orange against, and the reasons let you disagree with the "
                                     "number.", 1.0, 340))
    f.append(P("Press <b>Book</b>. If the player wanted two classes a week and only one fits, book that one and put the "
               "rest on the waiting list: Bandeja does not forget what they are still missing."))

    # ---------- 7. waiting list ----------
    f.append(P("7. The waiting list", "h1"))
    f.append(P("Anyone you could not place waits here. Bandeja suggests opening a class only when four things line up: "
               "enough players of compatible levels, a time they can all make, a free court, and a coach who is "
               "certified and available. Three out of four is not enough to suggest it."))
    f.append(figure("waitlist", "A suggested class, with the players it would be made of. One tap opens it and books "
                                "them in.", 1.0, 320))
    f.append(note("This is where the money is",
                  "A class that would never have formed is new revenue from players you already had. If you check only "
                  "one screen a week, check this one. Home tells you when there are classes to open."))

    f.append(P("Trial classes", "h2"))
    f.append(P("<b>New trial</b> books somebody into one session with a free seat at their level; the message with the "
               "day and time is ready to send. After the class, Home reminds you to answer: <b>Joining</b> gives them "
               "the weekly seat; <b>Not joining</b> lets you delete their details too."))
    f.append(figure("trials", "Who is waiting for an answer, who is still to come, and how many stayed in the last year.", 1.0, 170))

    # ---------- 8. attendance ----------
    f.append(PageBreak())
    f.append(P("8. Attendance and make-up classes", "h1"))
    f.append(P("The calendar shows a week with real dates; the arrows go forward and back. Open a class and mark each "
               "player: <b>Here</b>, <b>No-show</b> or <b>Excused</b>. <b>Everyone here</b> marks the rest in one tap. "
               "Coaches do it on their phone, for their own classes."))
    f.append(figure("session", "One day's session. Only that day changes: the weekly class stays as it is.", 0.55, 380))
    f.append(P("<b>Cancel this session</b> cancels only that day and can owe each player a make-up class. For holidays "
               "or building works use <b>Manage &gt; Closed days</b>, for one club or the whole academy."))
    f.append(P("<b>The coach can't make it?</b> In the same window, <b>Substitute coach</b> gives just that day to "
               "somebody else. The substitute sees the class and its players when they open Bandeja, until a week "
               "later, and can take attendance. <b>Message the players</b> already carries the name of whoever is "
               "giving the class."))
    f.append(figure("substitute", "Whoever is free comes first; the others say why they cannot.", 0.5, 170))
    f.append(figure("makeups", "On the waiting list, the classes owed and until when. <b>Find a session</b> shows the "
                               "sessions with a free seat at the player's level; one tap books it.", 1.0, 200))
    f.append(P("Whether an absence earns a make-up class, and for how many days, is decided in the academy's rules."))

    # ---------- 9. messages ----------
    f.append(PageBreak())
    f.append(P("9. Messaging the players", "h1"))
    f.append(P("Bandeja writes the message, but the academy sends it, from its own phone or email. You will find it in a "
               "class (<b>Message the players</b>), in a cancelled session, on a player's card and in the payments."))
    f.append(figure("messages", "One message per player, ready to open in WhatsApp or email, or to copy. A minor's goes to "
                                "their guardian.", 0.72, 380))
    f.extend(steps([
        "Add a line if you like: it goes into every message.",
        "Tap <b>WhatsApp</b> or <b>Email</b>. The message opens already written, and you can still change it.",
        "Send it. Bandeja marks the ones you have opened; it does not know whether they were sent.",
    ]))
    f.append(P("A player with no contact on record is in the list, but without WhatsApp or email. In <b>Manage &gt; "
               "Academy &gt; Edit</b> you set how to pay (it goes into the reminders) and the country code for phone "
               "numbers."))

    # ---------- 10. payments ----------
    f.append(PageBreak())
    f.append(P("10. Payments", "h1"))
    f.append(P("Say once what 1, 2, 3 or 4 classes a week cost, in the academy's rules. Every month, <b>Create the "
               "fees</b> works out each player's from the classes they are in. Doing it again never charges twice, and "
               "a player can have a monthly fee of their own. In the rules you can also let Bandeja create them on "
               "the 1st of each month, even with nobody signed in."))
    f.append(figure("payments", "The month: what should come in, what came in and what is missing. Overdue comes first, "
                                "in red.", 1.0, 360))
    f.extend(steps([
        "<b>Record payment</b> asks how much, how and when. Made a mistake? <b>Undo</b> takes it back.",
        "<b>Remind overdue</b> writes a reminder for each one, with how to pay.",
        "<b>Other charge</b> is for a tournament, a racket, a private lesson.",
        "<b>Export CSV</b> saves the month as a spreadsheet, for your accountant.",
    ]))
    f.append(P("Whatever is unpaid from other months, however old, shows in a notice at the top. Bandeja does not take "
               "the money: it records what you agreed and what you received. Only the owner and the coordinator see "
               "payments."))
    f.append(PageBreak())
    f.append(P("Invoices", "h2"))
    f.append(P("Invoices are made by the academy's own certified invoicing app, never by Bandeja. The owner connects it "
               "once, in <b>Payments &gt; Connect</b>, by signing in on the app's own page, and chooses the VAT: ask your "
               "accountant which one applies. InvoiceXpress works today. An app that Bandeja does not know is refused."))
    f.append(P("From then on every payment gets its own invoice, a few seconds later, or within minutes if you have "
               "already closed the planner. The "
               "invoice button on a fee shows it, opens it, or says why it was not issued."))
    f.append(figure("invoices", "The invoice of one payment, with its number.", .62, 200))
    f.append(P("An invoice cannot be edited or deleted. <b>Undo</b> on a payment that has one warns you first and issues "
               "a credit note. The tax number and the name to invoice are on the player's form; without a name, an "
               "under-18's goes to the guardian. With no app connected, payments are recorded as always, without "
               "invoices."))
    f.append(PageBreak())
    f.append(P("Part payments and who owes", "h2"))
    f.append(P("A payment can cover several fees at once, or part of one: tick what it is for and write the amount. "
               "If it does not reach, the oldest is paid first and the rest stays unpaid. <b>Who owes</b> adds up every "
               "month for each player, and puts brothers and sisters with the same contact together. To take back a part "
               "payment, tap the pencil on the charge."))
    f.append(figure("pay-part", "One payment for everything a player owes, or only part of it.", .62, 260))
    f.append(P("Class packs", "h2"))
    f.append(P("<b>+ Pack</b> sells a number of classes together, such as 10. Each class marked as attended takes one "
               "off, and Home warns when one or none is left. The price is a charge like any other. While the pack runs "
               "the player gets no monthly fee; <b>End</b> goes back to it. Whether a no-show uses a class is in the "
               "academy's rules."))
    f.append(figure("packs", "<b>Packs</b> shows how many classes each player has left.", 1.0, 170))
    f.append(PageBreak())
    f.append(P("Coach hours and pay", "h2"))
    f.append(P("<b>Manage &gt; Coach hours</b> shows what each coach gave in each month. Cancelled sessions do not count, "
               "and a substitute's count for whoever gave them. Changing or deleting a class does not alter the hours "
               "already given. <b>Export CSV</b> saves one line per session."))
    f.append(P("<b>Set rate</b> gives a coach a price per hour, for every month or from one month on: a raise does not "
               "change the months before. Bandeja then shows what each is owed, and <b>Pay</b> records what you paid. "
               "The money itself you send your usual way."))
    f.append(figure("coach-hours", "<b>Sessions</b> shows each day, and where attendance was not taken.", 1.0, 260))

    f.append(PageBreak())
    f.append(P("Monthly summary", "h2"))
    f.append(P("<b>Manage &gt; Monthly summary</b> has the month on one page, next to the one before: classes given, "
               "attendance, seats filled, who joined and who left, and money. <b>Print or save as PDF</b> gets it "
               "ready for a meeting. Seats, joining and leaving are counted from the day Bandeja began keeping them."))
    f.append(figure("summary", "“Received” is what was paid in that month, whatever month it was for.", 1.0, 330))

    # ---------- 11. player card ----------
    f.append(PageBreak())
    f.append(P("11. The player card", "h1"))
    f.append(P("Tap a player's name, on any screen, to open their card: everything you need when a parent asks how it is "
               "going."))
    f.append(figure("player-card", "Classes, attendance over the last 12 months, make-ups, payments, level history and "
                                   "notes. One square per session: green came, orange excused, red no-show.", 0.62, 470))
    f.append(P("<b>The level</b> is recorded by itself whenever it changes, with the date and who changed it. <b>Notes</b> "
               "belong to the team: a coach writes them about their own players and deletes only the ones they wrote. "
               "Viewers do not see them, and a coach does not see payments."))
    f.append(P("<b>Pause this player</b> is for someone injured or away: give the first and last day. The weekly seat stays "
               "theirs, but on those days somebody else can use it, and the days are taken off the monthly fee. "
               "<b>Manage &gt; Players</b> shows who is paused; <b>Back today</b> ends it."))

    # ---------- 12. players and data protection ----------
    f.append(PageBreak())
    f.append(P("12. Players and data protection", "h1"))
    f.append(figure("manage-players", "Players sorted by level. <b>&lt;18</b> marks minors; <b>no consent</b>, those "
                                      "who do not have it on record yet.", 1.0, 260))
    f.append(P("For a player under 18, tick <b>Under 18</b>: Bandeja then asks for the guardian's name and contact, and "
               "does not save without them. When you have consent to handle the player's data (for a minor, given by "
               "the guardian), tick it and say how it was given."))
    f.append(figure("player-minor", "Bandeja records by itself when and by whom the consent was entered. Keep the signed "
                                    "form: that is the one that counts.", 0.58, 420))
    f.append(P("Bandeja does not keep history for ever either: attendance, closed days, finished make-ups and the activity "
               "log are deleted after 24 months, or whatever period you choose in the academy's rules. Players, notes, "
               "levels and payments stay until you delete them."))
    f.append(note("During the trial period",
                  "Use initials or invented names instead of real players, minors above all, until the data protection "
                  "agreement is signed. Bandeja works exactly the same way."))

    # ---------- 13. coaches and roles ----------
    f.append(PageBreak())
    f.append(P("13. Coaches, and who sees what", "h1"))
    f.append(P("Everyone in the academy has a role:"))
    f.extend(steps([
        "<b>Owner</b> and <b>coordinator</b> — see and change everything.",
        "<b>Coach</b> — sees only their own classes and the players in them, with the guardian's contact in case it is "
        "needed on court. Takes attendance and writes notes; does not see payments, the waiting list or the rest of "
        "the academy.",
        "<b>Viewer</b> — sees the week, without contacts or guardian details, and changes nothing.",
    ]))
    f.append(figure("coach-email", "For a coach to see their classes, put the email they sign in with on their record. "
                                   "Ask us to invite them with that email.", 0.58, 330))

    # ---------- 14. rules ----------
    f.append(PageBreak())
    f.append(P("14. Your way", "h1"))
    f.append(P("Academies do not agree about any of this, so the rules are yours, in <b>Manage &gt; Academy &gt; "
               "Edit</b>. Change them and every recommendation changes with them."))
    f.append(figure("rules", "Level scale, tolerance, players per class, lengths, and up to what level each coach grade "
                             "may teach.", 0.58, 420))
    f.append(P("<b>Level tolerance</b> is the one to think about. At 1, a level 5 player is offered classes at 4, 5 and "
               "6. At 0, only at 5: tighter groups, which fill more slowly. At 2 they fill quickly and play with a "
               "wider spread."))
    f.append(P("Court and coach hours", "h2"))
    f.append(P("If you only have the courts at certain times, say so in <b>Manage &gt; Clubs</b>: for example, 3 courts on "
               "Tuesday and Thursday, from 18:00 to 22:00. <b>Manage &gt; Coaches</b> does the same with the hours each "
               "one works. With no hours set, every court and coach counts as available all week."))
    f.append(figure("court-hours", "Bandeja stops suggesting classes outside those hours, and the calendar stripes them. "
                                   "Classes you already have do not change: any left outside show on <b>Home</b>, for "
                                   "you to decide.", 0.58, 290))
    f.append(P("The calendar shows 08:00 to 22:00 and stretches by itself when the club has a class or a court earlier or "
               "later. For a court open until midnight, put 00:00 as the end."))

    # ---------- 15. phone ----------
    f.append(P("15. On a phone", "h1"))
    f.append(P("The same address works on a phone, with the week one day at a time and the tabs at the bottom."))
    f.append(pair("mobile", "mobile-waitlist",
                  "Left, the day: tap a day along the top, or a class to see who is in it. Right, the waiting list, "
                  "with each request on a card.", 0.4, 255))
    f.append(P("<b>To my phone</b>, in the Calendar, saves the next 12 weeks of classes as a file. Open it and the phone "
               "offers to put them in its calendar. It is a copy: if a class changes, add it again."))

    # ---------- 16. what we would like to know ----------
    f.append(P("16. What we would like to know", "h1"))
    f.append(P("You are among the first academies to use Bandeja, and the point of the trial is to find out where it does "
               "not fit. Anything is useful, but above all:"))
    f.extend(steps([
        "<b>Does Home help?</b> Does it tell you straight away what needs you?",
        "<b>Is placing a player quicker?</b> Time it once against your current way.",
        "<b>Did the recommendations make sense?</b> If you disagreed with one, tell us which and why. It is the most "
        "valuable thing you can tell us.",
        "<b>Did the waiting list find you a class you would have missed?</b>",
    ]))
    f.append(note("Something looks wrong?",
                  "If a change is not saved, Bandeja says so in a red bar at the top rather than failing quietly; a "
                  "screenshot of it is the most useful thing you can send us. <b>Manage &gt; Academy &gt; Send "
                  "feedback</b> reaches us from anywhere in the app."))

    doc.build(f)
    print("built:", OUT)


if __name__ == "__main__":
    build()
