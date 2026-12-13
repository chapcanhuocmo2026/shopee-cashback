/**
 * Chay bot Telegram (long polling) ma KHONG BAO GIO lam sap process (2026-12-13).
 *
 * Su co that 11/12/2026 23:22 VN (instance A): `telegramBot.launch()` goi khong `.catch()`, `getMe` bi
 * ETIMEDOUT luc container vua khoi dong -> unhandled rejection -> CA process chet (kem 4 tai khoan Zalo phai dang
 * nhap lai). Telegraf con co 2 duong khac lam promise cua launch() bi tu choi giua chung: loi trong handler (bo xu
 * ly loi mac dinh cua telegraf NEM lai loi - nay da chan bang bot.catch trong bot.ts) va loi 401/409 cua getUpdates.
 * Loi mang khi dang polling thi telegraf tu thu lai, khong toi day.
 *
 * Hanh vi: launch loi hoac polling tu dung -> log, cho theo `retryDelaysMs` roi khoi dong lai. Qua duoc getMe
 * (onLaunch) thi bo dem cho ve muc dau. Token sai (401) -> dung han (thu lai chi spam API Telegram). Telegram la kenh
 * phu: no hong thi Zalo + web van phai chay.
 */

export interface LaunchableTelegramBot {
  launch(onLaunch?: () => void): Promise<void>;
  stop(reason?: string): void;
}

export interface TelegramRunnerOptions {
  /** Cho giua cac lan khoi dong lai; het mang thi giu muc cuoi. */
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export interface TelegramRunner {
  stop(reason: string): void;
  /** Xong khi vong chay dung han (da stop, hoac token sai). */
  done: Promise<void>;
}

export const TELEGRAM_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    // Khong giu process song chi vi dang cho thu lai Telegram.
    timer.unref?.();
  });
}

function telegramErrorCode(err: unknown): number | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "number" ? code : null;
}

export function runTelegramBot(bot: LaunchableTelegramBot, options: TelegramRunnerOptions = {}): TelegramRunner {
  const delays = options.retryDelaysMs ?? TELEGRAM_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  const log = options.log ?? ((message: string) => console.warn(message));
  let stopped = false;

  async function loop(): Promise<void> {
    let attempt = 0;
    while (!stopped) {
      try {
        await bot.launch(() => {
          attempt = 0;
          console.log("[telegram] Bot dang chay (long polling)");
        });
        if (stopped) return;
        log("[telegram] Polling tu dung bat thuong - se khoi dong lai.");
      } catch (err) {
        if (stopped) return;
        if (telegramErrorCode(err) === 401) {
          log("[telegram] TELEGRAM_BOT_TOKEN sai hoac bi thu hoi (401) - TAT bot Telegram, Zalo + web van chay.");
          return;
        }
        log(`[telegram] Khoi dong/polling loi (lan ${attempt + 1}): ${(err as Error).message} - se thu lai.`);
      }
      const delay = delays[Math.min(attempt, delays.length - 1)] ?? 0;
      attempt += 1;
      await sleep(delay);
    }
  }

  const done = loop();
  return {
    done,
    stop(reason: string): void {
      stopped = true;
      try {
        bot.stop(reason);
      } catch {
        // Telegraf nem "Bot is not running!" khi launch chua toi duoc polling - shutdown khong duoc vo vi chuyen nay.
      }
    },
  };
}
