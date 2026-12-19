# Đo hiệu năng chatbot

Chạy lại: `cd server && npm run bench:chat` (biến môi trường ở đầu `server/scripts/bench-chat.ts`). Chạy xong nên `npx prisma db seed` vì mỗi request tạo một cuộc trò chuyện.

## Điều kiện đo (19/12/2026)

- Máy dev Windows 11, API NestJS và PostgreSQL chạy trong Docker Desktop, client cùng máy.
- **Chế độ bộ luật** (`OPENAI_API_KEY` để trống): chọn công cụ bằng `planQuestion`, không gọi LLM.
- 45 câu hỏi: 30 câu bộ gốc + 15 câu bộ giữ riêng của `eval-ai`, trong đó 9 câu phải bị từ chối.
- Mỗi request đi trọn đường thật: xác thực cookie → chọn công cụ → truy vấn DB → lưu hội thoại, 2 tin nhắn, nhiệm vụ, huy hiệu → trả JSON.
- **TTFT** = từ lúc gửi tới byte đầu của body; **TTLT** = tới byte cuối. Endpoint trả JSON một lần (không stream) nên TTFT ≈ TTLT.

## Kết quả: gọi thẳng API (cổng 3001), 450 request mỗi mức

| Đồng thời | Lỗi | Thông lượng | TTLT P50 | TTLT P90 | TTLT P95 | TTLT P99 | TTLT max |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 0% | 36,9 req/s | 22 ms | 37 ms | 88 ms | 96 ms | 107 ms |
| 10 | 0% | 100,3 req/s | 99 ms | 138 ms | 156 ms | 194 ms | 202 ms |
| 25 | 0% | 94,2 req/s | 276 ms | 327 ms | 343 ms | 399 ms | 417 ms |
| 50 | 0% | 111,8 req/s | 480 ms | 526 ms | 555 ms | 672 ms | 687 ms |

TTFT lệch TTLT dưới 0,2 ms ở mọi mức. Request đầu tiên (lạnh): 54 ms.

Qua proxy Next (cổng 3000, đường trình duyệt dùng), 180 request mỗi mức: P50 26 ms / P95 94 ms / P99 98 ms khi 1 request một lúc; P50 107 ms / P95 217 ms / P99 234 ms khi 10 request đồng thời. Proxy thêm khoảng 4–8 ms ở P50.

### Theo loại câu trả lời (1 request một lúc)

| Loại | P50 | P95 | P99 |
|---|---:|---:|---:|
| Từ chối (không truy vấn công cụ) | 14 ms | 72 ms | 86 ms |
| `tong_theo_danh_muc` | 23 ms | 92 ms | 96 ms |
| `tong_thu_chi_thang` | 23 ms | 92 ms | 101 ms |
| `top_khoan_chi` | 22 ms | 88 ms | 107 ms |
| `so_sanh_hai_thang` (đọc 2 tháng) | 24 ms | 95 ms | 97 ms |
| `tinh_trang_ngan_sach` | 23 ms | 35 ms | 40 ms |
| `chi_theo_danh_muc` | 23 ms | 30 ms | 98 ms |

## Độ chính xác

| Bộ | Đúng công cụ + tham số | Từ chối đúng |
|---|---:|---:|
| Bộ gốc (30 câu), bộ luật | 96,7% | 6/6 |
| Bộ giữ riêng (15 câu), bộ luật | 100% | 3/3 |
| Qua HTTP, so với engine | 45/45 câu khớp | |

Chế độ LLM (gpt-4.1-mini, lần chạy trong `eval-results.md`): 96,7% / 100%, thời gian chọn công cụ trung bình khoảng 595 ms. Lần đó chưa đo P95/P99.

## Nhận xét

- So với yêu cầu PRD (chatbot ≤ 5 giây), P99 cao nhất đo được là 672 ms ở 50 request đồng thời, tức dưới 14% ngưỡng. Không có lỗi nào trong 1.800 request.
- Thông lượng chững lại ở khoảng 100 req/s từ mức 10 đồng thời; sau đó độ trễ tăng gần tuyến tính theo số request đồng thời, tức là request phải xếp hàng chờ. Mỗi câu hỏi tốn khoảng 10 ms xử lý, phần lớn là transaction ghi (hội thoại, 2 tin nhắn, nhiệm vụ, huy hiệu, đọc lại hội thoại), không phải bước chọn công cụ (< 1 ms).
- Ở 1 request một lúc, độ trễ có hai cụm: phần lớn quanh 15–25 ms, một nhóm nhỏ quanh 85–100 ms. Giữa các lần chạy, P95 dao động từ 20 tới 88 ms. Cần đo trên máy Linux hoặc server thật để biết nhóm chậm đến từ Docker Desktop hay từ ứng dụng.
- Khi bật LLM, mỗi câu cộng thêm khoảng 0,6 giây cho lượt gọi chọn công cụ, và endpoint đặt giới hạn 4,5 giây cho lượt gọi đó. Vì không stream, người dùng chờ trọn TTLT; nếu chuyển sang stream thì TTFT mới là số cần theo dõi.
