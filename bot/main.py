import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

import asyncpg
from aiogram import Bot, Dispatcher
from aiogram.filters import CommandStart
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, Message, WebAppInfo
from aiogram.utils.web_app import safe_parse_webapp_init_data
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

BASE = Path(__file__).parent
WEBAPP = BASE.parent / "webapp"
QUESTIONS = json.loads((BASE / "questions.json").read_text(encoding="utf-8"))

LEVEL_QUESTIONS = json.loads((BASE / "level_questions.json").read_text(encoding="utf-8"))
LEVELS = ["Boshlang'ich", "O'rta", "Yuqori"]

BOT_TOKEN = os.getenv("BOT_TOKEN")
ADMIN_CHAT_ID = os.getenv("ADMIN_CHAT_ID")
DATABASE_URL = os.getenv("DATABASE_URL")
DOMAIN = os.getenv("RAILWAY_PUBLIC_DOMAIN")
WEBAPP_URL = os.getenv("WEBAPP_URL") or (f"https://{DOMAIN}" if DOMAIN else None)

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("iqro")
dp = Dispatcher()


@dp.message(CommandStart())
async def start(message: Message):
    if not WEBAPP_URL:
        await message.answer("Test sahifasi hali sozlanmagan.")
        return
    keyboard = InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text="Testni boshlash", web_app=WebAppInfo(url=WEBAPP_URL))
    ]])
    await message.answer("Assalomu alaykum! Darajangizni aniqlash uchun testni boshlang.",
                         reply_markup=keyboard)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.db = None
    if DATABASE_URL:
        app.state.db = await asyncpg.create_pool(DATABASE_URL)
        await app.state.db.execute("""
            CREATE TABLE IF NOT EXISTS results (
                id SERIAL PRIMARY KEY,
                telegram_id BIGINT NOT NULL,
                first_name TEXT NOT NULL,
                last_name TEXT NOT NULL,
                phone TEXT NOT NULL,
                subject TEXT NOT NULL,
                score INT NOT NULL,
                total INT NOT NULL,
                level TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )""")
    bot = polling = None
    if BOT_TOKEN:
        bot = Bot(BOT_TOKEN)
        polling = asyncio.create_task(dp.start_polling(bot, handle_signals=False))
        polling.add_done_callback(
            lambda t: not t.cancelled() and t.exception() and log.error("Bot to'xtadi: %s", t.exception()))
    else:
        log.warning("BOT_TOKEN yo'q: faqat test sahifasi ishlaydi")
    app.state.bot = bot
    yield
    if polling:
        polling.cancel()
        await asyncio.gather(polling, return_exceptions=True)
        await bot.session.close()
    if app.state.db:
        await app.state.db.close()


app = FastAPI(lifespan=lifespan)


@app.api_route("/", methods=["GET", "HEAD"])
def index():
    return FileResponse(WEBAPP / "index.html")


@app.get("/app.js")
def script():
    return FileResponse(WEBAPP / "app.js", media_type="text/javascript")


def find_questions(subject: str, level: str | None):
    """level berilmasa daraja aniqlash testi, berilsa shu darajaga mos test."""
    if level:
        return LEVEL_QUESTIONS.get(subject, {}).get(level)
    return QUESTIONS.get(subject)


@app.get("/api/questions")
def questions(subject: str, level: str | None = None):
    items = find_questions(subject, level)
    if not items:
        raise HTTPException(404, "Bu fan bo'yicha savollar hali yo'q")
    # To'g'ri javoblar brauzerga yuborilmaydi.
    return [{"q": item["q"], "options": item["options"]} for item in items]


class Submission(BaseModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    phone: str = Field(min_length=7, max_length=30)
    subject: str
    answers: list[int]
    level: str | None = None
    init_data: str = ""


def grade(data: Submission):
    items = find_questions(data.subject, data.level)
    if not items or len(data.answers) != len(items):
        raise HTTPException(400, "Barcha savollarga javob bering")
    score = sum(a == item["answer"] for a, item in zip(data.answers, items))
    percent = score * 100 // len(items)
    if data.level:
        # Darajaga mos testda: 75%+ bo'lsa yuqoriga, 40% dan past bo'lsa pastga.
        step = 1 if percent >= 75 else -1 if percent < 40 else 0
        level = LEVELS[max(0, min(LEVELS.index(data.level) + step, len(LEVELS) - 1))]
    else:
        level = LEVELS[0 if percent < 40 else 1 if percent < 75 else 2]
    return items, score, level


@app.post("/api/submit")
def submit(data: Submission):
    """Natijani faqat foydalanuvchiga ko'rsatadi, hech qayerga yubormaydi."""
    items, score, level = grade(data)
    review = [{"correct": a == item["answer"], "right_answer": item["options"][item["answer"]]}
              for a, item in zip(data.answers, items)]
    return {"score": score, "total": len(items), "level": level, "review": review}


@app.post("/api/send")
async def send(data: Submission):
    """Foydalanuvchi o'zi xohlaganda natijani adminga yuboradi."""
    items, score, level = grade(data)
    user = None
    if BOT_TOKEN and data.init_data:
        try:
            user = safe_parse_webapp_init_data(BOT_TOKEN, data.init_data).user
        except ValueError:
            log.warning("Noto'g'ri init_data")
    if not user:
        raise HTTPException(403, "Yuborish uchun testni Telegram bot orqali oching")
    if not ADMIN_CHAT_ID and not app.state.db:
        raise HTTPException(503, "Admin hali sozlanmagan")
    if app.state.db:
        await app.state.db.execute(
            "INSERT INTO results (telegram_id, first_name, last_name, phone, subject, score, total, level)"
            " VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            user.id, data.first_name, data.last_name, data.phone, data.subject, score, len(items), level)
    if ADMIN_CHAT_ID:
        try:
            await app.state.bot.send_message(ADMIN_CHAT_ID, (
                f"Yangi natija\n{data.first_name} {data.last_name}\n{data.phone}\n"
                f"{data.subject}: {score}/{len(items)} ({level})"
                + (f"\nTest darajasi: {data.level}" if data.level else "")))
        except Exception:
            log.exception("Adminga yuborib bo'lmadi")
            raise HTTPException(502, "Yuborib bo'lmadi, qayta urinib ko'ring")
    return {"sent": True}
