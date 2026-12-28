"""Telegram bildirimi. TELEGRAM_BOT_TOKEN ve TELEGRAM_CHAT_ID yoksa kapalıdır.

Kurulum: python -m app.notify  -> sohbet kimliğini gösterir; ikisi de girilmişse deneme mesajı gönderir.
"""
import os

import requests

TOKEN, CHAT = os.getenv("TELEGRAM_BOT_TOKEN", "").strip(), os.getenv("TELEGRAM_CHAT_ID", "").strip()
enabled = bool(TOKEN and CHAT)


def _call(method, **body):
    """Telegram yanıtı; hatada None. İstek adresi anahtarı içerdiği için istisna metni yazdırılmaz."""
    try:
        r = requests.post(f"https://api.telegram.org/bot{TOKEN}/{method}", json=body, timeout=15)
        j = r.json()
    except (requests.RequestException, ValueError) as e:
        print(f"Telegram'a ulaşılamadı: {type(e).__name__}")
        return None
    if not j.get("ok"):
        print(f"Telegram reddetti: {j.get('description')}")
        return None
    return j["result"]


def send(text):
    """True: Telegram mesajı kabul etti."""
    return _call("sendMessage", chat_id=CHAT, text=text) is not None


if __name__ == "__main__":
    if not TOKEN:
        print("TELEGRAM_BOT_TOKEN girilmemiş (.env)")
    elif not CHAT:
        chats = {u["message"]["chat"]["id"] for u in _call("getUpdates") or [] if "message" in u}
        print("TELEGRAM_CHAT_ID:", *chats or ["bulunamadı; önce Telegram'da bota bir mesaj yazın, sonra yeniden deneyin"])
    else:
        print("Deneme mesajı gönderildi" if send("Smart Greenhouse: notifications are working.") else "Gönderilemedi")
