import { NextRequest, NextResponse } from "next/server";

const DISCORD_WEBHOOK_RE =
  /^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_\-]+$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const webhookUrl = String(body?.webhookUrl || "").trim();
    if (!DISCORD_WEBHOOK_RE.test(webhookUrl)) {
      return NextResponse.json(
        { error: "Invalid Discord webhook URL. Must start with https://discord.com/api/webhooks/..." },
        { status: 400 }
      );
    }

    const title = String(body?.title || "REAL Trader Alert").slice(0, 200);
    const description = String(body?.description || "").slice(0, 1500);
    const color = typeof body?.color === "number" ? body.color : 0x25e58d;
    const fields = Array.isArray(body?.fields) ? body.fields.slice(0, 8) : [];
    const url = typeof body?.url === "string" && body.url.startsWith("https://") ? body.url : undefined;

    const payload = {
      username: "REAL Analytics Alerts",
      embeds: [
        {
          title,
          description,
          url,
          color,
          fields,
          footer: { text: "REAL Community Analytics • Live Position Alert" },
          timestamp: new Date().toISOString(),
        },
      ],
    };

    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: `Discord returned HTTP ${res.status}` },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Webhook dispatch failed" },
      { status: 500 }
    );
  }
}
