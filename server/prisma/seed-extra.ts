/**
 * Làm dày dữ liệu demo của Lan khi seed đầy đủ (không dùng cho test: test seed `minimal`).
 *
 * Bộ mock gốc dời ngày theo số ngày (12/10 → hôm nay). Các khoản gắn với lịch (tiền nhà ngày 1,
 * lương ngày 10, "Tiền điện tháng 9"…) vì thế lệch tháng. Module này:
 * 1. Bỏ các khoản định kỳ của mock rồi đặt lại theo lịch thật, mô tả "tháng N" khớp tháng thật.
 * 2. Thêm 12 tháng lịch sử: phần trước ngày đăng ký là sao kê ngân hàng/MoMo Lan đã nhập (source csv).
 * 3. Thêm khoản theo mùa có thật trên lịch: Tết, ngày sale 9.9 → 12.12, mùa cưới, lễ 30/4, 2/9…
 * 4. Thêm vài sự kiện lớn để các tháng khác nhau: du lịch, mua laptop, khám răng.
 * 5. Ngân sách 4 tháng gần nhất, chuyển ví hằng tháng, cảnh báo ngân sách tính từ số liệu thật.
 *
 * Tất định: cùng `anchor` cho ra cùng dữ liệu.
 */
import { addDays, daysBetween, lastDayOfMonth, weekday } from "@shared/dates";
import { monthsBetween, shiftMonth } from "@shared/stats";
import type { AppNotification, Budget, Transaction, WalletTransfer } from "@shared/types";

const USER_ID = "u-lan";

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Khoản trong mock gắn với lịch: bỏ đi rồi sinh lại theo ngày thật */
const CALENDAR_BOUND = /^(Tiền nhà tháng|Phí tập gym|Tiền điện tháng|Internet FPT|Netflix Premium|Lương tháng|Khoá IELTS online|Thưởng lễ|Ăn tối mừng lương)/;

/** Mùng 1 Tết Nguyên Đán */
const TET: Record<number, string> = { 2025: "2025-01-29", 2026: "2026-02-17", 2027: "2027-02-06", 2028: "2028-01-26" };

const CATEGORY_NAMES: Record<string, string> = {
  "c-food": "Ăn uống",
  "c-move": "Di chuyển",
  "c-shop": "Mua sắm",
  "c-fun": "Giải trí",
  "c-bill": "Hoá đơn",
  "c-u-pet": "Thú cưng",
};

// Mô tả kiểu sao kê (phần lịch sử nhập từ CSV trước khi dùng app)
const STORES = ["Q1", "Q3", "Q7", "BINH THANH", "PHU NHUAN", "TAN BINH"];
const IMPORT_SPEND: readonly (readonly [string, string, number, number, number])[] = [
  // [danh mục, mẫu mô tả, min, max, trọng số]
  ["c-food", "GRABFOOD*{n} HCM", 45_000, 120_000, 6],
  ["c-food", "SHOPEEFOOD {n}", 40_000, 110_000, 4],
  ["c-food", "HIGHLANDS CF {s}", 45_000, 75_000, 4],
  ["c-food", "PHUC LONG {s}", 50_000, 80_000, 3],
  ["c-food", "QR THANH TOAN QUAN AN {n}", 35_000, 70_000, 6],
  ["c-food", "WINMART+ {s}", 120_000, 380_000, 2],
  ["c-move", "GRAB*RIDE {n} HCM", 30_000, 75_000, 6],
  ["c-move", "BE GROUP {n}", 25_000, 55_000, 3],
  ["c-move", "PETROLIMEX CHXD {n}", 70_000, 110_000, 1.5],
  ["c-shop", "SHOPEE {n}", 90_000, 450_000, 1.2],
  ["c-shop", "LAZADA VN {n}", 120_000, 520_000, 0.6],
  ["c-shop", "GUARDIAN {s}", 80_000, 260_000, 0.4],
  ["c-fun", "CGV CINEMAS {s}", 110_000, 190_000, 0.8],
  ["c-fun", "STEAM PURCHASE", 120_000, 280_000, 0.3],
  ["c-health", "PHARMACITY {s}", 60_000, 200_000, 0.4],
];

type Draft = Omit<Transaction, "id" | "userId" | "type"> & { type?: Transaction["type"] };

export interface EnrichInput {
  anchor: string;
  /** Giao dịch mock đã dời ngày */
  lanTx: Transaction[];
  /** Ngày Lan bắt đầu dùng app (đã dời) */
  signupDay: string;
  /** Ngân sách mock của tháng hiện tại (đã dời tháng) */
  baseBudgets: Budget[];
  incomeCategoryIds: ReadonlySet<string>;
}

export interface EnrichResult {
  transactions: Transaction[];
  budgets: Budget[];
  transfers: WalletTransfer[];
  /** Cảnh báo ngân sách tính từ số liệu thật (null khi không danh mục nào chạm 80%) */
  budgetAlert: Omit<AppNotification, "id" | "userId" | "isRead"> | null;
  /** Ngày đặt ngân sách đầu tiên (mở huy hiệu "Người lập kế hoạch") */
  firstBudgetDay: string;
}

const formatVnd = (n: number) => `${Math.round(n).toLocaleString("de-DE")}đ`;
const monthNo = (month: string) => Number(month.slice(5, 7));
const prevMonthNo = (month: string) => monthNo(shiftMonth(month, -1));
const dayOf = (month: string, d: number) => {
  const last = Number(lastDayOfMonth(month).slice(8, 10));
  return `${month}-${String(Math.min(d, last)).padStart(2, "0")}`;
};

export function enrichLanData(input: EnrichInput): EnrichResult {
  const { anchor, signupDay, incomeCategoryIds } = input;
  const rand = mulberry32(Number(anchor.replaceAll("-", "")));
  const between = (min: number, max: number) => Math.round((min + rand() * (max - min)) / 1000) * 1000;
  const fill = (template: string) =>
    template.replace("{n}", String(1000 + Math.floor(rand() * 9000))).replace("{s}", STORES[Math.floor(rand() * STORES.length)]);

  const anchorMonth = anchor.slice(0, 7);
  const startMonth = shiftMonth(anchorMonth, -11);
  const months = monthsBetween(startMonth, anchorMonth);
  const firstDay = `${startMonth}-01`;
  const inRange = (d: string) => d >= firstDay && d < anchor;
  const imported = (d: string) => d < signupDay;

  const drafts: Draft[] = [];
  const add = (date: string, categoryId: string, amount: number, description: string, walletId: string, extra: Partial<Draft> = {}) => {
    if (!inRange(date)) return;
    const isImport = imported(date);
    drafts.push({
      date,
      categoryId,
      amount,
      description,
      walletId,
      source: isImport ? "csv" : "form",
      aiConfidence: isImport ? Math.round((0.82 + rand() * 0.16) * 100) / 100 : null,
      status: "confirmed",
      ...extra,
    });
  };
  /** Mô tả khác nhau trước/sau khi dùng app: sao kê ngân hàng vs Lan tự gõ */
  const label = (date: string, typed: string, statement: string) => (imported(date) ? statement : typed);

  // ── Giữ phần chi tiêu hằng ngày của mock, bỏ khoản gắn lịch ──
  const kept = input.lanTx.filter((t) => t.status === "pending" || !CALENDAR_BOUND.test(t.description));
  const firstMockDay = kept.reduce((min, t) => (t.date < min ? t.date : min), anchor);

  // ── Khoản định kỳ theo lịch thật ──
  const ieltsFrom = shiftMonth(signupDay.slice(0, 7), 1);
  const raiseFrom = shiftMonth(anchorMonth, -2);
  const salaryDays: string[] = [];
  months.forEach((month, i) => {
    const m = monthNo(month);
    const pm = prevMonthNo(month);
    const summer = m >= 5 && m <= 9;
    add(dayOf(month, 1), "c-bill", 4_500_000, label(dayOf(month, 1), `Tiền nhà tháng ${m}`, `CK TIEN NHA T${m} CHU NHA`), "w-vcb");
    add(dayOf(month, 3), "c-health", 500_000, label(dayOf(month, 3), "Phí tập gym", "CALIFORNIA FITNESS MEMBERSHIP"), "w-tcb");
    add(
      dayOf(month, 5),
      "c-bill",
      summer ? between(680_000, 920_000) : between(380_000, 560_000),
      label(dayOf(month, 5), `Tiền điện tháng ${pm}`, `EVN HCMC TIEN DIEN T${pm}`),
      "w-vcb",
    );
    add(dayOf(month, 5), "c-bill", 220_000, label(dayOf(month, 5), "Internet FPT", "FPT TELECOM CUOC INTERNET"), "w-vcb");
    add(dayOf(month, 6), "c-bill", between(85_000, 140_000), label(dayOf(month, 6), `Tiền nước tháng ${pm}`, `SAWACO TIEN NUOC T${pm}`), "w-vcb");
    add(dayOf(month, 7), "c-fun", 260_000, label(dayOf(month, 7), "Netflix Premium", "NETFLIX.COM"), "w-tcb");
    add(dayOf(month, 8), "c-bill", 120_000, label(dayOf(month, 8), "Cước điện thoại Viettel", "MOMO*VIETTEL TOPUP"), "w-momo");
    const salary = month >= raiseFrom ? 16_500_000 : 15_000_000;
    const payday = dayOf(month, 10);
    add(payday, "c-salary", salary, label(payday, `Lương tháng ${pm}`, `CTY TNHH ABC TRA LUONG T${pm}`), "w-vcb");
    if (inRange(payday)) salaryDays.push(payday);
    if (month >= ieltsFrom && month < shiftMonth(ieltsFrom, 6)) add(dayOf(month, 15), "c-study", 1_200_000, "Khoá IELTS online", "w-tcb");
    // Mèo của Lan: danh mục "Thú cưng" do Lan tự tạo
    if (dayOf(month, 12) >= signupDay) add(dayOf(month, 12), "c-u-pet", between(240_000, 360_000), "Pate và cát cho mèo", "w-tcb");
    // Làm thêm: dịch tài liệu khoảng 2 tháng một lần
    if (i % 2 === 1) {
      const d = dayOf(month, 20 + Math.floor(rand() * 6));
      add(d, "c-income-other", between(1_200_000, 2_800_000), label(d, "Freelance dịch tài liệu", "CK TU NGUYEN MINH KHOA PHI DICH"), "w-vcb");
    }
  });
  // Ăn mừng lương tháng gần nhất (thay cho khoản mock đã lệch ngày)
  const lastPayday = salaryDays.at(-1);
  if (lastPayday) add(lastPayday, "c-food", 650_000, "Ăn tối mừng lương cùng gia đình", "w-vcb");

  // ── Chi tiêu hằng ngày cho phần lịch sử nhập từ sao kê ──
  const totalWeight = IMPORT_SPEND.reduce((s, r) => s + r[4], 0);
  const pickSpend = () => {
    let r = rand() * totalWeight;
    for (const row of IMPORT_SPEND) if ((r -= row[4]) < 0) return row;
    return IMPORT_SPEND[0];
  };
  for (let d = firstDay; d < firstMockDay && d < anchor; d = addDays(d, 1)) {
    const weekend = weekday(d) === 0 || weekday(d) === 6;
    const count = (weekend ? 1 : 2) + Math.floor(rand() * 2);
    for (let k = 0; k < count; k++) {
      const [categoryId, template, min, max] = pickSpend();
      const walletId = categoryId === "c-move" || template.startsWith("SHOPEEFOOD") ? "w-momo" : rand() < 0.5 ? "w-tcb" : "w-vcb";
      add(d, categoryId, between(min, max), fill(template), walletId);
    }
  }

  // ── Khoản theo mùa, theo ngày thật ──
  for (const year of new Set(months.map((m) => Number(m.slice(0, 4))))) {
    const tet = TET[year];
    if (tet) {
      add(addDays(tet, -21), "c-bonus", 15_000_000, label(addDays(tet, -21), "Thưởng Tết", "CTY TNHH ABC THUONG TET"), "w-vcb");
      add(addDays(tet, -14), "c-shop", between(1_300_000, 1_700_000), label(addDays(tet, -14), "Quà Tết cho bố mẹ", "SHOPEE MALL QUA TET"), "w-tcb");
      add(addDays(tet, -10), "c-shop", between(750_000, 1_100_000), label(addDays(tet, -10), "Quần áo Tết", "UNIQLO VN VINCOM"), "w-tcb");
      add(addDays(tet, -5), "c-move", 520_000, label(addDays(tet, -5), "Vé xe về quê ăn Tết", "FUTA BUS LINES VE XE"), "w-momo");
      add(addDays(tet, -3), "c-food", between(550_000, 800_000), label(addDays(tet, -3), "Bánh kẹo, mứt Tết", "BACH HOA XANH TET"), "w-vcb");
      add(addDays(tet, -1), "c-other", 2_000_000, label(addDays(tet, -1), "Mừng tuổi bố mẹ", "RUT TIEN ATM VCB"), "w-vcb");
      add(addDays(tet, 2), "c-other", 1_000_000, label(addDays(tet, 2), "Lì xì các cháu", "RUT TIEN ATM VCB"), "w-vcb");
      add(addDays(tet, 6), "c-move", 520_000, label(addDays(tet, 6), "Vé xe lên lại thành phố", "FUTA BUS LINES VE XE"), "w-momo");
    }
    add(`${year}-02-14`, "c-food", between(380_000, 520_000), label(`${year}-02-14`, "Ăn tối Valentine", "VCB POS NHA HANG PIZZA 4PS"), "w-tcb");
    add(`${year}-04-29`, "c-bonus", 500_000, label(`${year}-04-29`, "Thưởng lễ 30/4", "CTY TNHH ABC THUONG LE"), "w-vcb");
    add(`${year}-09-01`, "c-bonus", 1_000_000, label(`${year}-09-01`, "Thưởng lễ 2/9", "CTY TNHH ABC THUONG LE"), "w-vcb");
    for (const [mm, tag] of [["09", "9.9"], ["10", "10.10"], ["11", "11.11"], ["12", "12.12"]] as const) {
      const d = `${year}-${mm}-${mm}`;
      add(d, "c-shop", between(280_000, 850_000), label(d, `Shopee sale ${tag}`, `SHOPEE ${1000 + Math.floor(rand() * 9000)}`), "w-tcb");
    }
    // Mùa cưới cuối năm
    for (const [d, who] of [[`${year}-11-16`, "Mừng cưới chị Hà"], [`${year}-12-06`, "Mừng cưới Tuấn"], [`${year}-01-11`, "Mừng cưới bạn đại học"]] as const) {
      add(d, "c-other", 500_000, label(d, who, "RUT TIEN ATM VCB"), "w-cash");
    }
    add(`${year}-07-23`, "c-food", 1_250_000, label(`${year}-07-23`, "Sinh nhật mời nhóm bạn", "VCB POS GOGI HOUSE"), "w-vcb");
  }

  // ── Sự kiện lớn, đặt tương đối với tháng hiện tại để tháng nào cũng khác nhau ──
  const rel = (delta: number, d: number) => dayOf(shiftMonth(anchorMonth, delta), d);
  add(rel(-8, 14), "c-health", 850_000, label(rel(-8, 14), "Nha khoa: lấy cao răng, trám 1 răng", "NHA KHOA KIM TAN BINH"), "w-vcb");
  add(rel(-5, 17), "c-move", 2_380_000, "Vé máy bay đi Đà Nẵng", "w-vcb");
  add(rel(-5, 19), "c-fun", 1_800_000, "Khách sạn Đà Nẵng 2 đêm", "w-vcb");
  add(rel(-5, 19), "c-food", 620_000, "Hải sản Mỹ Khê", "w-tcb");
  add(rel(-5, 20), "c-fun", 750_000, "Vé Bà Nà Hills", "w-tcb");
  add(rel(-5, 21), "c-shop", 340_000, "Quà Đà Nẵng cho đồng nghiệp", "w-cash");
  add(rel(-3, 14), "c-shop", 14_990_000, "Laptop làm việc (FPT Shop)", "w-vcb");
  add(rel(-3, 22), "c-u-pet", 450_000, "Tiêm phòng cho mèo", "w-cash");
  add(rel(-2, 9), "c-health", 1_150_000, "Khám sức khoẻ tổng quát", "w-vcb");
  add(rel(-1, 26), "c-study", 1_650_000, "Lệ phí thi IELTS (đặt cọc)", "w-vcb");

  // ── Ghép, gán id ──
  const extra: Transaction[] = drafts.map((t, i) => ({
    ...t,
    id: `t-x-${String(i + 1).padStart(4, "0")}`,
    userId: USER_ID,
    type: incomeCategoryIds.has(t.categoryId) ? "income" : "expense",
  }));
  const transactions = [...kept, ...extra].sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date)));

  // ── Ngân sách 4 tháng gần nhất: hạn mức chỉnh dần như người thật ──
  const budgetMonths = monthsBetween(shiftMonth(anchorMonth, -3), anchorMonth);
  // Hạn mức theo từng tháng (cũ → hiện tại). Hoá đơn và Giải trí cao hơn kịch bản gốc vì đã thêm
  // tiền nước, cước điện thoại, và mức chi giải trí thật của Lan khoảng 1 triệu/tháng.
  const tweak: Record<string, number[]> = {
    "c-food": [2_500_000, 2_800_000, 3_000_000, 3_000_000],
    "c-move": [700_000, 800_000, 800_000, 800_000],
    "c-shop": [1_500_000, 1_000_000, 1_100_000, 1_100_000],
    "c-fun": [1_000_000, 1_200_000, 1_300_000, 1_300_000],
    "c-bill": [6_000_000, 6_000_000, 6_000_000, 6_000_000],
  };
  const budgets: Budget[] = [];
  budgetMonths.forEach((month, i) => {
    for (const b of input.baseBudgets) {
      const limitAmount = tweak[b.categoryId]?.[i] ?? b.limitAmount;
      budgets.push({ ...b, id: `${b.id}-${month}`, month, limitAmount });
    }
    if (i >= 1) budgets.push({ id: `b-pet-${month}`, userId: USER_ID, categoryId: "c-u-pet", month, limitAmount: 400_000 });
  });

  // ── Chuyển ví hằng tháng ──
  const transfers: WalletTransfer[] = [];
  for (const month of monthsBetween(signupDay.slice(0, 7), anchorMonth)) {
    const atm = dayOf(month, 2);
    const topUp = dayOf(month, 10);
    if (atm >= signupDay && atm < anchor)
      transfers.push({ id: `tf-${month}-atm`, userId: USER_ID, fromWalletId: "w-vcb", toWalletId: "w-cash", amount: 1_500_000, date: atm, note: "Rút tiền mặt ATM", createdAt: `${atm}T12:15:00+07:00` });
    if (topUp >= signupDay && topUp < anchor)
      transfers.push({ id: `tf-${month}-momo`, userId: USER_ID, fromWalletId: "w-vcb", toWalletId: "w-momo", amount: 1_000_000, date: topUp, note: "Nạp MoMo sau khi nhận lương", createdAt: `${topUp}T19:02:00+07:00` });
    if (month >= shiftMonth(anchorMonth, -2) && topUp < anchor)
      transfers.push({ id: `tf-${month}-tcb`, userId: USER_ID, fromWalletId: "w-vcb", toWalletId: "w-tcb", amount: 3_000_000, date: addDays(topUp, 1), note: "Chuyển sang tài khoản chi tiêu", createdAt: `${addDays(topUp, 1)}T08:40:00+07:00` });
  }

  return {
    transactions,
    budgets,
    transfers,
    budgetAlert: budgetAlertFor(anchor, transactions, budgets.filter((b) => b.month === anchorMonth)),
    firstBudgetDay: `${budgetMonths[0]}-01`,
  };
}

/** Cảnh báo cho danh mục dùng nhiều nhất trong khoảng 80–100% hạn mức, giọng nhẹ nhàng */
function budgetAlertFor(anchor: string, transactions: Transaction[], budgets: Budget[]): EnrichResult["budgetAlert"] {
  const yesterday = addDays(anchor, -1);
  const month = yesterday.slice(0, 7);
  const rows = budgets
    .map((b) => {
      const spent = transactions
        .filter((t) => t.status === "confirmed" && t.categoryId === b.categoryId && t.date.startsWith(month) && t.date <= yesterday)
        .reduce((s, t) => s + t.amount, 0);
      return { b, spent, ratio: spent / b.limitAmount };
    })
    .filter((r) => r.ratio >= 0.8 && r.ratio < 1)
    .sort((a, b) => b.ratio - a.ratio);
  const top = rows[0];
  if (!top) return null;
  const name = CATEGORY_NAMES[top.b.categoryId] ?? "danh mục này";
  const daysLeft = daysBetween(yesterday, lastDayOfMonth(month));
  return {
    type: "budget_alert",
    title: `Ngân sách ${name} đã dùng ${Math.floor(top.ratio * 100)}%`,
    content: `Bạn đã chi ${formatVnd(top.spent)} / ${formatVnd(top.b.limitAmount)} cho ${name} tháng này. Còn ${formatVnd(top.b.limitAmount - top.spent)} cho ${daysLeft} ngày tới.`,
    link: "/ngan-sach",
    createdAt: `${yesterday}T18:30:00+07:00`,
  };
}
