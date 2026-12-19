/**
 * Đo hiệu năng chatbot qua HTTP thật (POST /api/chat/ask): TTFT, TTLT, P50/P95/P99, thông lượng,
 * tỷ lệ lỗi, và đối chiếu công cụ server chọn với engine (planQuestion) trên cùng câu hỏi.
 *
 *   npm run bench:chat                          # API ở http://localhost:3001, đăng nhập Lan
 *   BENCH_URL=http://localhost:3000 npm run bench:chat   # đi qua proxy Next (như trình duyệt)
 *   BENCH_ROUNDS=5 BENCH_CONCURRENCY=1,10,25 npm run bench:chat
 *
 * TTFT = từ lúc gửi tới khi nhận byte đầu của body; TTLT = tới byte cuối. Endpoint trả JSON một lần
 * (không stream) nên hai số gần nhau; khi chuyển sang stream, TTFT mới là số người dùng cảm nhận.
 * Mỗi request tạo một cuộc trò chuyện mới → chạy xong nên `npx prisma db seed` để dọn.
 */
import { performance } from "node:perf_hooks";
import { planQuestion } from "@shared/assistant-engine";
import type { Category } from "@shared/types";
import { CHAT_SET } from "./eval-data";
import { HOLDOUT_CHAT_SET } from "./eval-holdout";

const BASE = (process.env.BENCH_URL ?? "http://localhost:3001").replace(/\/$/, "");
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 5);
const LEVELS = (process.env.BENCH_CONCURRENCY ?? "1,10,25").split(",").map(Number);
const EMAIL = process.env.BENCH_EMAIL ?? "lan.nguyen@example.com";
const PASSWORD = process.env.BENCH_PASSWORD ?? "matkhau123";

const QUESTIONS = [...CHAT_SET, ...HOLDOUT_CHAT_SET].map((c) => c.question);

interface Sample {
  question: string;
  status: number;
  ttft: number;
  ttlt: number;
  bytes: number;
  refused: boolean | null;
  tool: { name: string; args: Record<string, unknown> } | null;
}

let cookie = "";

async function login() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (!res.ok) throw new Error(`Đăng nhập thất bại: ${res.status} ${await res.text()}`);
  cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function ask(question: string, retried = false): Promise<Sample> {
  const t0 = performance.now();
  const res = await fetch(`${BASE}/api/chat/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ conversationId: null, question }),
  });
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  let ttft = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!ttft) ttft = performance.now() - t0;
    chunks.push(value);
  }
  const ttlt = performance.now() - t0;
  const body = Buffer.concat(chunks).toString("utf8");
  if (res.status === 401 && !retried) {
    await login();
    return ask(question, true);
  }
  let refused: boolean | null = null;
  let tool: Sample["tool"] = null;
  if (res.ok) {
    const json = JSON.parse(body) as { assistantMessage?: { refused: boolean; toolCalls: { name: string; args: Record<string, unknown> }[] } };
    const msg = json.assistantMessage;
    refused = msg?.refused ?? null;
    tool = msg?.toolCalls?.[0] ?? null;
  }
  return { question, status: res.status, ttft: ttft || ttlt, ttlt, bytes: body.length, refused, tool };
}

function pct(sorted: number[], p: number) {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

function stats(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / (s.length || 1);
  return { n: s.length, min: s[0], mean, p50: pct(s, 50), p90: pct(s, 90), p95: pct(s, 95), p99: pct(s, 99), max: s.at(-1)! };
}

const ms = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)}` : "–");

async function runLevel(concurrency: number) {
  const jobs = Array.from({ length: ROUNDS }, () => QUESTIONS).flat();
  const samples: Sample[] = [];
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < jobs.length) {
        const q = jobs[next++];
        try {
          samples.push(await ask(q));
        } catch {
          samples.push({ question: q, status: 0, ttft: NaN, ttlt: NaN, bytes: 0, refused: null, tool: null });
        }
      }
    }),
  );
  const wall = (performance.now() - started) / 1000;
  return { concurrency, samples, wall };
}

async function main() {
  await login();
  const me = await fetch(`${BASE}/api/auth/me`, { headers: { cookie } }).then((r) => r.json() as Promise<{ timezone?: string }>);
  const cats = (await fetch(`${BASE}/api/categories`, { headers: { cookie } }).then((r) => r.json())) as Category[] | { items: Category[] };
  const categories = Array.isArray(cats) ? cats : cats.items;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: me.timezone ?? "Asia/Ho_Chi_Minh" }).format(new Date());

  // Làm nóng: JIT, pool kết nối DB, cache Prisma
  const cold = await ask(QUESTIONS[0]);
  for (const q of QUESTIONS.slice(0, 10)) await ask(q);

  console.log(`# Đo chatbot qua HTTP\n`);
  console.log(`- Địa chỉ: ${BASE}/api/chat/ask · tài khoản ${EMAIL} · "hôm nay" ${today}`);
  console.log(`- ${QUESTIONS.length} câu hỏi (30 bộ gốc + 15 bộ giữ riêng) × ${ROUNDS} vòng mỗi mức đồng thời`);
  console.log(`- Request đầu tiên (lạnh): TTFT ${ms(cold.ttft)} ms, TTLT ${ms(cold.ttlt)} ms\n`);

  const all: Sample[] = [];
  console.log(`| Đồng thời | Số request | Lỗi | Thông lượng (req/s) | TTFT P50 | TTFT P95 | TTFT P99 | TTLT P50 | TTLT P90 | TTLT P95 | TTLT P99 | TTLT max |`);
  console.log(`|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
  for (const c of LEVELS) {
    const { samples, wall } = await runLevel(c);
    all.push(...samples);
    const ok = samples.filter((s) => s.status >= 200 && s.status < 300);
    const f = stats(ok.map((s) => s.ttft));
    const l = stats(ok.map((s) => s.ttlt));
    const errors = samples.length - ok.length;
    console.log(
      `| ${c} | ${samples.length} | ${errors} (${((errors / samples.length) * 100).toFixed(1)}%) | ${(samples.length / wall).toFixed(1)} | ${ms(f.p50)} | ${ms(f.p95)} | ${ms(f.p99)} | ${ms(l.p50)} | ${ms(l.p90)} | ${ms(l.p95)} | ${ms(l.p99)} | ${ms(l.max)} |`,
    );
  }

  // Tách theo loại câu trả lời ở mức 1 request một lúc (không bị hàng đợi làm nhiễu)
  const seq = all.slice(0, ROUNDS * QUESTIONS.length).filter((s) => s.status >= 200 && s.status < 300);
  const groups = new Map<string, number[]>();
  for (const s of seq) {
    const key = s.refused ? "Từ chối (không chạy công cụ)" : `Công cụ ${s.tool?.name ?? "?"}`;
    groups.set(key, [...(groups.get(key) ?? []), s.ttlt]);
  }
  console.log(`\n## TTLT theo loại câu trả lời (đồng thời = ${LEVELS[0]})\n`);
  console.log(`| Loại | Số request | P50 | P95 | P99 | Kích thước TB (byte) |`);
  console.log(`|---|---:|---:|---:|---:|---:|`);
  for (const [k, v] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const st = stats(v);
    const size = seq.filter((s) => (s.refused ? "Từ chối (không chạy công cụ)" : `Công cụ ${s.tool?.name ?? "?"}`) === k);
    console.log(`| ${k} | ${st.n} | ${ms(st.p50)} | ${ms(st.p95)} | ${ms(st.p99)} | ${Math.round(size.reduce((a, s) => a + s.bytes, 0) / size.length)} |`);
  }

  // Đối chiếu: server chọn công cụ giống engine (cùng "hôm nay", cùng danh mục)?
  let same = 0;
  const diffs: string[] = [];
  for (const q of QUESTIONS) {
    const s = all.find((x) => x.question === q && x.status >= 200 && x.status < 300);
    if (!s) continue;
    const plan = planQuestion(q, { today, categories });
    const want = "refused" in plan ? null : plan.call;
    // JSONB của Postgres sắp xếp lại khoá → so theo khoá đã sắp xếp
    const canon = (o: object | undefined) => JSON.stringify(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b)));
    const match = want ? !s.refused && s.tool?.name === want.name && canon(s.tool?.args) === canon(want.args) : !!s.refused;
    if (match) same += 1;
    else diffs.push(`- “${q}”: server ${s.refused ? "từ chối" : JSON.stringify(s.tool)}, engine ${want ? JSON.stringify(want) : "từ chối"}`);
  }
  console.log(`\n## Đối chiếu với engine\n\nServer chọn đúng công cụ + tham số như engine ở ${same}/${QUESTIONS.length} câu.`);
  if (diffs.length) console.log(diffs.join("\n"));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
