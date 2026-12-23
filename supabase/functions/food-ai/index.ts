// MyFitnessBoy: turns "what I ate" into food log items. Uses the ANTHROPIC_API_KEY secret.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const tool = {
  name: "log_foods",
  description: "Return the foods the person ate, ready to log.",
  input_schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Short food name, e.g. 'Norwegian wild cod fillets'" },
            brand: { type: "string", description: "Brand or shop if said or obvious, else empty" },
            grams: { type: "number", description: "Amount eaten in grams (convert pieces/cups/ml to grams)" },
            kcal: { type: "number", description: "Calories per 100 g" },
            protein: { type: "number", description: "Protein g per 100 g" },
            carbs: { type: "number", description: "Carbs g per 100 g" },
            fat: { type: "number", description: "Fat g per 100 g" },
            known_id: { type: "string", description: "id from the person's known foods if it is clearly the same food, else empty" },
            source: { type: "string", enum: ["known", "said", "estimate"], description: "known = from their foods list; said = they gave the numbers; estimate = your best estimate" },
            note: { type: "string", description: "Very short note on any assumption (raw vs cooked, size guessed), else empty" },
          },
          required: ["name", "brand", "grams", "kcal", "protein", "carbs", "fat", "known_id", "source", "note"],
        },
      },
      meal: { type: "string", enum: ["b", "l", "d", "s", ""], description: "Meal if the person said one (breakfast/lunch/dinner/snack), else empty" },
      warning: { type: "string", description: "Short warning if something they said is impossible or unclear (e.g. 300 g protein in 500 kcal), else empty" },
    },
    required: ["items", "meal", "warning"],
  },
};

const SYSTEM = `You are the food logger inside a calorie tracking app. The person describes what they ate, often by voice, so expect speech-to-text mistakes.
Rules:
- Split the description into separate foods. Give every amount in grams; if no amount is said, use a typical single portion and say so in note.
- Nutrition is always PER 100 G of the food as eaten in the state they describe (raw if they say raw/uncooked, cooked otherwise).
- If a food matches one of their known foods, copy its per-100 g values exactly, set known_id and source "known".
- If they say the numbers themselves (e.g. "label says 350 calories, 20 protein" for the whole portion), convert those to per 100 g using the grams and set source "said".
- For UK supermarket/brand products (M&S, Tesco, Waitrose, Sainsbury's, Lidl, Pret...) use your best knowledge of that product's label; otherwise use standard food composition values. Set source "estimate".
- Check calories roughly equal protein*4 + carbs*4 + fat*9 (alcohol excepted). If the person's own numbers are impossible, keep their numbers but explain in warning.
- Never invent extra foods.
- Always answer by calling the log_foods tool, never with plain text.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // Only signed-in MyFitnessBoy users may use this (protects the AI credits)
    const auth = req.headers.get("Authorization") || "";
    const who = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
      headers: { Authorization: auth, apikey: "sb_publishable_O6-Da66IdTxBo62FZhmPsg_An80NCjk" },
    });
    if (!who.ok) return json({ error: "Please sign in again to use voice logging." }, 401);
    const { text = "", known = [], image } = await req.json();
    const hasImg = typeof image === "string" && image.length > 100;
    if (hasImg && image.length > 2_500_000) return json({ error: "That photo is too large." }, 400);
    if ((!text && !hasImg) || typeof text !== "string" || text.length > 3000) return json({ error: "Please describe what you ate." }, 400);
    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) return json({ error: "The AI key is not set up on the server yet." }, 500);
    const knownTxt = (Array.isArray(known) ? known.slice(0, 120) : [])
      .map((f: any) => `${f.id} | ${f.name}${f.brand ? " (" + f.brand + ")" : ""} | per 100 g: ${f.kcal} kcal, ${f.p} P, ${f.c} C, ${f.f} F`)
      .join("\n");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 2000,
        system: SYSTEM,
        tools: [tool],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: hasImg ? [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: `My known foods:\n${knownTxt || "(none)"}\n\nThis is a photo of what I ate. Identify each food and estimate its weight in grams from the portion size (use plate/cutlery for scale). Read any visible packaging or label. Mark everything source "estimate" unless it is a known food.${text ? "\nExtra details: " + text : ""}` },
        ] : `My known foods:\n${knownTxt || "(none)"}\n\nWhat I ate:\n${text}` }],
      }),
    });
    const j = await r.json();
    if (!r.ok) return json({ error: j?.error?.message || "The AI service returned an error." }, 502);
    const t = (j.content || []).find((c: any) => c.type === "tool_use");
    if (t) return json(t.input);
    // fallback: model answered in text, try to read JSON from it
    const txt = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    const m = txt.match(/\{[\s\S]*\}/);
    if (m) { try { const o = JSON.parse(m[0]); if (Array.isArray(o.items)) return json({ meal: "", warning: "", ...o }); } catch (_) { /* ignore */ } }
    return json({ error: "Couldn't understand that, try again." }, 502);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
