import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      discordWebhookUrl,
      telegramBotToken,
      telegramChatId,
      position,
    } = body;

    if (!position) {
      return NextResponse.json(
        { ok: false, error: "Missing position payload" },
        { status: 400 }
      );
    }

    const textSummary =
      `🚨 *REAL LIQUIDATION SNIPER ALERT*\n` +
      `• *Pair:* ${position.symbol} (${position.direction})\n` +
      `• *Position Size:* $${Number(position.notionalValue || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}\n` +
      `• *Mark Price:* $${Number(position.markPrice || 0).toFixed(4)}\n` +
      `• *Liq. Price:* $${Number(position.liqPrice || 0).toFixed(4)}\n` +
      `• *Distance:* ${Number(position.distancePct || 0).toFixed(2)}%\n` +
      `• *Account:* \`${position.accountId}\``;

    const results: string[] = [];

    if (discordWebhookUrl && discordWebhookUrl.startsWith("https://")) {
      const discordRes = await fetch(discordWebhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "REAL Liquidation Sniper",
          embeds: [
            {
              title: `🎯 Liquidation Cluster Alert — ${position.symbol}`,
              color: position.direction === "Long" ? 0x25e58d : 0xff2b54,
              fields: [
                {
                  name: "Direction",
                  value: `${position.direction} (${Number(position.effectiveLeverage || 5).toFixed(1)}x)`,
                  inline: true,
                },
                {
                  name: "Notional Value",
                  value: `$${Number(position.notionalValue || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`,
                  inline: true,
                },
                {
                  name: "Distance to Liq",
                  value: `${Number(position.distancePct || 0).toFixed(2)}%`,
                  inline: true,
                },
                {
                  name: "Mark Price",
                  value: `$${Number(position.markPrice || 0).toFixed(4)}`,
                  inline: true,
                },
                {
                  name: "Liquidation Price",
                  value: `$${Number(position.liqPrice || 0).toFixed(4)}`,
                  inline: true,
                },
                {
                  name: "Account ID",
                  value: `\`${String(position.accountId || "").slice(0, 14)}...\``,
                  inline: false,
                },
              ],
              timestamp: new Date().toISOString(),
            },
          ],
        }),
      });
      if (!discordRes.ok) {
        throw new Error(`Discord webhook HTTP ${discordRes.status}`);
      }
      results.push("Discord");
    }

    if (telegramBotToken && telegramChatId) {
      const tgUrl = `https://api.telegram.org/bot${encodeURIComponent(
        telegramBotToken
      )}/sendMessage`;
      const tgRes = await fetch(tgUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: telegramChatId,
          text: textSummary,
          parse_mode: "Markdown",
        }),
      });
      if (!tgRes.ok) {
        throw new Error(`Telegram API HTTP ${tgRes.status}`);
      }
      results.push("Telegram");
    }

    return NextResponse.json({
      ok: true,
      deliveredTo: results.length > 0 ? results : ["Local Sniper Feed"],
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Webhook dispatch failed" },
      { status: 500 }
    );
  }
}

