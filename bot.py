#!/usr/bin/env python3
"""
Telegram-бот для «Карманного трекера расходов» (ЛР 2.7).
Работает на стандартной библиотеке Python — без сторонних зависимостей (pip не нужен).

Возможности:
- Нижняя клавиатура (ReplyKeyboard):
    • «Открыть трекер» (WebApp с поддержкой приёма сводки tg.sendData)
    • «Лимиты» / «История» (открывают Mini App сразу на нужной вкладке ?tab=...)
    • «Напоминание о тратах» (вкл/выкл ежедневного уведомления)
    • «Предложить идею» (пересылает сообщение разработчику в ADMIN_CHAT_ID)
- Инлайн-меню под /start:
    • «Запустить трекер»
    • «Лимиты» · «История» · «Настройки»
    • «Предложить идею разработчику»
- Приём сводки из кнопки «Сводка» внутри Mini App (web_app_data).
- Команда /id — показывает ваш chat_id для настройки ADMIN_CHAT_ID.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
DATA_FILE = BASE_DIR / "bot_data.json"


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env(BASE_DIR / ".env")

BOT_TOKEN = os.environ.get("BOT_TOKEN", "").strip()
ADMIN_CHAT_ID = os.environ.get("ADMIN_CHAT_ID", "").strip()
WEB_APP_URL = os.environ.get(
    "WEB_APP_URL", "https://refus5.github.io/pocket-expense-tracker/"
).rstrip("/") + "/"
REMINDER_HOUR = int(os.environ.get("REMINDER_HOUR", "21"))
REMINDER_MINUTE = int(os.environ.get("REMINDER_MINUTE", "0"))

if not BOT_TOKEN:
    raise SystemExit(
        "Ошибка: не задан BOT_TOKEN.\n"
        "Скопируй .env.example в .env и укажи токен от @BotFather."
    )

API_BASE = f"https://api.telegram.org/bot{BOT_TOKEN}"

BTN_OPEN = "Открыть трекер"
BTN_LIMITS = "Лимиты"
BTN_HISTORY = "История"
BTN_REMINDER = "Напоминание о тратах"
BTN_FEEDBACK = "Предложить идею"

waiting_feedback: set[int] = set()
data_lock = threading.Lock()


def load_data() -> dict[str, Any]:
    if not DATA_FILE.exists():
        return {"reminders": {}, "last_sent": {}}
    try:
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {"reminders": {}, "last_sent": {}}


def save_data(data: dict[str, Any]) -> None:
    with data_lock:
        DATA_FILE.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )


def api_call(method: str, payload: dict[str, Any] | None = None, timeout: int = 35) -> dict[str, Any]:
    url = f"{API_BASE}/{method}"
    body = json.dumps(payload or {}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        text = err.read().decode("utf-8", errors="ignore")
        print(f"[API ERROR] {method}: HTTP {err.code} {text}")
        return {"ok": False}
    except Exception as err:
        print(f"[NET ERROR] {method}: {err}")
        return {"ok": False}


def tab_url(tab: str | None = None) -> str:
    return f"{WEB_APP_URL}?tab={tab}" if tab else WEB_APP_URL


def reply_keyboard() -> dict[str, Any]:
    return {
        "keyboard": [
            [{"text": BTN_OPEN, "web_app": {"url": tab_url()}}],
            [
                {"text": BTN_LIMITS, "web_app": {"url": tab_url("limits")}},
                {"text": BTN_HISTORY, "web_app": {"url": tab_url("history")}},
            ],
            [{"text": BTN_REMINDER}, {"text": BTN_FEEDBACK}],
        ],
        "resize_keyboard": True,
        "is_persistent": True,
    }


def start_inline_keyboard() -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [{"text": "Запустить трекер", "web_app": {"url": tab_url()}}],
            [
                {"text": "Лимиты", "web_app": {"url": tab_url("limits")}},
                {"text": "История", "web_app": {"url": tab_url("history")}},
                {"text": "Настройки", "web_app": {"url": tab_url("settings")}},
            ],
            [{"text": "Предложить идею разработчику", "callback_data": "feedback"}],
        ]
    }


def send_message(chat_id: int | str, text: str, reply_markup: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {
        "chat_id": chat_id,
        "text": text,
        "parse_mode": "HTML",
    }
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup
    api_call("sendMessage", payload, timeout=15)


def format_num(val: Any) -> str:
    try:
        n = float(val)
        return f"{n:,.2f}".replace(",", " ").replace(".00", "")
    except Exception:
        return str(val)


def handle_web_app_data(chat_id: int, raw: str) -> None:
    try:
        d = json.loads(raw)
    except Exception:
        send_message(chat_id, "Получены данные из трекера, но не удалось их прочитать.")
        return

    cur = d.get("currency", "₽")
    period = d.get("period", "Текущий период")
    balance = format_num(d.get("balance", 0))
    income = format_num(d.get("income", 0))
    expense = format_num(d.get("expense", 0))
    budget = format_num(d.get("budget", 0))
    count = d.get("count", 0)

    msg = (
        f"<b>Сводка за период ({period})</b>\n\n"
        f"Баланс: <b>{balance} {cur}</b>\n"
        f"Доходы: +{income} {cur}\n"
        f"Расходы: −{expense} {cur}\n"
        f"Лимит периода: {budget} {cur}\n"
        f"Всего операций: {count}"
    )
    send_message(chat_id, msg, reply_markup=reply_keyboard())


def toggle_reminder(chat_id: int) -> None:
    data = load_data()
    key = str(chat_id)
    enabled = not bool(data.get("reminders", {}).get(key, False))
    data.setdefault("reminders", {})[key] = enabled
    save_data(data)

    hhmm = f"{REMINDER_HOUR:02d}:{REMINDER_MINUTE:02d}"
    if enabled:
        send_message(
            chat_id,
            f"Напоминания <b>включены</b>.\nБуду писать каждый день в <b>{hhmm}</b>, чтобы ты не забывал вносить траты.",
            reply_markup=reply_keyboard(),
        )
    else:
        send_message(
            chat_id,
            "Напоминания <b>отключены</b>.",
            reply_markup=reply_keyboard(),
        )


def prompt_feedback(chat_id: int) -> None:
    waiting_feedback.add(chat_id)
    send_message(
        chat_id,
        "Напиши свою идею, пожелание или сообщение об ошибке следующим сообщением.\n"
        "Чтобы отменить — отправь /cancel.",
    )


def forward_feedback(message: dict[str, Any]) -> None:
    chat_id = message["chat"]["id"]
    user = message.get("from", {})
    name = " ".join(
        p for p in [user.get("first_name", ""), user.get("last_name", "")] if p
    ).strip() or "Без имени"
    username = f"@{user['username']}" if user.get("username") else "без username"
    uid = user.get("id", chat_id)
    text = message.get("text", "").strip()

    if not text:
        send_message(chat_id, "Пожалуйста, отправь предложение текстом.")
        return

    waiting_feedback.discard(chat_id)

    if ADMIN_CHAT_ID:
        admin_text = (
            f"<b>Новое предложение для трекера</b>\n\n"
            f"От: {name} ({username}, id: <code>{uid}</code>)\n\n"
            f"{text}"
        )
        send_message(ADMIN_CHAT_ID, admin_text)
        send_message(
            chat_id,
            "Спасибо! Твоё предложение отправлено разработчику.",
            reply_markup=reply_keyboard(),
        )
    else:
        print(f"[FEEDBACK] from {name} ({username}, {uid}): {text}")
        send_message(
            chat_id,
            "Спасибо! Предложение записано (в .env пока не указан ADMIN_CHAT_ID для пересылки в личку).",
            reply_markup=reply_keyboard(),
        )


def handle_message(message: dict[str, Any]) -> None:
    chat_id = message["chat"]["id"]

    if "web_app_data" in message:
        handle_web_app_data(chat_id, message["web_app_data"].get("data", ""))
        return

    text = (message.get("text") or "").strip()

    if text == "/cancel":
        if chat_id in waiting_feedback:
            waiting_feedback.discard(chat_id)
            send_message(chat_id, "Отменено.", reply_markup=reply_keyboard())
        return

    if text == "/id":
        send_message(chat_id, f"Твой chat_id: <code>{chat_id}</code>")
        return

    if chat_id in waiting_feedback and not text.startswith("/"):
        forward_feedback(message)
        return

    if text == "/start":
        waiting_feedback.discard(chat_id)
        send_message(
            chat_id,
            "Привет! Это <b>Карманный трекер расходов</b>.\n\n"
            "Открывай приложение кнопками ниже — можно сразу перейти в лимиты, "
            "историю или настройки, включить вечернее напоминание или предложить идею разработчику.",
            reply_markup=start_inline_keyboard(),
        )
        send_message(
            chat_id,
            "Быстрые кнопки закреплены внизу экрана.",
            reply_markup=reply_keyboard(),
        )
        return

    if text == BTN_REMINDER:
        toggle_reminder(chat_id)
        return

    if text == BTN_FEEDBACK:
        prompt_feedback(chat_id)
        return

    send_message(
        chat_id,
        "Используй кнопки меню ниже, чтобы открыть трекер или отправить идею.",
        reply_markup=reply_keyboard(),
    )


def handle_callback(callback: dict[str, Any]) -> None:
    cb_id = callback.get("id")
    data = callback.get("data", "")
    chat_id = callback.get("message", {}).get("chat", {}).get("id")
    if cb_id:
        api_call("answerCallbackQuery", {"callback_query_id": cb_id}, timeout=10)
    if data == "feedback" and chat_id:
        prompt_feedback(chat_id)


def reminder_loop() -> None:
    while True:
        try:
            now = dt.datetime.now()
            if now.hour == REMINDER_HOUR and now.minute == REMINDER_MINUTE:
                today = now.strftime("%Y-%m-%d")
                data = load_data()
                reminders = data.get("reminders", {})
                last_sent = data.setdefault("last_sent", {})
                changed = False
                for chat_id_str, enabled in reminders.items():
                    if enabled and last_sent.get(chat_id_str) != today:
                        send_message(
                            int(chat_id_str),
                            "Вечернее напоминание: не забудь записать сегодняшние траты!",
                            reply_markup={
                                "inline_keyboard": [
                                    [{"text": "Открыть трекер", "web_app": {"url": tab_url()}}]
                                ]
                            },
                        )
                        last_sent[chat_id_str] = today
                        changed = True
                if changed:
                    save_data(data)
        except Exception as err:
            print(f"[REMINDER ERROR] {err}")
        time.sleep(25)


def main() -> None:
    print(f"Бот запущен. WEB_APP_URL={WEB_APP_URL}")
    t = threading.Thread(target=reminder_loop, daemon=True)
    t.start()

    offset = 0
    while True:
        res = api_call(
            "getUpdates",
            {"offset": offset, "timeout": 25, "allowed_updates": ["message", "callback_query"]},
            timeout=35,
        )
        if not res.get("ok"):
            time.sleep(3)
            continue

        for upd in res.get("result", []):
            offset = upd["update_id"] + 1
            if "message" in upd:
                handle_message(upd["message"])
            elif "callback_query" in upd:
                handle_callback(upd["callback_query"])


if __name__ == "__main__":
    main()
