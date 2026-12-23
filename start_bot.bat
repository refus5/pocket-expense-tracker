@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".env" (
  echo [!] Файл .env не найден. Скопируй .env.example в .env и укажи BOT_TOKEN.
  pause
  exit /b 1
)
echo Запуск Telegram-бота...
python bot.py
pause
